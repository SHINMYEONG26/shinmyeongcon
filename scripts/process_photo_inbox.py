#!/usr/bin/env python3
"""Import authenticated, browser-prepared photo ZIPs without trusting ZIP paths.

Archive v1: manifest.json and photos/<sha256>.(jpg|png|webp), with no other
members. All packages are validated before any gallery change. The gallery
index is the atomic publication boundary; existing photographs are never edited.
"""
from __future__ import annotations

import argparse
import hashlib
import io
import json
import os
from pathlib import Path, PurePosixPath
import re
import stat
import sys
import tempfile
import unicodedata
import uuid
import warnings
import zipfile
from dataclasses import dataclass
from datetime import datetime, timezone

from PIL import Image, ImageOps, UnidentifiedImageError

MAX_ARCHIVE_BYTES = 20 * 1024 * 1024
MAX_PHOTO_BYTES = 12 * 1024 * 1024
MAX_TOTAL_BYTES = 64 * 1024 * 1024
MAX_MANIFEST_BYTES = 64 * 1024
MAX_PHOTOS = 20
MAX_BATCH_ARCHIVES = 10
MAX_BATCH_BYTES = 128 * 1024 * 1024
MAX_PIXELS = 24_000_000
MAX_EDGE = 2560
CATEGORIES = {"color", "composite-sheet", "tent"}
PHOTO_PATH = re.compile(r"photos/([0-9a-f]{64})\.(jpg|png|webp)\Z")
LOCAL_IMAGE = re.compile(r"gallery-media/(?:color|composite-sheet|tent|temba-zinc|metal-siding|sandwich-panel|real|exterior|interior-exterior)/[A-Za-z0-9._-]+\.(?:jpg|jpeg|png|webp)\Z")
ORDER_SUFFIX = re.compile(r" ⟦([0-9a-z]+)\.([0-9a-z]+)\.([01])⟧$")
Image.MAX_IMAGE_PIXELS = MAX_PIXELS


class ValidationError(ValueError):
    """The package is invalid; publication must not continue."""


@dataclass(frozen=True)
class Photo:
    source_sha256: str
    caption: str
    jpeg: bytes


@dataclass(frozen=True)
class Package:
    archive: Path
    category: str
    site: str
    photos: tuple[Photo, ...]
    replace_cover: bool = False


def text(value: object, limit: int, field: str, *, empty: bool = False) -> str:
    if not isinstance(value, str):
        raise ValidationError(f"{field} must be text")
    value = unicodedata.normalize("NFC", value).strip()
    if (not value and not empty) or len(value) > limit:
        raise ValidationError(f"{field} has an invalid length")
    # Titles are displayed by legacy pages too, so keep their grammar unambiguous.
    if any(unicodedata.category(c).startswith("C") for c in value) or any(c in value for c in "<>⟦⟧"):
        raise ValidationError(f"{field} contains unsupported characters")
    if field == "site" and "｜" in value:
        raise ValidationError("site contains a reserved separator")
    return value


def no_duplicate_keys(pairs: list[tuple[str, object]]) -> dict:
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValidationError("Duplicate JSON key")
        result[key] = value
    return result


def read_member(archive: zipfile.ZipFile, member: zipfile.ZipInfo, limit: int) -> bytes:
    with archive.open(member) as source:
        data = source.read(limit + 1)
    if len(data) > limit or len(data) != member.file_size:
        raise ValidationError("ZIP member size does not match its declaration")
    return data


def normalize_image(data: bytes, extension: str) -> bytes:
    expected_format = {"jpg": "JPEG", "png": "PNG", "webp": "WEBP"}[extension]
    try:
        with warnings.catch_warnings():
            warnings.simplefilter("error", Image.DecompressionBombWarning)
            with Image.open(io.BytesIO(data)) as image:
                if image.format != expected_format or getattr(image, "n_frames", 1) != 1:
                    raise ValidationError("Photo format is incorrect or animated")
                width, height = image.size
                if width < 1 or height < 1 or width * height > MAX_PIXELS:
                    raise ValidationError("Photo dimensions exceed the limit")
                image.verify()
            with Image.open(io.BytesIO(data)) as original:
                original.load()  # Force complete decoding, including truncated JPEG data.
                image = ImageOps.exif_transpose(original)
                image.thumbnail((MAX_EDGE, MAX_EDGE), Image.Resampling.LANCZOS)
                if image.mode in ("RGBA", "LA") or "transparency" in image.info:
                    rgba = image.convert("RGBA")
                    rgb = Image.new("RGB", image.size, "white")
                    rgb.paste(rgba, mask=rgba.getchannel("A"))
                else:
                    rgb = image.convert("RGB")
                # A fresh image drops GPS/EXIF, comments, ICC payloads and appended data.
                clean = Image.new("RGB", rgb.size)
                clean.paste(rgb)
                output = io.BytesIO()
                clean.save(output, "JPEG", quality=88, optimize=True)
                return output.getvalue()
    except (OSError, SyntaxError, UnidentifiedImageError, Image.DecompressionBombError,
            Image.DecompressionBombWarning, ValueError) as error:
        if isinstance(error, ValidationError):
            raise
        raise ValidationError("Photo could not be safely decoded") from error


