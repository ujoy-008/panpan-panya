import { test } from 'node:test';
import assert from 'node:assert/strict';

const calls = [];
globalThis.fetch = async (url, init) => {
  const u = new URL(url);
  calls.push({ path: u.pathname, fields: u.searchParams.get('fields'), key: init?.headers?.['X-MICROCMS-API-KEY'] });
  const ep = u.pathname.split('/').pop();
  const body = {
    settings: { openTime: '08:00', closeTime: '18:00', switchNoonTime: '11:00', switchEveningTime: '15:00', closedDays: ['月曜日'], nameMorning: '朝のパン', imageMorning: { url: 'https://x/m.png' } },
    breads: { contents: [{ id: 'a', name: 'テスト', price: 100, initialStock: 5, usualBakeTime: '07:00', tags: [], allergens: ['対象なし'] }] },
    closures: { contents: [] },
    notices: { contents: [] },
    logs: { contents: [{ operatedAt: '2026-12-13T01:32:00.000Z', operationType: ['在庫更新'], breadName: 'テスト' }] },
  }[ep];
  return new Response(JSON.stringify(body), { status: 200 });
};

const { default: worker } = await import('../src/index.js');
const env = { MICROCMS_SERVICE_ID: 'panpanpan', MICROCMS_API_KEY: 'dummy-key-for-test' };

test('GET /api/state: 状態を返し、白リストの項目だけを microCMS に要求する', async () => {
  const res = await worker.fetch(new Request('https://relay.example/api/state?date=2026-12-13&at=12:00'), env);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('Access-Control-Allow-Origin'), '*');
  const s = await res.json();
  assert.equal(s.screen, 'noon');
  assert.equal(s.breads[0].name, 'テスト');
  assert.equal(s.history[0].text, '12月13日 10:32 テストを在庫更新');
  const logsCall = calls.find((c) => c.path.endsWith('/logs'));
  assert.equal(logsCall.fields.includes('detail'), false);
  assert.equal(logsCall.fields.includes('utterance'), false);
  assert.equal(logsCall.key, 'dummy-key-for-test');
  assert.equal(JSON.stringify(s).includes('dummy-key'), false); // 鍵は返さない
});

test('5秒以内の2回目は microCMS に問い合わせない', async () => {
  const before = calls.length;
  await worker.fetch(new Request('https://relay.example/api/state'), env);
  assert.equal(calls.length, before);
});

test('不明なパス・POST は拒否する', async () => {
  assert.equal((await worker.fetch(new Request('https://relay.example/x'), env)).status, 404);
  assert.equal((await worker.fetch(new Request('https://relay.example/api/state', { method: 'POST' }), env)).status, 405);
});
