// 中継（Cloudflare Workers）。
// microCMS の鍵はこの中だけに置く（Workers のシークレット）。ブラウザには鍵を出さない。
// 返すのは、白リストの項目だけ。logs の detail・utterance・変更前後の値は取得もしない。

import { computeState, resolveNow } from './logic.js';

const CACHE_SECONDS = 5; // microCMS への問い合わせを抑える。画面が変わるまでの遅れは最大5秒ぶん

// 取得する項目（白リスト）。ここに無い項目は microCMS から取らない。
const FIELDS = {
  settings: [
    'nameMorning', 'nameNoon', 'nameEvening',
    'imageMorning', 'imageNoon', 'imageEvening', 'imageBeforeOpen', 'imageClosed', 'imageHoliday', 'imageShop', 'shopName', 'imageLogo', 'textMorning', 'textNoon', 'textEvening', 'shopTitle', 'shopAddress', 'shopPhone', 'heroNews', 'heroBreads', 'heroFaq', 'heroShop',
    'openTime', 'closeTime', 'switchNoonTime', 'switchEveningTime',
    'closedDays', 'textBeforeOpen', 'textClosed',
  ],
  breads: [
    'id', 'name', 'description', 'price', 'image', 'initialStock', 'currentStock', 'stockUpdatedDate',
    'usualBakeTime', 'todayBakeTime', 'bakeUpdatedDate', 'limitedUntil', 'limitedFrom', 'tags', 'priority', 'allergens', 'soldCount',
  ],
  closures: ['id', 'startDate', 'endDate', 'type', 'openTime', 'closeTime', 'message'],
  notices: ['id', 'title', 'body', 'category', 'publishDate', 'endDate', 'important', 'priority', 'image'],
  logs: ['id', 'operatedAt', 'operationType', 'breadName'],
};

let memo = { at: 0, raw: null }; // 同じ実行環境の中だけで共有する5秒キャッシュ

async function microcms(env, endpoint, params = {}) {
  const url = new URL(`https://${env.MICROCMS_SERVICE_ID}.microcms.io/api/v1/${endpoint}`);
  url.searchParams.set('fields', FIELDS[endpoint].join(','));
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  const res = await fetch(url, { headers: { 'X-MICROCMS-API-KEY': env.MICROCMS_API_KEY } });
  if (!res.ok) throw new Error(`microcms ${endpoint} ${res.status}`);
  return res.json();
}

async function fetchRaw(env) {
  const [settings, breads, closures, notices, logs] = await Promise.all([
    microcms(env, 'settings'),
    microcms(env, 'breads', { limit: '100' }),
    microcms(env, 'closures', { limit: '100' }),
    microcms(env, 'notices', { limit: '100' }),
    microcms(env, 'logs', { limit: '10', orders: '-operatedAt' }),
  ]);
  return {
    settings,
    breads: breads.contents,
    closures: closures.contents,
    notices: notices.contents,
    logs: logs.contents,
  };
}

async function getRaw(env) {
  const now = Date.now();
  if (memo.raw && now - memo.at < CACHE_SECONDS * 1000) return memo.raw;
  const raw = await fetchRaw(env);
  memo = { at: now, raw };
  return raw;
}

const CORS = {
  'Access-Control-Allow-Origin': '*', // 公開してよい情報だけを返すため、全オリジンに許可
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
};

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...CORS },
  });
}

export default {
  async fetch(request, env) {
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
    if (request.method !== 'GET') return json({ error: 'method not allowed' }, 405);

    const url = new URL(request.url);
    if (url.pathname === '/api/health') return json({ ok: true });
    if (url.pathname !== '/api/state') return json({ error: 'not found' }, 404);

    try {
      const raw = await getRaw(env);
      // ?at=13:10 や ?date=2026-12-14 で「今」を固定できる（記事用に6画面を撮るためのデモ用）
      const now = resolveNow(new Date(), {
        at: url.searchParams.get('at'),
        date: url.searchParams.get('date'),
      });
      return json(computeState(raw, now));
    } catch (e) {
      // 内部のエラー内容は返さない
      console.error(e.message);
      return json({ error: 'upstream error' }, 502);
    }
  },
};
