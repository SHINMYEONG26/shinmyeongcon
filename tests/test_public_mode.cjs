const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');
const root = path.join(__dirname, '..');
const script = name => fs.readFileSync(path.join(root, name), 'utf8');
const primary = 'https://shinmyeongcon.co.kr/';
const id = n => `00000000-0000-0000-0000-${String(n).padStart(12, '0')}`;
const product = (n, changes = {}) => ({ id: id(n), category: 'color', title: `제품 ${n}`, description: '제품 설명',
  is_ai: false, url: `assets/public-products/${id(n)}.jpg`, created_at: '2026-12-06T01:00:00Z',
  variants: [{ color: '흰색', thickness: '0.5T', length: '3m', price: 22500 }], price_unit: '원/장', ...changes });

function catalogPage(products, { published = false } = {}) {
  const calls = { fetch: 0, database: 0, requests: [] };
  const client = new Proxy({}, { get() { calls.database++; throw Error('public database access'); } });
  const window = { SITE_PUBLIC_MODE: true, location: { href: primary + 'product.html' }, PhotoService: { client } };
  const context = vm.createContext({ window, URL, AbortSignal, fetch: async (url, options) => {
    calls.fetch++; calls.requests.push({ url, options }); return { ok: true, json: async () => ({ sourceDate: '2026-12-06', products }) };
  } });
  // Published fixtures exercise the retained reader without changing production visibility.
  const source = script('product-service.js');
  assert.match(source, /const catalogPublished=false;/);
  vm.runInContext(published ? source.replace('const catalogPublished=false;', 'const catalogPublished=true;') : source, context);
  return { service: window.ProductService, calls };
}

test('public product snapshot preserves exact membership, saved order, actual prices and detail metadata without a database', async () => {
  const raw = [product(1, { display_order: 2, catalog_fallback: true }), product(2, { display_order: 1,
    variants: [{ color: '', thickness: '', length: '', price: null, __detailImages: [
      { image_path: 'assets/public-products/detail-2.png', alt_text: '등록 상세사진' },
      { image_path: 'https://example.supabase.co/public/private.jpg', alt_text: 'blocked' }
    ] }] })];
  const before = JSON.stringify(raw), { service, calls } = catalogPage(raw, { published: true });
  const [rows, same] = await Promise.all([service.list({ allowFallback: true }), service.list()]);
  assert.equal(rows, same);
  assert.deepEqual(Array.from(rows, p => p.id), [id(2), id(1)]);
  assert.equal(rows.find(p => p.id === id(1)).variants[0].price, 22500);
  assert.equal(rows[0].variants[0].price, null);
  assert.ok(rows.every(p => p.catalog_fallback === false));
  assert.equal((await service.readDetailImages(id(2))).length, 1);
  assert.equal((await service.readDetailImages(id(2)))[0].alt_text, '등록 상세사진');
  assert.equal(service.detailImageUrl('assets/public-products/detail-2.png'), primary + 'assets/public-products/detail-2.png');
  for (const value of ['../outside.jpg', 'assets/../private.jpg', 'javascript:alert(1)', 'https://project.supabase.co/image.jpg']) assert.equal(service.detailImageUrl(value), null);
  assert.equal(calls.fetch, 1);
  assert.equal(calls.database, 0);
  assert.equal(calls.requests[0].options.cache, 'no-store');
  assert.equal(JSON.stringify(raw), before);
  await assert.rejects(service.update(id(1)), /관리자 화면/);
  assert.equal(calls.database, 0);
});

test('a valid empty static catalog does not resurrect any fallback/deleted product', async () => {
  const { service, calls } = catalogPage([], { published: true });
  assert.equal((await service.list({ allowFallback: true })).length, 0);
  assert.equal(calls.fetch, 1);
  assert.equal(calls.database, 0);
});

test('unpublished production catalog never fetches or resurrects saved products', async () => {
  const { service, calls } = catalogPage([product(1)]);
  assert.equal((await service.list({ allowFallback: true })).length, 0);
  assert.equal((await service.readDetailImages(id(1))).length, 0);
  assert.equal(service.catalogProduct(product(1)), null);
  assert.equal(calls.fetch, 0);
  assert.equal(calls.database, 0);
});

test('legacy admin product reads retain the existing database path when public mode is unset', async () => {
  let database = 0;
  const query = { select() { return this; }, order() { return Promise.resolve({ data: [product(1, { image_source: 'sample', storage_path: 'color-1.jpg' })], error: null }); } };
  const window = { PhotoService: { client: { from(table) { assert.equal(table, 'products'); database++; return query; } } } };
  const context = vm.createContext({ window });
  vm.runInContext(script('product-service.js'), context);
  assert.equal((await window.ProductService.list()).length, 1);
  assert.equal(database, 1);
});

test('the public facade exposes no authenticated client or working write operation', async () => {
  let fetches = 0;
  const window = { PublicPhotoLibrary: { load: async () => ({ photos: ['public'] }) } };
  const context = vm.createContext({ window, fetch: () => { fetches++; throw Error('unexpected request'); } });
  vm.runInContext(script('public-mode.js'), context);
  assert.equal(window.SITE_PUBLIC_MODE, true);
  assert.equal(window.PhotoService.client, null);
  assert.equal(window.PhotoService.ready, false);
  assert.equal((await window.PhotoService.list())[0], 'public');
  await assert.rejects(window.PhotoService.requireAdmin(), /GitHub/);
  await assert.rejects(window.PhotoService.deletePhoto('id'), /GitHub/);
  assert.equal(fetches, 0);
});

