const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');

const source = fs.readFileSync(path.join(__dirname, '..', 'public-photo-library.js'), 'utf8');
const primary = 'https://shinmyeongcon.co.kr/';
const backup = 'https://shinmyeongcon.pages.dev/';
const row = (id = 'one', changes = {}) => ({ id, category: 'color', title: '현장｜사진 ⟦1.1.1⟧',
  is_ai: false, storage_path: `color/${id}.jpg`, created_at: '2026-11-01T01:00:00Z',
  url: `gallery-media/color/${id}.jpg`, ...changes });

function page({ staticRows = [], liveRows = [], staticError, liveError, ready = true, list, timers } = {}) {
  const calls = { fetch: 0, list: 0, requests: [] };
  const window = { location: { href: primary + 'products.html' }, PhotoService: {
    ready, list: async () => { calls.list++; if (liveError) throw liveError; return list ? list() : liveRows; }
  } };
  const context = vm.createContext({ window, URL, AbortController, Promise,
    setTimeout: timers?.setTimeout || setTimeout, clearTimeout: timers?.clearTimeout || clearTimeout,
    fetch: async (url, options) => {
      calls.fetch++; calls.requests.push({ url, options });
      if (staticError) throw staticError;
      return { ok: true, json: async () => staticRows };
    },
    localStorage: new Proxy({}, { get() { throw Error('persistent storage must not be used'); } }),
    sessionStorage: new Proxy({}, { get() { throw Error('session cache must not be used'); } })
  });
  vm.runInContext(source, context);
  return { library: window.PublicPhotoLibrary, calls };
}

test('lazy shared promise issues one no-store fetch and one live read for four callers', async () => {
  const { library, calls } = page({ liveRows: [row()] });
  assert.equal(calls.fetch, 0);
  assert.equal(calls.list, 0);
  const requests = Array.from({ length: 4 }, () => library.load());
  assert.ok(requests.every(request => request === requests[0]));
  const result = await requests[0];
  assert.equal(result.photos.length, 1);
  assert.equal(calls.fetch, 1);
  assert.equal(calls.list, 1);
  assert.equal(calls.requests[0].url, './gallery-static.json');
  assert.equal(calls.requests[0].options.cache, 'no-store');
  assert.equal(await library.load(), result);
});

test('healthy live list owns metadata, keeps only live IDs, and takes matching backup image', async () => {
  const current = row('one', { title: '수정한 현장｜현재 설명', raw_title: '수정한 현장｜현재 설명 ⟦2.3.0⟧',
    url: 'https://example.supabase.co/storage/current.jpg' });
  const { library } = page({ liveRows: [current], staticRows: [row(), row('deleted')] });
  const result = await library.load();
  assert.equal(result.staticOnly, false);
  assert.deepEqual(Array.from(result.photos, photo => photo.id), ['one']);
  assert.equal(result.photos[0].url, backup + 'gallery-media/color/one.jpg');
  assert.equal(result.photos[0].title, current.title);
  assert.equal(result.photos[0].raw_title, current.raw_title);
});

test('successful live empty respects deletions and adds only GitHub static photos', async () => {
  const { library } = page({ staticRows: [row('deleted'), row('new', { source: 'github' })] });
  const result = await library.load();
  assert.equal(result.staticOnly, false);
  assert.deepEqual(Array.from(result.photos, photo => photo.id), ['new']);
  assert.equal(result.photos[0].source, 'github');
  assert.equal(result.photos[0].url, primary + 'gallery-media/color/new.jpg');
});

test('changed storage path never revives the previous backup image', async () => {
  const liveUrl = 'https://example.supabase.co/storage/replacement.jpg';
  const { library } = page({ staticRows: [row()],
    liveRows: [row('one', { storage_path: 'color/replacement.jpg', url: liveUrl })] });
  assert.equal((await library.load()).photos[0].url, liveUrl);
});