def read_package(path: Path) -> Package:
    if path.is_symlink() or not path.is_file() or path.stat().st_size > MAX_ARCHIVE_BYTES:
        raise ValidationError("ZIP exceeds 20 MiB or is not a regular file")
    try:
        with zipfile.ZipFile(path) as archive:
            members = archive.infolist()
            if not 2 <= len(members) <= MAX_PHOTOS + 1:
                raise ValidationError("ZIP has too many or too few members")
            names: dict[str, zipfile.ZipInfo] = {}
            total = 0
            for member in members:
                name = member.filename
                # No extraction: only these exact ASCII names are ever read.
                if member.orig_filename != name or (name != "manifest.json" and not PHOTO_PATH.fullmatch(name)):
                    raise ValidationError("ZIP contains an unexpected or unsafe path")
                if name in names or member.is_dir() or member.flag_bits & 1:
                    raise ValidationError("ZIP has duplicate, directory or encrypted members")
                mode = member.external_attr >> 16
                kind = stat.S_IFMT(mode)
                if kind not in (0, stat.S_IFREG):
                    raise ValidationError("ZIP contains a non-regular file")
                if member.compress_type not in (zipfile.ZIP_STORED, zipfile.ZIP_DEFLATED):
                    raise ValidationError("ZIP uses an unsupported compression method")
                limit = MAX_MANIFEST_BYTES if name == "manifest.json" else MAX_PHOTO_BYTES
                if member.file_size < 1 or member.file_size > limit:
                    raise ValidationError("ZIP member exceeds its size limit")
                total += member.file_size
                if total > MAX_TOTAL_BYTES:
                    raise ValidationError("ZIP uncompressed size exceeds 64 MiB")
                names[name] = member
            if "manifest.json" not in names:
                raise ValidationError("ZIP is missing manifest.json")
            manifest = json.loads(read_member(archive, names["manifest.json"], MAX_MANIFEST_BYTES).decode("utf-8"),
                                  object_pairs_hook=no_duplicate_keys)
            if not isinstance(manifest, dict) or set(manifest) - {"version", "site", "category", "created_at", "photos", "replace_cover"}:
                raise ValidationError("Manifest has unsupported fields")
            if type(manifest.get("version")) is not int or manifest["version"] != 1:
                raise ValidationError("Unsupported manifest version")
            site = text(manifest.get("site"), 80, "site")
            category = manifest.get("category")
            if not isinstance(category, str) or category not in CATEGORIES:
                raise ValidationError("Unsupported photo category")
            replace_cover = manifest.get("replace_cover", False)
            if type(replace_cover) is not bool:
                raise ValidationError("replace_cover must be a boolean")
            if "created_at" in manifest:
                stamp = manifest["created_at"]
                if not isinstance(stamp, str) or len(stamp) > 40:
                    raise ValidationError("created_at must be an ISO timestamp")
                try:
                    parsed = datetime.fromisoformat(stamp.replace("Z", "+00:00"))
                    if parsed.tzinfo is None:
                        raise ValueError("timezone required")
                except ValueError as error:
                    raise ValidationError("created_at must include an ISO timezone") from error
            records = manifest.get("photos")
            if not isinstance(records, list) or not 1 <= len(records) <= MAX_PHOTOS:
                raise ValidationError("Manifest must contain 1 to 20 photos")
            photos, used = [], {"manifest.json"}
            for record in records:
                if not isinstance(record, dict) or set(record) != {"file", "caption", "sha256"}:
                    raise ValidationError("Photo metadata fields are invalid")
                filename, digest = record["file"], record["sha256"]
                match = PHOTO_PATH.fullmatch(filename) if isinstance(filename, str) else None
                if not match or digest != match[1] or filename not in names or filename in used:
                    raise ValidationError("Photo name, hash or membership is invalid")
                caption = text(record["caption"], 120, "caption", empty=True)
                data = read_member(archive, names[filename], MAX_PHOTO_BYTES)
                if hashlib.sha256(data).hexdigest() != digest:
                    raise ValidationError("Photo SHA-256 does not match")
                photos.append(Photo(digest, caption, normalize_image(data, match[2])))
                used.add(filename)
            if set(names) != used:
                raise ValidationError("ZIP contains unlisted photos")
            return Package(path, category, site, tuple(photos), replace_cover)
    except (zipfile.BadZipFile, UnicodeError, json.JSONDecodeError, RuntimeError, EOFError) as error:
        raise ValidationError("ZIP or manifest is damaged") from error


