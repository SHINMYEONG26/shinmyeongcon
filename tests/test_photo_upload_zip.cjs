/* Run with: PHOTO_TEST_PYTHON=/path/to/python node --test tests/test_photo_upload_zip.cjs
 * Requires the same Python/Pillow runtime as scripts/process_photo_inbox.py.
 * All generated archives, gallery rows and images stay inside an OS temp directory.
 */
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { test } = require('node:test');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..');
const python = process.env.PHOTO_TEST_PYTHON || 'python3';
const source = fs.readFileSync(path.join(root, 'photo-upload.js'), 'utf8');
const start = source.indexOf('  const crcTable =');
const end = source.indexOf("  form.addEventListener('submit'", start);
assert.ok(start >= 0 && end > start, 'Locate the actual frontend ZIP helpers without executing the UI');
const zipContext = vm.createContext({ Blob, TextEncoder });
vm.runInContext(`${source.slice(start, end)}\nglobalThis.zipTools = { makeZip, crc32, buildManifest };`, zipContext, { timeout: 1000 });
const { makeZip, crc32, buildManifest } = zipContext.zipTools;
const sha256 = bytes => crypto.createHash('sha256').update(bytes).digest('hex');

function runPython(args) {
  const result = spawnSync(python, args, {
    encoding: 'utf8',
    timeout: 30000,
    maxBuffer: 1024 * 1024,
    windowsHide: true,
    env: { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONDONTWRITEBYTECODE: '1' }
  });
  assert.ifError(result.error && new Error(`Set PHOTO_TEST_PYTHON to a Python runtime with Pillow. ${result.error.message}`));
  assert.equal(result.status, 0, `Python interoperability check failed:\n${result.stderr || result.stdout}`);
  return JSON.parse(result.stdout);
}

test('frontend CRC32 matches the independent standard reference vector', () => {
  assert.equal(crc32(new TextEncoder().encode('123456789')), 0xcbf43926);
});