test('live failure uses static rows and adds verified fence/roof only in backup mode', async () => {
  const { library } = page({ liveError: Error('402'), staticRows: [row(), row('new', { source: 'github' })] });
  const result = await library.load();
  assert.equal(result.staticOnly, true);
  assert.equal(result.photos.length, 4);
  assert.equal(result.photos.find(photo => photo.id === 'one').url, backup + 'gallery-media/color/one.jpg');
  assert.equal(result.photos.find(photo => photo.id === 'new').url, primary + 'gallery-media/color/new.jpg');
  assert.equal(result.photos.find(photo => photo.id === 'f612655e-ca9b-4400-a79c-1cca23f12e5c').url,
    primary + 'assets/corporate/latest-exterior.jpg');
});

test('verified roof changes only matching backup URL and preserves saved album metadata', async () => {
  const roof = row('612c744f-bc75-4133-a2f4-86a69d7deaac', {
    title: '기존 제목｜ ⟦2.5.1⟧', storage_path: 'color/928e6984-18fa-4813-b23b-862db3db76ab.jpg' });
  const { library } = page({ liveError: Error('offline'), staticRows: [roof] });
  const result = await library.load();
  const saved = result.photos.find(photo => photo.id === roof.id);
  assert.equal(saved.title, roof.title);
  assert.equal(saved.raw_title, roof.title);
  assert.equal(saved.url, primary + 'assets/corporate/latest-roofing.jpg');
});

test('an unconfigured service does not call live and uses the backup', async () => {
  const { library, calls } = page({ ready: false, staticRows: [row()] });
  assert.equal((await library.load()).staticOnly, true);
  assert.equal(calls.list, 0);
});

test('static failure keeps healthy live data, while two failed sources reject', async () => {
  const healthy = page({ staticError: Error('offline'), liveRows: [row()] });
  const result = await healthy.library.load();
  assert.equal(result.staticOnly, false);
  assert.equal(result.photos.length, 1);
  const broken = page({ staticError: Error('offline'), liveError: Error('offline') });
  const first = broken.library.load();
  await assert.rejects(first, /Public photos could not be loaded/);
  assert.equal(broken.library.load(), first);
  assert.equal(broken.calls.fetch, 1);
});

test('non-array live data is a failure; valid empty live does not use verified fallbacks', async () => {
  const invalid = page({ liveRows: {}, staticRows: [row()] });
  assert.equal((await invalid.library.load()).staticOnly, true);
  const empty = page({ liveRows: [], staticRows: [] });
  assert.equal((await empty.library.load()).photos.length, 0);
});

test('unsafe URLs, unknown categories, malformed records and hashes are filtered', async () => {
  const bad = [row('script', { url: 'javascript:alert(1)' }), row('data', { url: 'data:image/png,x' }),
    row('credentials', { url: 'https://username:password@example.com/x.jpg' }),
    row('category', { category: 'unknown' }), row('boolean', { is_ai: 'false' }),
    row('date', { created_at: 'invalid' }), row('hash', { content_sha256: 'invalid' }), null];
  const { library } = page({ liveRows: [...bad, row('safe', { url: 'https://images.example.com/photo.jpg' })], staticRows: bad });
  const result = await library.load();
  assert.deepEqual(Array.from(result.photos, photo => photo.id), ['safe']);
});

test('duplicates are removed by ID or source hash and resulting photos are newest first', async () => {
  const digest = 'a'.repeat(64);
  const { library } = page({ liveRows: [row('older'), row('older')], staticRows: [
    row('newest', { source: 'github', content_sha256: digest, created_at: '2026-12-03T00:00:00Z' }),
    row('duplicate-content', { source: 'github', content_sha256: digest }),
    row('older', { source: 'github', created_at: '2026-12-04T00:00:00Z' })
  ] });
  const result = await library.load();
  assert.deepEqual(Array.from(result.photos, photo => photo.id), ['newest', 'older']);
});

test('a hung live listing falls back after 3 seconds without waiting indefinitely', async () => {
  const timers = new Map();
  let sequence = 0;
  const { library } = page({ staticRows: [row()], list: () => new Promise(() => {}), timers: {
    setTimeout(callback, delay) { const id = ++sequence; timers.set(id, { callback, delay }); return id; },
    clearTimeout(id) { timers.delete(id); }
  } });
  const pending = library.load();
  const liveTimer = [...timers.values()].find(timer => timer.delay === 3000);
  assert.ok(liveTimer);
  liveTimer.callback();
  assert.equal((await pending).staticOnly, true);
  assert.equal(timers.size, 0);
});