def safe_path(root: Path, relative: str) -> Path:
    path = root.joinpath(*PurePosixPath(relative).parts)
    if not path.is_relative_to(root):
        raise ValidationError("Output path leaves the repository")
    # A symlink in any ancestor must not redirect writes outside the repository.
    for ancestor in (path, *path.parents):
        if ancestor == root:
            break
        if ancestor.is_symlink():
            raise ValidationError("A gallery path is a symlink")
    return path


def base36(number: int) -> str:
    result = ""
    while number:
        number, remainder = divmod(number, 36)
        result = "0123456789abcdefghijklmnopqrstuvwxyz"[remainder] + result
    return result or "0"


def row_metadata(row: dict) -> tuple[str, int, int, bool]:
    title = str(row.get("raw_title") or row.get("title") or "")
    match = ORDER_SUFFIX.search(title)
    clean = title[:match.start()] if match else title
    return (unicodedata.normalize("NFC", clean.split("｜", 1)[0]).strip(),
            int(match[1], 36) if match else 0,
            int(match[2], 36) if match else 0,
            bool(match and match[3] == "1"))


def in_album(row: dict, package: Package) -> bool:
    return (row.get("category") == package.category and row.get("is_ai") is False
            and row_metadata(row)[0] == package.site)


def select_cover(rows: list[dict], selected: dict, package: Package, stamp: str) -> None:
    # Imported rows always have an order suffix. Refuse an ambiguous manually
    # edited record instead of guessing its album/photo order or changing captions.
    if not ORDER_SUFFIX.search(str(selected.get("raw_title") or selected.get("title") or "")):
        raise ValidationError("The selected photo has no valid album ordering metadata")
    for row in rows:
        if not in_album(row, package):
            continue
        row.pop("album_cover_selected_at", None)
        for field in ("title", "raw_title"):
            value = row.get(field)
            match = ORDER_SUFFIX.search(value) if isinstance(value, str) else None
            if match:
                row[field] = value[:match.start(3)] + ("1" if row is selected else "0") + value[match.end(3):]
    selected["album_cover_selected_at"] = stamp