test('actual frontend ZIP imports real JPEGs with Korean captions, order and cover', { timeout: 60000 }, async () => {
  const fixtures = ['assets/corporate/exterior.jpg', 'assets/corporate/latest-exterior.jpg'];
  const protectedFiles = [...fixtures, 'gallery-static.json'];
  const before = new Map(protectedFiles.map(file => [file, sha256(fs.readFileSync(path.join(root, file)))]));
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'shinmyeong-frontend-zip-'));
  try {
    const inbox = path.join(tempRoot, 'photo-inbox');
    fs.mkdirSync(inbox);
    fs.writeFileSync(path.join(tempRoot, 'gallery-static.json'), '[]\n');
    const captions = ['외벽 시공 전 사진', '외벽 시공 후 사진'];
    const photos = fixtures.map((fixture, index) => {
      const bytes = fs.readFileSync(path.join(root, fixture));
      const digest = sha256(bytes);
      return { bytes, digest, filename: `photos/${digest}.jpg`, caption: captions[index] };
    });
    assert.notEqual(photos[0].digest, photos[1].digest, 'Use two distinct existing JPEGs');
    const manifest = buildManifest({
      site: '한글 사진 ZIP 연동검사 현장',
      category: 'composite-sheet',
      createdAt: '2026-12-03T06:00:00.000Z',
      photos: photos.map(photo => ({ caption: photo.caption, sha256: photo.digest }))
    });
    assert.equal(Object.hasOwn(manifest, 'replace_cover'), false, 'Unchecked cover option keeps the compatible default manifest');
    const archive = makeZip([
      { name: 'manifest.json', bytes: new TextEncoder().encode(`${JSON.stringify(manifest, null, 2)}\n`) },
      ...photos.map(photo => ({ name: photo.filename, bytes: photo.bytes }))
    ]);
    const archivePath = path.join(inbox, 'frontend-photo-test.zip');
    fs.writeFileSync(archivePath, Buffer.from(await archive.arrayBuffer()));

    // Python's independent ZIP reader checks directory headers, CRCs and UTF-8;
    // Pillow decodes both real fixture images rather than accepting fake JPEG bytes.
    const inspected = runPython(['-c', String.raw`
import hashlib, io, json, sys, zipfile
from PIL import Image
with zipfile.ZipFile(sys.argv[1]) as archive:
    assert archive.testzip() is None, 'ZIP CRC check failed'
    manifest = json.loads(archive.read('manifest.json').decode('utf-8'))
    assert manifest['site'] == '한글 사진 ZIP 연동검사 현장'
    assert [p['caption'] for p in manifest['photos']] == ['외벽 시공 전 사진', '외벽 시공 후 사진']
    assert archive.namelist() == ['manifest.json'] + [p['file'] for p in manifest['photos']]
    for member in archive.infolist():
        assert not member.is_dir() and member.flag_bits & 0x800
        assert member.compress_type == zipfile.ZIP_STORED
    for photo in manifest['photos']:
        data = archive.read(photo['file'])
        assert hashlib.sha256(data).hexdigest() == photo['sha256']
        with Image.open(io.BytesIO(data)) as image:
            assert image.format == 'JPEG'
            image.verify()
    print(json.dumps({'entries': len(archive.infolist()), 'photos': len(manifest['photos'])}))
`, archivePath]);
    assert.deepEqual(inspected, { entries: 3, photos: 2 });

    // The real CLI is given only the disposable root, never the checkout root.
    const result = runPython([path.join(root, 'scripts', 'process_photo_inbox.py'), '--root', tempRoot]);
    assert.deepEqual(result, { added: 2, duplicates: 0, packages: 1 });
    assert.equal(fs.existsSync(archivePath), false, 'Successful inbox package is consumed');
    const rows = JSON.parse(fs.readFileSync(path.join(tempRoot, 'gallery-static.json'), 'utf8'));
    assert.equal(rows.length, 2);
    rows.forEach((row, index) => {
      const photo = photos[index];
      assert.equal(row.source, 'github');
      assert.equal(row.is_ai, false);
      assert.equal(row.category, manifest.category);
      assert.equal(row.content_sha256, photo.digest);
      assert.equal(row.storage_path, `${manifest.category}/${photo.digest}.jpg`);
      assert.equal(row.url, `gallery-media/${row.storage_path}`);
      assert.equal(row.title, `${manifest.site}｜${photo.caption} ⟦1.${index + 1}.${index === 0 ? 1 : 0}⟧`);
      assert.equal(row.raw_title, row.title);
      assert.ok(Number.isFinite(Date.parse(row.created_at)));
      const output = fs.readFileSync(path.join(tempRoot, ...row.url.split('/')));
      assert.equal(output[0], 0xff);
      assert.equal(output[1], 0xd8);
      assert.equal(row.image_sha256, sha256(output));
    });

    // Exercise the same public metadata parser/order service used by album pages.
    const albumContext = vm.createContext({ window: {} });
    vm.runInContext(fs.readFileSync(path.join(root, 'site-albums.js'), 'utf8'), albumContext);
    albumContext.SiteAlbums = albumContext.window.SiteAlbums;
    vm.runInContext(fs.readFileSync(path.join(root, 'album-order-service.js'), 'utf8'), albumContext);
    const albums = albumContext.window.SiteAlbums;
    const groups = albums.group(rows);
    assert.equal(groups.length, 1);
    assert.equal(groups[0].name, manifest.site);
    await albumContext.window.SiteAlbumOrder.load(rows);
    const [album] = albumContext.window.SiteAlbumOrder.apply(groups);
    assert.equal(album.photos.length, 2);
    assert.equal(album.cover.content_sha256, photos[0].digest);
    album.photos.forEach((photo, index) => {
      assert.equal(photo.site, manifest.site);
      assert.equal(photo.caption, captions[index]);
      assert.equal(photo.albumOrder, 1);
      assert.equal(photo.photoOrder, index + 1);
      assert.equal(photo.isCover, index === 0);
      assert.equal(photo.content_sha256, photos[index].digest);
    });
  } finally {
    const resolvedTempRoot = path.resolve(tempRoot);
    assert.equal(path.dirname(resolvedTempRoot), path.resolve(os.tmpdir()));
    assert.ok(path.basename(resolvedTempRoot).startsWith('shinmyeong-frontend-zip-'));
    fs.rmSync(resolvedTempRoot, { recursive: true, force: true });
    protectedFiles.forEach(file => assert.equal(sha256(fs.readFileSync(path.join(root, file))), before.get(file), `${file} remains unchanged`));
  }
});