function node(tagName = 'DIV') {
  return { tagName, dataset: {}, style: {}, childNodes: [], children: [], attributes: {}, textContent: '',
    closest() { return null; }, querySelector() { return null; }, querySelectorAll() { return []; },
    setAttribute(key, value) { this.attributes[key] = value; }, getAttribute(key) { return this.attributes[key] || null; },
    append(...items) { this.children.push(...items); }, prepend(...items) { this.children.unshift(...items); },
    classList: { add() {}, toggle() {} } };
}

function contentPage(snapshot, document, photos = [], pick = () => null) {
  const calls = { requests: [], images: [], created: [], lists: 0 };
  document.createElement = tag => { calls.created.push(tag); return node(tag.toUpperCase()); };
  document.createDocumentFragment = () => node('FRAGMENT');
  const window = { location: { href: primary + 'index.html', pathname: '/index.html' },
    PhotoService: { labels: {}, requireAdmin() { throw Error('public auth attempted'); } },
    PublicPhotoLibrary: { load: async () => { calls.lists++; return { photos }; } }, ProjectCoverService: { pick } };
  const context = vm.createContext({ window, document, URL, AbortSignal,
    Image: class { set src(value) { calls.images.push(value); } async decode() {} },
    fetch: async (url, options) => { calls.requests.push({ url, options }); return { ok: true, json: async () => snapshot }; } });
  vm.runInContext(script('public-content.js'), context);
  return { ready: window.PublicSiteContent.ready, calls };
}

test('read-only public renderer applies saved page/home content and newest selected project covers without auth', async () => {
  const title = node('H3'), description = node('P'), image = node(), eyebrow = node('SPAN'), badge = node('P');
  image.querySelector = selector => selector === 'span' ? eyebrow : null;
  const card = node('ARTICLE'); card.dataset.projectGroup = 'roofing';
  card.querySelector = selector => ({ h3: title, 'p:not(.photo-kind)': description, '.project-image': image, '.photo-kind': badge })[selector] || null;
  const section = node('SECTION'); section.querySelectorAll = () => [card];
  const pageText = node('P'); pageText.childNodes = [{ nodeType: 3, nodeValue: 'old' }];
  const document = { body: { dataset: { contentPage: 'index' } }, getElementById: key => key === 'projects' ? section : null,
    querySelector: selector => selector === '[data-page-key="e0100"]' ? pageText : null,
    querySelectorAll: selector => selector === '#projects article[data-project-group]' ? [card] : [] };
  const snapshot = { page: [{ page: 'index', field_key: 'e0100:text:0', kind: 'text', value: '저장된 소개' }],
    home: [{ content_key: 'portfolio:color', title: '저장된 지붕공사', description: '저장된 설명', eyebrow: 'ROOF', is_ai: false, show_text: false }], samples: [] };
  const selected = { category: 'color', site: '선택한 현장', title: '사진', url: primary + 'gallery-media/color/selected.jpg' };
  const result = contentPage(snapshot, document, [selected], () => selected);
  await result.ready;
  assert.equal(pageText.childNodes[0].nodeValue, '저장된 소개');
  assert.equal(title.textContent, '저장된 지붕공사');
  assert.equal(description.textContent, '선택한 현장');
  assert.equal(eyebrow.textContent, 'ROOF');
  assert.equal(description.style.visibility, 'hidden');
  assert.match(image.style.backgroundImage, /selected\.jpg/);
  assert.equal(badge.textContent, '최근 등록 시공사진');
  assert.equal(result.calls.lists, 1);
  assert.deepEqual(result.calls.requests.map(request => request.url), ['public-site-content.json']);
  assert.ok(!result.calls.created.includes('button') && !result.calls.created.includes('dialog'));
});

test('all fifteen public HTMLs load only read-only mode/readers while admin and inquiry stay separate', () => {
  const pages = ['index.html', 'company.html', 'services.html', 'products.html', 'product.html', 'gallery-color.html',
    'gallery-composite-sheet.html', 'gallery-interior-exterior.html', 'gallery-tent.html', 'gallery-exterior.html',
    'gallery-real.html', 'gallery-gutter-materials.html', 'gallery-metal-siding.html', 'gallery-sandwich-panel.html', 'gallery-temba-zinc.html'];
  for (const page of pages) {
    const html = script(page), scripts = [...html.matchAll(/<script[^>]*src=["']([^"']+)/g)].map(match => match[1].split('?')[0]);
    const localScripts = scripts.filter(src => !src.startsWith('http') && !src.startsWith('//'));
    if (page === 'products.html') {
      // The replacement material catalog uses local content, without database readers.
      assert.ok(scripts.includes('materials-catalog.js'), page);
      assert.match(html, /루버강판/);
      assert.match(html, /리얼징크/);
      assert.ok(!scripts.includes('product-service.js'), page);
    } else {
      assert.equal(localScripts[0], 'public-mode.js', page);
      assert.ok(scripts.includes('public-content.js') && scripts.includes('public-photo-library.js'), page);
    }
    assert.ok(scripts.every(src => !/supabase|photo-config|photo-service|(?:^|-)editor\.js|gallery-manager\.js|header-admin-access/.test(src)), page);
    for (const src of scripts.filter(src => !src.startsWith('http') && !src.startsWith('//'))) assert.ok(fs.existsSync(path.join(root, src)), `${page}: ${src}`);
  }
  assert.match(script('admin-legacy.html'), /supabase-js/);
  assert.ok(!script('admin.html').includes('supabase-js'));
  assert.ok(!script('inquiry.html').includes('supabase-js'));
  assert.ok(!script('admin.html').includes('public-mode.js'));
  assert.ok(!script('inquiry.html').includes('public-mode.js'));
});
