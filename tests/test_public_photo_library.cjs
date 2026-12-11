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

function page({ staticRows = [], liveRows = [], staticError, liveError, ready = true, list, timers, legacyLive = true, publicMode = false, overrides = [], managementError = false } = {}) {
  const calls = { fetch: 0, managedFetch: 0, list: 0, requests: [], managedRequests: [] };
  const window = { location: { href: primary + 'products.html' }, PUBLIC_PHOTO_LIVE_READS: legacyLive, SITE_PUBLIC_MODE: publicMode, PhotoService: {
    ready, list: async () => { calls.list++; if (liveError) throw liveError; return list ? list() : liveRows; }
  } };
  const context = vm.createContext({ window, URL, AbortController, AbortSignal, Promise,
    setTimeout: timers?.setTimeout || setTimeout, clearTimeout: timers?.clearTimeout || clearTimeout,
    fetch: async (url, options) => {
      if (String(url).endsWith('/api/photo-overrides')) {
        calls.managedFetch++; calls.managedRequests.push({ url, options });
        return { ok: !managementError, json: async () => ({ overrides }) };
      }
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

test('lazy shared promise issues one static fetch, one management fetch and one live read for four callers', async () => {
  const { library, calls } = page({ liveRows: [row()] });
  assert.equal(calls.fetch, 0);
  assert.equal(calls.list, 0);
  const requests = Array.from({ length: 4 }, () => library.load());
  assert.ok(requests.every(request => request === requests[0]));
  const result = await requests[0];
  assert.equal(result.photos.length, 1);
  assert.equal(calls.fetch, 1);
  assert.equal(calls.list, 1);
  assert.equal(calls.managedFetch, 1);
  assert.equal(calls.requests[0].url, './gallery-static.json');
  assert.equal(calls.requests[0].options.cache, 'no-store');
  assert.equal(await library.load(), result);
});

test('default static mode makes no live call and respects absent/deleted legacy photos', async () => {
  const { library, calls } = page({ legacyLive: false, liveRows: [row('deleted')], staticRows: [row('new', { source: 'github' })] });
  const result = await library.load();
  assert.equal(calls.list, 0);
  assert.equal(result.staticOnly, true);
  assert.deepEqual(Array.from(result.photos, photo => photo.id), ['new']);
});

test('public mode cannot opt into live and resolves exported local gallery assets on the primary origin', async () => {
  const { library, calls } = page({ publicMode: true, legacyLive: true, staticRows: [
    row('local', { url: 'assets/public-gallery/local.jpg' }),
    row('remote', { url: 'https://project.supabase.co/storage/v1/object/public/photos/photo.jpg' })] });
  const result = await library.load();
  assert.equal(calls.list, 0);
  assert.equal(result.photos.length, 1);
  assert.equal(result.photos[0].url, primary + 'assets/public-gallery/local.jpg');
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

const coverSelectedAt = '2026-12-06T10:20:30.123456+00:00';
const coverBit = photo => / ⟦[0-9a-z]+\.[0-9a-z]+\.1⟧$/.test(photo.raw_title || photo.title);
const coverIds = photos => Array.from(photos.filter(coverBit), photo => photo.id).sort();

test('a GitHub cover choice overrides an old healthy live cover without changing live metadata', async () => {
  const live = Object.freeze(row('old', { title: '현장｜기존 사진', raw_title: '현장｜기존 사진 ⟦a.3.1⟧' }));
  const selected = Object.freeze(row('new', { source: 'github', title: '현장｜새 대표 ⟦a.4.1⟧',
    album_cover_selected_at: coverSelectedAt }));
  const { library } = page({ liveRows: [live], staticRows: [row('old'), selected] });
  const result = await library.load();
  assert.equal(result.staticOnly, false);
  assert.deepEqual(coverIds(result.photos), ['new']);
  const old = result.photos.find(photo => photo.id === 'old');
  assert.equal(old.title, '현장｜기존 사진');
  assert.equal(old.raw_title, '현장｜기존 사진 ⟦a.3.0⟧');
  assert.equal(result.photos.find(photo => photo.id === 'new').album_cover_selected_at, coverSelectedAt);
  assert.equal(live.raw_title, '현장｜기존 사진 ⟦a.3.1⟧');
  assert.equal(selected.title, '현장｜새 대표 ⟦a.4.1⟧');
});

test('fallback applies one selected cover and preserves both title texts and encoded orders', async () => {
  const old = row('old', { title: '현장｜예전 설명 ⟦2.7.1⟧', raw_title: '현장｜원본 설명 ⟦2.7.1⟧' });
  const selected = row('selected', { source: 'github', title: '현장｜선택 사진 ⟦2.8.0⟧',
    album_cover_selected_at: coverSelectedAt });
  const input = JSON.stringify([old, selected]);
  const { library } = page({ liveError: Error('402'), staticRows: [old, selected] });
  const result = await library.load();
  const photos = result.photos.filter(photo => ['old', 'selected'].includes(photo.id));
  assert.deepEqual(coverIds(photos), ['selected']);
  assert.equal(photos.find(photo => photo.id === 'old').title, '현장｜예전 설명 ⟦2.7.0⟧');
  assert.equal(photos.find(photo => photo.id === 'old').raw_title, '현장｜원본 설명 ⟦2.7.0⟧');
  assert.equal(photos.find(photo => photo.id === 'selected').title, '현장｜선택 사진 ⟦2.8.1⟧');
  assert.equal(JSON.stringify([old, selected]), input);
});

test('cover grouping normalizes site Unicode and whitespace but isolates category, site and AI', async () => {
  const selected = row('new', { source: 'github', title: '가 현장｜추가 ⟦1.2.1⟧',
    album_cover_selected_at: coverSelectedAt });
  const same = row('same', { title: ' 가 현장 ｜기존 ⟦1.1.1⟧' });
  const category = row('category', { category: 'composite-sheet', storage_path: 'composite-sheet/category.jpg',
    title: '가 현장｜다른 분야 ⟦1.1.1⟧' });
  const site = row('site', { title: '다른 현장｜기존 ⟦1.1.1⟧' });
  const ai = row('ai', { is_ai: true, title: '가 현장｜참고 ⟦1.1.1⟧' });
  const noMetadata = row('plain', { title: '가 현장｜메타데이터 없음' });
  const { library } = page({ liveRows: [same, category, site, ai, noMetadata], staticRows: [selected] });
  const result = await library.load();
  assert.deepEqual(coverIds(result.photos), ['ai', 'category', 'new', 'site']);
  assert.equal(result.photos.find(photo => photo.id === 'plain').raw_title, noMetadata.title);
  assert.equal(result.photos.find(photo => photo.id === 'same').title, ' 가 현장 ｜기존 ⟦1.1.0⟧');
});

test('invalid or ineligible selection markers are ignored rather than dropping photographs', async () => {
  for (const marker of ['invalid', '2026-12-06', 'December 6, 2026', '2026-12-06T10:00:00',
    '2026-02-30T10:00:00Z', '2026-12-06T24:00:00Z', '2026-12-06T10:00:00+99:00', 42, null]) {
    const { library } = page({ liveRows: [row('old')], staticRows: [row('new', { source: 'github',
      title: '현장｜새 사진 ⟦1.2.0⟧', album_cover_selected_at: marker })] });
    const result = await library.load();
    assert.deepEqual(coverIds(result.photos), ['old']);
    assert.equal(result.photos.find(photo => photo.id === 'new').album_cover_selected_at, undefined);
  }
  const { library } = page({ liveRows: [row('old', { album_cover_selected_at: coverSelectedAt })],
    staticRows: [row('ai', { source: 'github', is_ai: true, album_cover_selected_at: coverSelectedAt })] });
  const result = await library.load();
  assert.ok(result.photos.every(photo => photo.album_cover_selected_at === undefined));
});

test('multiple valid choices use newest microsecond timestamp then a deterministic ID tie-break', async () => {
  const choices = [row('older', { source: 'github', title: '현장｜먼저 ⟦1.2.1⟧',
    album_cover_selected_at: '2026-12-06T10:20:30.123455+00:00' }),
  row('tie-a', { source: 'github', title: '현장｜동시 선택 A ⟦1.3.1⟧', album_cover_selected_at: coverSelectedAt }),
  row('tie-z', { source: 'github', title: '현장｜동시 선택 Z ⟦1.4.1⟧', album_cover_selected_at: coverSelectedAt })];
  for (const rows of [choices, choices.slice().reverse()]) {
    const { library } = page({ liveRows: [row('old')], staticRows: rows });
    assert.deepEqual(coverIds((await library.load()).photos), ['tie-z']);
  }
});

test('a future cover choice is adopted on the next page load while existing page stays cached', async () => {
  const first = row('first', { source: 'github', title: '현장｜첫 선택 ⟦1.2.1⟧',
    album_cover_selected_at: coverSelectedAt });
  const firstPage = page({ liveRows: [row('old')], staticRows: [first] });
  assert.deepEqual(coverIds((await firstPage.library.load()).photos), ['first']);
  const future = row('future', { source: 'github', title: '현장｜다음 선택 ⟦1.3.1⟧',
    album_cover_selected_at: '2026-12-06T10:20:30.123457+00:00' });
  const nextPage = page({ liveRows: [row('old')], staticRows: [first, future] });
  assert.deepEqual(coverIds((await nextPage.library.load()).photos), ['future']);
  assert.deepEqual(coverIds((await firstPage.library.load()).photos), ['first']);
});

test('saved edits update captions and deleted photographs stay out of the gallery', async () => {
  const { library, calls } = page({ legacyLive: false, staticRows: [row('one'), row('two')], overrides: [
    { id: 'one', title: '기존 현장｜숨김 ⟦1.1.1⟧', hidden: true, coverAt: '' },
    { id: 'two', title: '수정한 현장｜새 설명 ⟦1.2.0⟧', hidden: false, coverAt: '' }
  ] });
  const result = await library.load();
  assert.deepEqual(Array.from(result.photos, p => p.id), ['two']);
  assert.match(result.photos[0].title, /수정한 현장｜새 설명/);
  assert.equal(calls.managedFetch, 1);
  assert.equal(calls.managedRequests[0].options.cache, 'no-store');
});
test('manager cover selection replaces only covers in the affected album', async () => {
  const { library } = page({ legacyLive: false, staticRows: [row('old'), row('new', {title:'현장｜새 사진 ⟦1.2.0⟧'}),
    row('unrelated', {title:'다른 현장｜기존 사진',raw_title:'다른 현장｜기존 사진'})], overrides:[
    {id:'new',title:'현장｜새 사진 ⟦1.2.0⟧',hidden:false,coverAt:'2026-12-11T01:00:00Z'}
  ] });
  const result = await library.load();
  assert.deepEqual(coverIds(result.photos), ['new']);
  assert.equal(result.photos.find(p=>p.id==='unrelated').raw_title,'다른 현장｜기존 사진');
});
test('management outage rejects rather than reviving deleted photographs',async()=>{
  const {library}=page({legacyLive:false,staticRows:[row()],managementError:true});
  await assert.rejects(library.load(),/Photo management settings unavailable/);
});
