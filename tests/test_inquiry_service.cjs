const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');

const source = fs.readFileSync(path.join(__dirname, '..', 'inquiry-service.js'), 'utf8');
const endpoint = 'https://shinmyeong-contact-receiver-20261206.fmzfrjqpkv.chatgpt.site/api/inquiries';
const uuid = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const savedId = uuid(100);
const response = (body = { saved: true, id: savedId }, ok = true) => ({ ok, json: async () => body });
const payload = (changes = {}) => ({ name: '신명건설 기능 확인', phone: '010-0000-0000', category: 'general',
  message: '고객 문의 제출 동작을 확인하기 위한 테스트입니다.', privacyConsent: true, website: '', ...changes });

function fixture(replies = []) {
  const requests = [];
  const signals = [];
  let generated = 0, databaseTouches = 0;
  const window = {};
  for (const key of ['PhotoService', 'supabase', 'PHOTO_CONFIG']) {
    Object.defineProperty(window, key, { get() { databaseTouches++; throw Error('Unexpected Supabase access'); } });
  }
  const context = vm.createContext({ window,
    crypto: { randomUUID: () => uuid(++generated) },
    AbortSignal: { timeout(ms) { assert.equal(ms, 25000); const signal = {}; signals.push(signal); return signal; } },
    fetch: async (url, options) => {
      assert.equal(url, endpoint, 'Only the submission gateway may be contacted');
      const request = { url, options, body: JSON.parse(options.body) };
      requests.push(request);
      const next = replies.shift();
      if (next instanceof Error) throw next;
      return typeof next === 'function' ? next(request) : next || response();
    },
  });
  vm.runInContext(source, context, { filename: 'inquiry-service.js' });
  return { service: window.InquiryService, requests, signals,
    get generated() { return generated; }, get databaseTouches() { return databaseTouches; } };
}

test('all published inquiry categories validate without a database connection', () => {
  const f = fixture();
  const categories = ['general', 'color', 'temba-zinc', 'zinc-accessories', 'steel-accessories',
    'gutter-materials', 'metal-siding', 'composite-sheet', 'sandwich-panel', 'interior-exterior',
    'accessories', 'zinc', 'louver-steel', 'composite', 'tent'];
  for (const category of categories) assert.equal(f.service.validate(payload({ category })).category, category);
  const normalized = f.service.validate(payload({ name: '  업체명  ', phone: ' 010-0000-0000 ', message: '  상담 내용입니다.  ' }));
  assert.equal(normalized.name, '업체명');
  assert.equal(normalized.phone, '010-0000-0000');
  assert.equal(normalized.message, '상담 내용입니다.');
  assert.equal(f.requests.length, 0);
  assert.equal(f.databaseTouches, 0);
});

test('consent, honeypot, contact and content bounds fail before any submission', async () => {
  const f = fixture();
  const invalid = [
    { privacyConsent: false }, { privacyConsent: 'true' }, { website: 'spam.example' },
    { name: '' }, { name: 'a'.repeat(81) }, { name: '이름\n추가' },
    { phone: '123' }, { phone: 'not-a-phone' }, { phone: '1'.repeat(16) },
    { category: 'unlisted-category' }, { message: '짧음' }, { message: 'a'.repeat(3001) },
    { message: '잘못된\u0000문의 내용' },
  ];
  for (const changes of invalid) await assert.rejects(f.service.submit(payload(changes)));
  assert.equal(f.requests.length, 0);
  assert.equal(f.generated, 0);
  assert.equal(f.databaseTouches, 0);
});

test('a successful acknowledgement requires HTTP success, saved:true and a valid UUID', async () => {
  const invalid = [
    response({ saved: true, id: savedId }, false), response({ saved: false, id: savedId }),
    response({ saved: 'true', id: savedId }), response({ id: savedId }), response(null),
    response({ saved: true }), response({ saved: true, id: '-'.repeat(36) }),
    response({ saved: true, id: 'a'.repeat(36) }),
    response({ saved: true, id: '00000000-0000-0000-0000-000000000000' }),
    { ok: true, json: async () => { throw SyntaxError('Invalid JSON'); } },
  ];
  const f = fixture([...invalid, response()]);
  for (let index = 0; index < invalid.length; index++) await assert.rejects(f.service.submit(payload()));
  const saved = await f.service.submit(payload());
  assert.equal(saved.id, savedId);
  assert.equal(new Set(f.requests.map(request => request.body.requestId)).size, 1);
  assert.equal(f.databaseTouches, 0);
});

test('network failure retries the same durable request ID and success starts a new ID', async () => {
  const f = fixture([new TypeError('Failed to fetch'), response(), response()]);
  await assert.rejects(f.service.submit(payload()), /Failed to fetch/);
  const first = f.requests[0].body.requestId;
  assert.equal(f.generated, 1);
  assert.equal((await f.service.submit(payload())).id, savedId);
  assert.equal(f.requests[1].body.requestId, first);
  await f.service.submit(payload());
  assert.notEqual(f.requests[2].body.requestId, first);
  assert.equal(f.generated, 2);
  assert.equal(f.databaseTouches, 0);
});

test('changing inquiry content after a failed request creates a distinct submission ID', async () => {
  const f = fixture([response({ error: '접수 연결을 확인 중입니다.' }, false), response()]);
  await assert.rejects(f.service.submit(payload()), /접수 연결을 확인 중입니다/);
  await f.service.submit(payload({ message: '다른 내용으로 수정한 상담 문의입니다.' }));
  assert.notEqual(f.requests[0].body.requestId, f.requests[1].body.requestId);
  assert.equal(f.generated, 2);
});

test('only the gateway receives the consented fields, without cookies, auth keys or Supabase access', async () => {
  const f = fixture();
  await f.service.submit(payload({ unused: 'not transmitted', name: '  업체명  ' }));
  const { options, body } = f.requests[0];
  assert.equal(options.method, 'POST');
  assert.equal(options.mode, 'cors');
  assert.equal(options.credentials, 'omit');
  assert.equal(options.signal, f.signals[0]);
  assert.deepEqual(Object.keys(options.headers), ['Content-Type']);
  assert.equal(options.headers['Content-Type'], 'application/json');
  assert.deepEqual(Object.keys(body).sort(), ['category', 'message', 'name', 'phone', 'privacyConsent', 'requestId', 'website']);
  assert.equal(body.name, '업체명');
  assert.equal(body.privacyConsent, true);
  assert.match(body.requestId, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
  assert.equal(f.databaseTouches, 0);
});