test('checked frontend cover option appends a new photo and replaces the existing cover', { timeout: 60000 }, async () => {
  const fixtures = ['assets/corporate/exterior.jpg', 'assets/corporate/latest-exterior.jpg'];
  const protectedFiles = [...fixtures, 'gallery-static.json'];
  const before = new Map(protectedFiles.map(file => [file, sha256(fs.readFileSync(path.join(root, file)))]));
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'shinmyeong-frontend-zip-'));
  try {
    const inbox = path.join(tempRoot, 'photo-inbox');
    fs.mkdirSync(inbox);
    fs.writeFileSync(path.join(tempRoot, 'gallery-static.json'), '[]\n');
    const photos = fixtures.map((fixture, index) => {
      const bytes = fs.readFileSync(path.join(root, fixture));
      return { bytes, sha256: sha256(bytes), caption: index === 0 ? '기존 대표사진' : '새로 선택한 대표사진' };
    });
    const makePackage = async (photo, replaceCover, filename) => {
      const manifest = buildManifest({
        site: '기존 현장 대표사진 변경 검사', category: 'composite-sheet',
        createdAt: '2026-12-06T06:00:00.000Z', photos: [photo], replaceCover
      });
      const zip = makeZip([
        { name: 'manifest.json', bytes: new TextEncoder().encode(`${JSON.stringify(manifest, null, 2)}\n`) },
        { name: manifest.photos[0].file, bytes: photo.bytes }
      ]);
      const archivePath = path.join(inbox, filename);
      fs.writeFileSync(archivePath, Buffer.from(await zip.arrayBuffer()));
      return { manifest, archivePath };
    };
    const initial = await makePackage(photos[0], false, 'initial.zip');
    assert.equal(Object.hasOwn(initial.manifest, 'replace_cover'), false);
    assert.deepEqual(runPython([path.join(root, 'scripts', 'process_photo_inbox.py'), '--root', tempRoot]),
      { added: 1, duplicates: 0, packages: 1 });
    const initialRows = JSON.parse(fs.readFileSync(path.join(tempRoot, 'gallery-static.json'), 'utf8'));
    const originalPhotoPath = path.join(tempRoot, ...initialRows[0].url.split('/'));
    const originalPhotoHash = sha256(fs.readFileSync(originalPhotoPath));

    const replacement = await makePackage(photos[1], true, 'replace-cover.zip');
    assert.equal(replacement.manifest.replace_cover, true);
    const inspected = runPython(['-c', String.raw`
import json, sys, zipfile
with zipfile.ZipFile(sys.argv[1]) as archive:
    assert archive.testzip() is None
    manifest = json.loads(archive.read('manifest.json').decode('utf-8'))
    assert manifest['replace_cover'] is True
    print(json.dumps({'replace_cover': manifest['replace_cover'], 'photos': len(manifest['photos'])}))
`, replacement.archivePath]);
    assert.deepEqual(inspected, { replace_cover: true, photos: 1 });
    assert.deepEqual(runPython([path.join(root, 'scripts', 'process_photo_inbox.py'), '--root', tempRoot]),
      { added: 1, duplicates: 0, packages: 1 });
    const rows = JSON.parse(fs.readFileSync(path.join(tempRoot, 'gallery-static.json'), 'utf8'));
    assert.equal(rows.length, 2, 'New photo appends to the exact existing album');
    assert.equal(rows[0].id, initialRows[0].id);
    assert.match(rows[0].raw_title, / ⟦1\.1\.0⟧$/);
    assert.match(rows[1].raw_title, / ⟦1\.2\.1⟧$/);
    assert.equal(rows[1].source, 'github');
    assert.equal(rows[1].content_sha256, photos[1].sha256);
    assert.ok(Number.isFinite(Date.parse(rows[1].album_cover_selected_at)));
    assert.equal(Object.hasOwn(rows[0], 'album_cover_selected_at'), false);
    assert.equal(sha256(fs.readFileSync(originalPhotoPath)), originalPhotoHash, 'Changing cover preserves original JPEG bytes');

    const albumContext = vm.createContext({ window: {} });
    vm.runInContext(fs.readFileSync(path.join(root, 'site-albums.js'), 'utf8'), albumContext);
    albumContext.SiteAlbums = albumContext.window.SiteAlbums;
    vm.runInContext(fs.readFileSync(path.join(root, 'album-order-service.js'), 'utf8'), albumContext);
    await albumContext.window.SiteAlbumOrder.load(rows);
    const [album] = albumContext.window.SiteAlbumOrder.apply(albumContext.SiteAlbums.group(rows));
    assert.equal(album.name, replacement.manifest.site);
    assert.equal(album.photos.length, 2);
    assert.equal(album.cover.content_sha256, photos[1].sha256);
    assert.equal(album.photos[0].caption, photos[0].caption);
    assert.equal(album.photos[1].caption, photos[1].caption);
  } finally {
    const resolvedTempRoot = path.resolve(tempRoot);
    assert.equal(path.dirname(resolvedTempRoot), path.resolve(os.tmpdir()));
    assert.ok(path.basename(resolvedTempRoot).startsWith('shinmyeong-frontend-zip-'));
    fs.rmSync(resolvedTempRoot, { recursive: true, force: true });
    protectedFiles.forEach(file => assert.equal(sha256(fs.readFileSync(path.join(root, file))), before.get(file), `${file} remains unchanged`));
  }
});
