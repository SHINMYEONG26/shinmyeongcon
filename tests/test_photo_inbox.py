"""Security and transaction tests: python -m unittest discover -s tests -v."""
import hashlib
import importlib.util
import io
import json
from pathlib import Path
import stat
import sys
import tempfile
import unittest
import unicodedata
from unittest.mock import patch
import zipfile

from PIL import Image

SCRIPT = Path(__file__).resolve().parents[1] / "scripts" / "process_photo_inbox.py"
SPEC = importlib.util.spec_from_file_location("photo_importer", SCRIPT)
importer = importlib.util.module_from_spec(SPEC)
sys.modules[SPEC.name] = importer
SPEC.loader.exec_module(importer)


def image_bytes(color="red", fmt="JPEG"):
    output = io.BytesIO()
    Image.new("RGB", (48, 32), color).save(output, fmt)
    return output.getvalue()


class PhotoInboxTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        (self.root / "photo-inbox").mkdir()
        self.index = self.root / "gallery-static.json"
        self.index.write_text("[]", encoding="utf-8")

    def package(self, name="upload.zip", images=None, transform=None, extra=None):
        images = images if images is not None else [(image_bytes(), "jpg", "지붕 시공 후")]
        manifest = {"version": 1, "site": "인천 테스트 현장", "category": "color",
                    "created_at": "2026-12-03T01:00:00.000Z", "photos": []}
        files = {}
        for data, extension, caption in images:
            digest = hashlib.sha256(data).hexdigest()
            filename = f"photos/{digest}.{extension}"
            manifest["photos"].append({"file": filename, "caption": caption, "sha256": digest})
            files[filename] = data
        if transform:
            transform(manifest)
        path = self.root / "photo-inbox" / name
        with zipfile.ZipFile(path, "w", zipfile.ZIP_DEFLATED) as archive:
            archive.writestr("manifest.json", json.dumps(manifest, ensure_ascii=False))
            for filename, data in files.items():
                archive.writestr(filename, data)
            for filename, data in extra or []:
                archive.writestr(filename, data)
        return path

    def rows(self):
        return json.loads(self.index.read_text(encoding="utf-8"))

    def assert_rejected_without_mutation(self):
        before = self.index.read_bytes()
        with self.assertRaises((importer.ValidationError, ValueError)):
            importer.process_inbox(self.root)
        self.assertEqual(self.index.read_bytes(), before)
        self.assertFalse((self.root / "gallery-media").exists())

    def test_valid_package_order_cover_format_and_metadata(self):
        archive = self.package(images=[(image_bytes("red"), "jpg", "시공 전"),
                                       (image_bytes("blue", "PNG"), "png", "시공 후")])
        result = importer.process_inbox(self.root)
        self.assertEqual(result, {"packages": 1, "added": 2, "duplicates": 0})
        self.assertFalse(archive.exists())
        rows = self.rows()
        self.assertTrue(rows[0]["raw_title"].endswith(" ⟦1.1.1⟧"))
        self.assertTrue(rows[1]["raw_title"].endswith(" ⟦1.2.0⟧"))
        self.assertFalse(rows[0]["is_ai"])
        self.assertEqual(rows[0]["source"], "github")
        for row in rows:
            with Image.open(self.root / row["url"]) as image:
                self.assertEqual(image.format, "JPEG")
                self.assertEqual(len(image.getexif()), 0)
                self.assertEqual(image.size, (48, 32))

    def test_repeat_package_deduplicates_and_preserves_existing_bytes(self):
        self.package()
        importer.process_inbox(self.root)
        before = self.index.read_bytes()
        self.package(name="repeat.zip")
        self.assertEqual(importer.process_inbox(self.root), {"packages": 1, "added": 0, "duplicates": 1})
        self.assertEqual(before, self.index.read_bytes())

    def test_legacy_local_image_hash_is_deduplicated(self):
        data = image_bytes()
        (self.root / "gallery-media" / "color").mkdir(parents=True)
        (self.root / "gallery-media" / "color" / "old.jpg").write_bytes(data)
        rows = [{"id": "legacy", "url": "gallery-media/color/old.jpg", "title": "기존 현장｜사진",
                 "category": "color", "is_ai": False}]
        self.index.write_text(json.dumps(rows), encoding="utf-8")
        self.package()
        self.assertEqual(importer.process_inbox(self.root)["duplicates"], 1)
        self.assertEqual(self.rows(), rows)

    def test_append_to_existing_site_keeps_cover_and_order(self):
        self.package()
        importer.process_inbox(self.root)
        self.package(name="second.zip", images=[(image_bytes("green"), "jpg", "추가 사진")])
        importer.process_inbox(self.root)
        self.assertTrue(self.rows()[0]["raw_title"].endswith(" ⟦1.1.1⟧"))
        self.assertTrue(self.rows()[1]["raw_title"].endswith(" ⟦1.2.0⟧"))

    def test_replace_cover_new_photo_clears_old_flags_and_preserves_other_fields(self):
        self.package(images=[(image_bytes("red"), "jpg", "시공 전"),
                             (image_bytes("blue"), "jpg", "기존 대표사진")],
                     transform=lambda manifest: manifest.update(replace_cover=True))
        importer.process_inbox(self.root)
        before = self.rows()
        original_bytes = {row["url"]: (self.root / row["url"]).read_bytes() for row in before}
        self.package(name="replace.zip", images=[(image_bytes("green"), "jpg", "새 대표사진"),
                                                (image_bytes("yellow"), "jpg", "추가 사진")],
                     transform=lambda manifest: manifest.update(replace_cover=True))
        self.assertEqual(importer.process_inbox(self.root), {"packages": 1, "added": 2, "duplicates": 0})
        rows = self.rows()
        self.assertEqual([importer.row_metadata(row)[3] for row in rows], [False, False, True, False])
        self.assertEqual([importer.row_metadata(row)[1:3] for row in rows], [(1, 1), (1, 2), (1, 3), (1, 4)])
        self.assertEqual([row.get("album_cover_selected_at") is not None for row in rows], [False, False, True, False])
        self.assertRegex(rows[2]["album_cover_selected_at"], r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}\+00:00$")
        for old, updated in zip(before, rows):
            expected = dict(old)
            expected.pop("album_cover_selected_at", None)
            for field in ("title", "raw_title"):
                expected[field] = expected[field].replace(" ⟦1.1.1⟧", " ⟦1.1.0⟧")
            self.assertEqual(updated, expected)
            self.assertEqual((self.root / updated["url"]).read_bytes(), original_bytes[updated["url"]])

    def test_explicit_false_append_preserves_selected_cover_marker(self):
        self.package(transform=lambda manifest: manifest.update(replace_cover=True))
        importer.process_inbox(self.root)
        selected = self.rows()[0]
        self.package(images=[(image_bytes("green"), "jpg", "추가 사진")],
                     transform=lambda manifest: manifest.update(replace_cover=False))
        importer.process_inbox(self.root)
        self.assertEqual(self.rows()[0], selected)
        self.assertFalse(importer.row_metadata(self.rows()[1])[3])
        self.assertNotIn("album_cover_selected_at", self.rows()[1])

    def test_duplicate_existing_photo_can_be_selected_without_writing_images(self):
        self.package(images=[(image_bytes("red"), "jpg", "기존 대표사진"),
                             (image_bytes("blue"), "jpg", "선택할 기존사진")])
        importer.process_inbox(self.root)
        before = self.rows()
        image_data = {row["url"]: (self.root / row["url"]).read_bytes() for row in before}
        archive = self.package(images=[(image_bytes("blue"), "jpg", "이 설명으로 덮어쓰면 안 됨")],
                               transform=lambda manifest: manifest.update(replace_cover=True))
        with patch.object(importer.os, "link", side_effect=AssertionError("must not install an image")), \
                patch.object(importer.os, "rename", side_effect=AssertionError("must not install an image")):
            self.assertEqual(importer.process_inbox(self.root), {"packages": 1, "added": 0, "duplicates": 1})
        rows = self.rows()
        self.assertFalse(archive.exists())
        self.assertTrue(rows[0]["raw_title"].endswith(" ⟦1.1.0⟧"))
        self.assertEqual(rows[1]["raw_title"], "인천 테스트 현장｜선택할 기존사진 ⟦1.2.1⟧")
        self.assertNotIn("album_cover_selected_at", rows[0])
        self.assertIn("album_cover_selected_at", rows[1])
        self.assertEqual([row["id"] for row in rows], [row["id"] for row in before])
        for row in rows:
            self.assertEqual((self.root / row["url"]).read_bytes(), image_data[row["url"]])

    def test_same_album_comparison_normalizes_nfc_and_trims_site(self):
        self.package()
        importer.process_inbox(self.root)
        rows = self.rows()
        for field in ("title", "raw_title"):
            rows[0][field] = "  " + unicodedata.normalize("NFD", rows[0][field].replace("현장｜", "현장  ｜"))
        self.index.write_text(json.dumps(rows, ensure_ascii=False), encoding="utf-8")
        self.package(transform=lambda manifest: manifest.update(replace_cover=True))
        self.assertEqual(importer.process_inbox(self.root)["added"], 0)
        selected = self.rows()[0]
        self.assertIn("album_cover_selected_at", selected)
        self.assertEqual(selected["raw_title"], rows[0]["raw_title"])

    def test_replace_cover_rejects_non_boolean_values(self):
        for value in (None, 0, 1, "true", "false", [], {}):
            with self.subTest(value=value):
                archive = self.package(transform=lambda manifest: manifest.update(replace_cover=value))
                self.assert_rejected_without_mutation()
                archive.unlink()

    def test_selected_duplicate_in_another_album_or_category_is_atomic_error(self):
        self.package()
        importer.process_inbox(self.root)
        before = self.index.read_bytes()
        original = self.rows()[0]
        original_bytes = (self.root / original["url"]).read_bytes()
        for change in ({"site": "다른 현장"}, {"category": "composite-sheet"}):
            with self.subTest(change=change):
                archive = self.package(images=[(image_bytes("red"), "jpg", ""),
                                               (image_bytes("green"), "jpg", "새 사진")],
                    transform=lambda manifest: manifest.update(replace_cover=True, **change))
                with self.assertRaises(importer.ValidationError):
                    importer.process_inbox(self.root)
                self.assertEqual(self.index.read_bytes(), before)
                self.assertEqual((self.root / original["url"]).read_bytes(), original_bytes)
                self.assertEqual(len(list((self.root / "gallery-media").rglob("*.jpg"))), 1)
                self.assertTrue(archive.exists())
                archive.unlink()

    def test_cover_duplicate_from_legacy_source_cannot_be_reassigned(self):
        data = image_bytes()
        rows = [{"id": "legacy", "url": "gallery-media/color/old.jpg", "title": "인천 테스트 현장｜원본 ⟦1.1.1⟧",
                 "content_sha256": hashlib.sha256(data).hexdigest(), "category": "color", "is_ai": False}]
        self.index.write_text(json.dumps(rows), encoding="utf-8")
        self.package(transform=lambda manifest: manifest.update(replace_cover=True))
        self.assert_rejected_without_mutation()

    def test_replacing_legacy_cover_only_changes_its_encoded_flags(self):
        legacy = {"id": "legacy", "category": "color", "is_ai": False,
                  "title": "인천 테스트 현장｜원래 사진 설명 ⟦2.a.1⟧",
                  "raw_title": "인천 테스트 현장｜원래 사진 설명 ⟦2.a.1⟧", "custom_field": {"preserve": True}}
        self.index.write_text(json.dumps([legacy], ensure_ascii=False), encoding="utf-8")
        self.package(transform=lambda manifest: manifest.update(replace_cover=True))
        importer.process_inbox(self.root)
        updated, selected = self.rows()
        expected = dict(legacy)
        expected["title"] = expected["raw_title"] = "인천 테스트 현장｜원래 사진 설명 ⟦2.a.0⟧"
        self.assertEqual(updated, expected)
        self.assertTrue(selected["raw_title"].endswith(" ⟦2.b.1⟧"))
        self.assertIn("album_cover_selected_at", selected)

    def test_unrelated_album_cover_and_marker_are_unchanged(self):
        self.package(transform=lambda manifest: manifest.update(replace_cover=True))
        importer.process_inbox(self.root)
        unrelated = self.rows()[0]
        self.package(images=[(image_bytes("blue"), "jpg", "새 현장 대표")],
                     transform=lambda manifest: manifest.update(site="다른 현장", replace_cover=True))
        importer.process_inbox(self.root)
        self.assertEqual(self.rows()[0], unrelated)
        self.assertTrue(importer.row_metadata(self.rows()[1])[3])

    def test_later_invalid_cover_package_prevents_entire_batch_mutation(self):
        self.package()
        importer.process_inbox(self.root)
        before = self.index.read_bytes()
        self.package(name="a-valid.zip", images=[(image_bytes("blue"), "jpg", "새 대표")],
                     transform=lambda manifest: manifest.update(replace_cover=True))
        self.package(name="z-invalid.zip",
                     transform=lambda manifest: manifest.update(site="다른 현장", replace_cover=True))
        with self.assertRaises(importer.ValidationError):
            importer.process_inbox(self.root)
        self.assertEqual(self.index.read_bytes(), before)
        self.assertEqual(len(list((self.root / "gallery-media").rglob("*.jpg"))), 1)
        self.assertEqual(len(list((self.root / "photo-inbox").glob("*.zip"))), 2)

    def test_cover_only_swap_failure_keeps_original_index_and_archives(self):
        self.package(images=[(image_bytes("red"), "jpg", "원래 대표"),
                             (image_bytes("blue"), "jpg", "변경할 사진")])
        importer.process_inbox(self.root)
        before = self.index.read_bytes()
        archive = self.package(images=[(image_bytes("blue"), "jpg", "")],
                               transform=lambda manifest: manifest.update(replace_cover=True))
        with patch.object(importer.os, "replace", side_effect=OSError("simulated index swap failure")):
            with self.assertRaises(OSError):
                importer.process_inbox(self.root)
        self.assertEqual(self.index.read_bytes(), before)
        self.assertTrue(archive.exists())
        self.assertEqual(importer.process_inbox(self.root), {"packages": 1, "added": 0, "duplicates": 1})

    def test_second_site_allocates_new_album_order(self):
        self.package()
        importer.process_inbox(self.root)
        self.package(images=[(image_bytes("blue"), "jpg", "")],
                     transform=lambda manifest: manifest.update(site="새 현장"))
        importer.process_inbox(self.root)
        self.assertTrue(self.rows()[1]["raw_title"].endswith(" ⟦2.1.1⟧"))

    def test_all_packages_are_validated_before_any_publication(self):
        self.package(name="a-valid.zip")
        self.package(name="z-invalid.zip", images=[(b"not an image", "jpg", "")])
        self.assert_rejected_without_mutation()
        self.assertEqual(len(list((self.root / "photo-inbox").glob("*.zip"))), 2)

    def test_unsafe_member_names(self):
        for name in ("../outside.jpg", "/absolute.jpg", "photos/../file.jpg", "photos\\file.jpg",
                     "C:/file.jpg", ".github/workflows/evil.yml", "photos/", "index.html"):
            with self.subTest(name=name):
                archive = self.package(extra=[(name, b"x")])
                self.assert_rejected_without_mutation()
                archive.unlink()

    def test_symlink_members_are_rejected(self):
        archive = self.package()
        info = zipfile.ZipInfo("photos/" + "a" * 64 + ".jpg")
        info.create_system = 3
        info.external_attr = (stat.S_IFLNK | 0o777) << 16
        with zipfile.ZipFile(archive, "a") as output:
            output.writestr(info, "../../index.html")
        self.assert_rejected_without_mutation()

    def test_duplicate_member_names_are_rejected(self):
        archive = self.package()
        with self.assertWarns(UserWarning), zipfile.ZipFile(archive, "a") as output:
            output.writestr("manifest.json", "{}")
        self.assert_rejected_without_mutation()

    def test_manifest_metadata_validation(self):
        changes = [lambda m: m.update(version=True), lambda m: m.update(version=2),
                   lambda m: m.update(category="../../arbitrary"), lambda m: m.update(site=""),
                   lambda m: m.update(site="현장｜다른 이름"), lambda m: m.update(site="x" * 81),
                   lambda m: m.update(site="<script>alert(1)</script>"),
                   lambda m: m.update(created_at="2026-12-03T00:00:00"),
                   lambda m: m.update(url="https://untrusted.invalid/image"),
                   lambda m: m["photos"][0].update(caption="x" * 121),
                   lambda m: m["photos"][0].update(caption="x\nline"),
                   lambda m: m["photos"][0].update(caption=" ⟦a.b.1⟧"),
                   lambda m: m["photos"][0].update(file="https://untrusted.invalid/x.jpg"),
                   lambda m: m["photos"][0].update(sha256="f" * 64)]
        for change in changes:
            with self.subTest(change=change):
                archive = self.package(transform=change)
                self.assert_rejected_without_mutation()
                archive.unlink()

    def test_non_image_and_wrong_extension_are_rejected(self):
        for data, extension in [(b"<svg onload='alert(1)'></svg>", "jpg"),
                                (image_bytes(fmt="PNG"), "jpg"),
                                (image_bytes(), "png")]:
            with self.subTest(extension=extension):
                archive = self.package(images=[(data, extension, "")])
                self.assert_rejected_without_mutation()
                archive.unlink()

    def test_truncated_images_are_rejected(self):
        self.package(images=[(image_bytes()[:-20], "jpg", "")])
        self.assert_rejected_without_mutation()

    def test_invalid_zip_is_rejected_without_any_update(self):
        path = self.root / "photo-inbox" / "broken.zip"
        path.write_bytes(b"PK\x03\x04broken")
        self.assert_rejected_without_mutation()

    def test_image_pixel_limit(self):
        self.package()
        with patch.object(importer, "MAX_PIXELS", 100):
            self.assert_rejected_without_mutation()

    def test_archive_and_member_limits(self):
        for name in ("MAX_ARCHIVE_BYTES", "MAX_PHOTO_BYTES", "MAX_TOTAL_BYTES", "MAX_MANIFEST_BYTES"):
            with self.subTest(limit=name):
                archive = self.package()
                with patch.object(importer, name, 1):
                    self.assert_rejected_without_mutation()
                archive.unlink()

    def test_no_overwrite_of_preexisting_destination(self):
        data = image_bytes()
        digest = hashlib.sha256(data).hexdigest()
        destination = self.root / "gallery-media" / "color" / f"{digest}.jpg"
        destination.parent.mkdir(parents=True)
        destination.write_bytes(b"existing unrelated bytes")
        self.package()
        before = self.index.read_bytes()
        with self.assertRaises(importer.ValidationError):
            importer.process_inbox(self.root)
        self.assertEqual(destination.read_bytes(), b"existing unrelated bytes")
        self.assertEqual(self.index.read_bytes(), before)

    def test_index_swap_failure_does_not_publish_partial_gallery(self):
        archive = self.package()
        before = self.index.read_bytes()
        with patch.object(importer.os, "replace", side_effect=OSError("simulated filesystem failure")):
            with self.assertRaises(OSError):
                importer.process_inbox(self.root)
        self.assertEqual(self.index.read_bytes(), before)
        self.assertTrue(archive.exists())
        # An unreferenced staged image is harmless and the retry is deterministic.
        self.assertEqual(importer.process_inbox(self.root)["added"], 1)
        self.assertEqual(len(self.rows()), 1)

    def test_exif_and_appended_code_are_removed(self):
        image = Image.new("RGB", (48, 32), "red")
        exif = Image.Exif()
        exif[0x010E] = "private location description"
        data = io.BytesIO()
        image.save(data, "JPEG", exif=exif)
        self.package(images=[(data.getvalue() + b"<script>untrusted</script>", "jpg", "")])
        importer.process_inbox(self.root)
        result = (self.root / self.rows()[0]["url"]).read_bytes()
        self.assertNotIn(b"private location", result)
        self.assertNotIn(b"<script>", result)


if __name__ == "__main__":
    unittest.main()