def process_inbox(root: Path, *, remove_archives: bool = True) -> dict[str, int]:
    root = root.resolve(strict=True)
    inbox = safe_path(root, "photo-inbox")
    if not inbox.exists():
        return {"packages": 0, "added": 0, "duplicates": 0}
    paths = sorted(inbox.glob("*.zip"))
    if len(paths) > MAX_BATCH_ARCHIVES or sum(p.stat().st_size for p in paths) > MAX_BATCH_BYTES:
        raise ValidationError("Photo inbox batch exceeds its limit")
    if not paths:
        return {"packages": 0, "added": 0, "duplicates": 0}
    # A single bad package leaves the complete published index and all images intact.
    packages = [read_package(path) for path in paths]
    index = safe_path(root, "gallery-static.json")
    if index.stat().st_size > 10 * 1024 * 1024:
        raise ValidationError("Gallery index is too large")
    rows = json.loads(index.read_text(encoding="utf-8"))
    if not isinstance(rows, list) or any(not isinstance(row, dict) for row in rows):
        raise ValidationError("Gallery index must be an array of records")
    known_rows: dict[str, list[dict]] = {}
    for row in rows:
        digest = row.get("content_sha256")
        if isinstance(digest, str):
            known_rows.setdefault(digest, []).append(row)
    for row in rows:
        url = row.get("url", "")
        if isinstance(url, str) and LOCAL_IMAGE.fullmatch(url):
            existing = safe_path(root, url)
            if existing.is_file() and existing.stat().st_size <= MAX_PHOTO_BYTES:
                digest = hashlib.sha256(existing.read_bytes()).hexdigest()
                known_rows.setdefault(digest, []).append(row)
    outputs: dict[str, bytes] = {}
    added = duplicates = 0
    index_changed = False
    stamp = datetime.now(timezone.utc).isoformat(timespec="microseconds")
    for package in packages:
        metadata = [(row, row_metadata(row)) for row in rows]
        matching = [(row, meta) for row, meta in metadata
                    if in_album(row, package)]
        album_order = matching[0][1][1] if matching else max((meta[1] for _, meta in metadata), default=0) + 1
        next_order = max((meta[2] for _, meta in matching), default=0) + 1
        selected = None
        for photo_index, photo in enumerate(package.photos):
            if photo.source_sha256 in known_rows:
                duplicates += 1
                if package.replace_cover and photo_index == 0:
                    selected = next((row for row in known_rows[photo.source_sha256]
                                     if row.get("source") == "github" and in_album(row, package)), None)
                    if selected is None:
                        raise ValidationError("The selected cover photo already belongs to another album or photo source")
                continue
            storage = f"{package.category}/{photo.source_sha256}.jpg"
            url = f"gallery-media/{storage}"
            destination = safe_path(root, url)
            if destination.exists() and (not destination.is_file() or destination.read_bytes() != photo.jpeg):
                raise ValidationError("Refusing to overwrite an existing gallery image")
            title = (f"{package.site}｜{photo.caption} ⟦{base36(album_order)}."
                     f"{base36(next_order)}.{1 if not matching and next_order == 1 else 0}⟧")
            row = {"id": str(uuid.uuid5(uuid.NAMESPACE_URL, "shinmyeong-photo:" + photo.source_sha256)),
                   "category": package.category, "title": title, "raw_title": title,
                   "is_ai": False, "source": "github", "storage_path": storage, "url": url,
                   "created_at": stamp, "content_sha256": photo.source_sha256,
                   "image_sha256": hashlib.sha256(photo.jpeg).hexdigest()}
            rows.append(row)
            outputs[url] = photo.jpeg
            known_rows.setdefault(photo.source_sha256, []).append(row)
            if package.replace_cover and photo_index == 0:
                selected = row
            added += 1
            index_changed = True
            next_order += 1
        if package.replace_cover:
            select_cover(rows, selected, package, stamp)
            index_changed = True
    # Stage on the same filesystem. All image publication precedes the one atomic
    # index swap. A failure can leave an unreferenced new image, never a broken row.
    if index_changed:
        with tempfile.TemporaryDirectory(prefix=".photo-stage-", dir=root) as staging:
            stage = Path(staging)
            staged_index = stage / "gallery-static.json"
            staged_index.write_text(json.dumps(rows, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")
            for relative, data in outputs.items():
                destination = safe_path(root, relative)
                destination.parent.mkdir(parents=True, exist_ok=True)
                staged_photo = stage / destination.name
                staged_photo.write_bytes(data)
                try:
                    # Hard linking is atomic and fails if the target already exists.
                    if os.name == "nt":
                        # Windows rename is atomic and refuses existing targets.
                        os.rename(staged_photo, destination)
                    else:
                        os.link(staged_photo, destination)
                except FileExistsError:
                    if destination.read_bytes() != data:
                        raise ValidationError("Refusing to overwrite an existing gallery image")
            os.replace(staged_index, index)
    if remove_archives:
        for package in packages:
            package.archive.unlink()
    return {"packages": len(packages), "added": added, "duplicates": duplicates}


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, default=Path(__file__).resolve().parents[1])
    parser.add_argument("--keep-archives", action="store_true", help="Validate/import without removing successful inbox ZIPs")
    args = parser.parse_args()
    try:
        result = process_inbox(args.root, remove_archives=not args.keep_archives)
        print(json.dumps(result, sort_keys=True))
        return 0
    except (ValidationError, OSError, ValueError) as error:
        # Do not print uploaded metadata, archive contents or any credentials.
        print(f"Photo import failed: {type(error).__name__}: {error}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
