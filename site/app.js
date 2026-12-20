// やさしいパン屋（サンプルサイト）
// 表示データは、中継（Cloudflare Workers）から15秒ごとに取得する。
// 中継は microCMS の鍵を持ち、公開してよい項目だけを返す。ブラウザは鍵を持たない。

const RELAY = 'https://panya-relay.ujoy-pdc-ds-08.workers.dev';
const POLL_MS = 15000;      // 取得の間隔
const ROTATE_MS = 5000;     // ホームのお知らせを切り替える間隔
const UPDATED_MS = 90000;   // 「いま更新」の印を残す時間
const REPO_URL = 'https://github.com/ujoy-008/panpan-panya';

const $ = (sel, root = document) => root.querySelector(sel);
const view = $('#view');

const app = {
  data: null,
  prevBreads: null,       // 前回の取得結果（変化を見つけるため）
  prevHistory: null,
  updated: new Map(),     // パンID → 更新を見つけた時刻
  newHistory: new Set(),
  route: 'home',
  filter: 'すべて',
  rotIndex: 0,
  rotTimer: null,
  rotPaused: false,
  pollTimer: null,
  lastOk: null,
  error: false,
};

/* ---------- 小さな道具 ---------- */
function esc(v) {
  return String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
// microCMS の画像 API で、表示サイズに合わせて縮小・WebP 化する（転送量を抑える）
function img(url, w) {
  if (!url) return '';
  if (!url.includes('microcms-assets.io')) return url;
  return `${url}${url.includes('?') ? '&' : '?'}w=${w}&fm=webp&q=78`;
}
const yen = (n) => `¥${Number(n ?? 0).toLocaleString('ja-JP')}`;
const dot = (d) => (d ? d.replaceAll('-', '.') : '');
const hm = (t) => (t ? t.replace(/^0/, '') : '');
const chev = '<svg class="chev" viewBox="0 0 9 15" aria-hidden="true"><path d="M1.5 1.5 7.5 7.5l-6 6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const wave = '<svg class="wave" viewBox="0 0 281 22" aria-hidden="true"><path d="M2 12c22-8 38 8 62 4s38-12 62-6 40 10 64 4 44-10 89-2" fill="none" stroke="#fff" stroke-width="2.2" stroke-linecap="round"/></svg>';
const micIcon = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="8.5" y="3" width="7" height="12" rx="3.5" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>';
const sparkle = '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M12 2l2.2 6.3L20 10l-5.8 1.7L12 18l-2.2-6.3L4 10l5.8-1.7z"/></svg>';

function demoParams() {
  const q = new URLSearchParams(location.search);
  const p = new URLSearchParams();
  if (q.get('at')) p.set('at', q.get('at'));
  if (q.get('date')) p.set('date', q.get('date'));
  return p.toString();
}

/* ---------- データの取得 ---------- */
const CACHE_KEY = 'panya-last-state';
async function poll() {
  clearTimeout(app.pollTimer);
  if (document.hidden) { setLive('paused'); return; } // 見えていないタブでは取得しない（無料枠の節約）
  try {
    const qs = demoParams();
    const res = await fetch(`${RELAY}/api/state${qs ? `?${qs}` : ''}`, { cache: 'no-store' });
    if (!res.ok) throw new Error(String(res.status));
    const data = await res.json();
    detectChanges(data);
    if (!qs) { try { localStorage.setItem(CACHE_KEY, JSON.stringify(data)); } catch (_) { /* 保存できなくても動く */ } }
    app.data = data;
    app.lastOk = new Date();
    app.error = false;
    setLive('ok');
    renderChrome();
    updateView();
  } catch (e) {
    app.error = true;
    setLive('error');
    if (!app.data) {
      // 取得に失敗したあいだは、前回取れたデータで表示を続ける（無ければ空白）
      let cached = null;
      try { cached = JSON.parse(localStorage.getItem(CACHE_KEY) || 'null'); } catch (_) { cached = null; }
      if (cached) { app.data = cached; renderChrome(); updateView(); }
      else view.innerHTML = errorView();
    }
  }
  app.pollTimer = setTimeout(poll, POLL_MS);
}

document.addEventListener('visibilitychange', () => {
  if (!document.hidden) poll();
  else setLive('paused');
});

// 前回との差を調べて、声で更新されたパンを光らせる
function detectChanges(data) {
  const now = Date.now();
  const prev = app.prevBreads;
  const toasts = [];
  if (prev) {
    for (const b of data.breads) {
      const p = prev.get(b.id);
      const msgs = [];
      if (!p) msgs.push('新しく登録されました');
      else {
        if (p.soldOut !== b.soldOut && b.soldOut) msgs.push('売り切れになりました');
        else if (p.stock !== b.stock) msgs.push(`残り ${p.stock}個 → ${b.stock}個`);
        if (p.bakeTime !== b.bakeTime) msgs.push(`焼き上がり ${hm(p.bakeTime)} → ${hm(b.bakeTime)}`);
        if (p.price !== b.price) msgs.push(`${yen(p.price)} → ${yen(b.price)}`);
        const pr = p.tags.includes('おすすめ'); const nr = b.tags.includes('おすすめ');
        if (pr !== nr) msgs.push(nr ? 'おすすめに追加' : 'おすすめから外れました');
      }
      if (msgs.length) { app.updated.set(b.id, now); toasts.push({ name: b.name, text: msgs.join('、') }); }
    }
  }
  for (const [id, t] of app.updated) if (now - t > UPDATED_MS) app.updated.delete(id);
  app.prevBreads = new Map(data.breads.map((b) => [b.id, { stock: b.stock, soldOut: b.soldOut, bakeTime: b.bakeTime, price: b.price, tags: [...b.tags] }]));

  const texts = data.history.map((h) => h.text);
  app.newHistory = new Set(app.prevHistory ? texts.filter((t) => !app.prevHistory.has(t)) : []);
  app.prevHistory = new Set(texts);

  if (toasts.length > 3) toast('話しかけて更新されました', `${toasts.length}品の内容が変わりました`);
  else toasts.forEach((t) => toast(`${t.name}`, t.text));
}

/* ---------- 共通部分（ヘッダー・更新状況） ---------- */
function setLive(state) {
  const el = $('#live');
  el.dataset.state = state;
  const t = app.lastOk ? app.lastOk.toLocaleTimeString('ja-JP', { hour12: false }) : '';
  const demo = app.data?.now?.demo ? '<span class="demo-flag">デモ時刻</span>' : '';
  $('#liveText').innerHTML = {
    ok: `microCMS から取得 ${t}・15秒ごとに更新${demo}`,
    error: `接続できませんでした。再試行します${t ? `（最終取得 ${t}）` : ''}`,
    paused: '画面が見えていないので、取得を止めています',
  }[state];
}

// 下層ページの背景写真は microCMS の設定から。未設定なら何も出さない
function applySubhero() {
  const el = $('.subhero[data-hero]');
  if (!el) return;
  const u = app.data?.heroes?.[el.dataset.hero];
  el.style.backgroundImage = u ? `url("${img(u, 1600)}")` : 'none';
}
function renderChrome() {
  const d = app.data;
  if (!d) return;
  const label = $('#statusLabel');
  label.textContent = d.status;
  label.dataset.screen = d.screen;
  applyBrand(d.brand);
  applyBand(d.shop);
  applySubhero();
  tickClock();
}
// 店名とロゴは microCMS の設定から。未設定のあいだは、組み込みの表示のまま
// 下の帯の背景は、microCMS の店舗写真。未設定のあいだは組み込みの写真
function applyBand(shop) {
  // 一文目は、店舗情報の見出しと同じ microCMS の項目（二文目は固定）
  $('#bandTitle').textContent = shop?.title ?? '';
  if (!shop?.photoUrl) return;
  const u = `${shop.photoUrl}?w=1400&fm=webp&q=75`;
  ['#bandImg', '#bandImgBlur'].forEach((sel) => { const i = $(sel); if (i && i.getAttribute('src') !== u) i.src = u; });
}
function brandName() { return app.data?.brand?.name || ''; }
function setTitle() {
  const t = PAGES[app.route] ? `${PAGES[app.route].title}｜` : '';
  document.title = brandName() ? `${t}${brandName()}（サンプルサイト）` : (t ? t.slice(0, -1) : 'サンプルサイト');
}
function applyBrand(b) {
  if (!b) return;
  const bn = b.name ?? '';
  document.querySelectorAll('[data-brand]').forEach((e) => { if (e.textContent !== bn) e.textContent = bn; });
  setTitle();
  document.querySelectorAll('.brand').forEach((a) => {
    const n = a.querySelector('.brand-name');
    if (n && n.textContent !== bn) n.textContent = bn;
    a.setAttribute('aria-label', bn ? `${bn} ホーム` : 'ホーム');
    a.classList.toggle('has-logo', Boolean(b.logoUrl)); // ロゴに店名の文字が入っている前提で、文字は画面から隠す
    if (b.logoUrl) {
      const u = `${b.logoUrl}?h=160&fm=webp&q=85`;
      let img = a.querySelector('img.brand-logo');
      if (!img) {
        img = document.createElement('img');
        img.className = 'brand-logo';
        img.alt = '';
        img.height = 72;
        a.prepend(img);
      }
      if (img.getAttribute('src') !== u) img.src = u;
    }
  });
}
function tickClock() {
  const d = app.data;
  const t = d?.now?.demo ? d.now.time : new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Tokyo', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date());
  $('#clockText').textContent = t;
  const [h, m] = t.split(':').map(Number);
  if (Number.isFinite(h)) {
    $('#clkH').setAttribute('transform', `rotate(${h * 30 + m * 0.5} 13 13.5)`);
    $('#clkM').setAttribute('transform', `rotate(${m * 6} 13 13.5)`);
  }
  $('#clock').setAttribute('aria-label', `日本時間 ${t}`);
}
setInterval(tickClock, 1000);

/* ---------- ヘッダーのメニュー：飾りとアニメーション ---------- */
const GD_HTML = `<span class="gd" aria-hidden="true"><i class="gd-bar"></i>
  <svg class="gd-house" viewBox="0 0 28 27"><path d="M1.5 14.7 13.6 4.1 26.5 14.7M4.6 12.4v13.3h18.6V12.3M10.9 25.7v-8.5h5.6v8.5M20 9.3V4.8h3.1v7.1"/></svg>
  <svg class="gd-bread" viewBox="0 0 24 30"><path d="M8.7 20.6c-3 .5-5.9-1.2-5.8-4a4 4 0 0 1 .9-6.4C3.2 7.7 5 5.2 7.7 5c.7-2.1 3.7-3.3 6-1.7 2.9-.5 5.2 1.3 5.5 3.9a4.1 4.1 0 0 1 2.1 5.6c2.3 3.8-.7 8-4.7 7.4"/><path d="M10.8 26.2c.7-4.2.9-7.9.3-12.5m.4 5.1c-1.5-.6-2.6-1.7-3.3-3.1m3.8 1.8c1.3-.7 2.4-1.7 3.2-3.1"/></svg>
  <svg class="gd-sun" viewBox="0 0 23 23"><path d="M15.5 11.3c0 2.4-1.9 4.3-4.2 4.3-2.4 0-4.4-1.9-4.4-4.2s1.9-4.4 4.3-4.5c2.3 0 4.3 1.9 4.3 4.4Z"/><path d="m11.3 2.1-.1 2.3m6.6.6-1.6 1.6m4.7 4.2-2.4.3m-.6 6.3-1.7-1.3m-4.5 4.6-.1-2.3m-6.6-.3 1.6-1.7m-4.5-4.8 2.4-.1M5 5.1l1.5 1.6"/></svg>
</span><span class="gr" aria-hidden="true"></span>`;
document.querySelectorAll('.gnav a').forEach((a) => {
  a.insertAdjacentHTML('afterbegin', GD_HTML);
  // 押したところから波紋が広がる
  a.addEventListener('pointerdown', (e) => {
    const b = a.getBoundingClientRect();
    a.style.setProperty('--rx', `${e.clientX - b.left}px`);
    a.style.setProperty('--ry', `${e.clientY - b.top}px`);
    a.classList.remove('is-rip');
    void a.offsetWidth; // アニメーションをやり直す
    a.classList.add('is-rip');
  });
  a.addEventListener('animationend', (e) => { if (e.animationName === 'gnav-rip') a.classList.remove('is-rip'); });
});

/* ---------- ルーティング ---------- */
const ROUTES = { '': 'home', news: 'news', breads: 'breads', shop: 'shop', faq: 'faq', dummy: 'dummy' };
function parseRoute() {
  const [, seg = '', sub = ''] = location.hash.split('/');
  return { name: ROUTES[seg] ?? 'home', sub };
}
function go() {
  const r = parseRoute();
  app.route = r.name;
  document.body.dataset.route = r.name;
  app.sub = r.sub;
  document.querySelectorAll('.gnav a').forEach((a) => a.toggleAttribute('aria-current', a.dataset.route === r.name));
  document.querySelectorAll('.gnav a[aria-current]').forEach((a) => { a.setAttribute('aria-current', 'page'); a.classList.add('just-current'); setTimeout(() => a.classList.remove('just-current'), 900); });
  closeMenu();
  stopRotate();
  stopPicks();
  view.innerHTML = PAGES[r.name].shell();
  applyBrand(app.data?.brand);
  applySubhero();
  setTitle();
  window.scrollTo({ top: 0, behavior: 'instant' });
  updateView(true);
  view.focus({ preventScroll: true });
}
window.addEventListener('hashchange', go);

function updateView(force = false) {
  if (!app.data) return;
  PAGES[app.route].update?.(app.data, force);
}

/* ---------- 部品 ---------- */
function badgesOf(b) {
  const list = [...(b.badges ?? []), ...b.tags];
  return list.map((k) => `<span class="badge" data-k="${esc(k)}">${esc(k)}</span>`).join('');
}
function stockText(b) {
  if (b.soldOut) return '<b class="zero">売り切れ</b>';
  return `<b class="${b.stock <= 3 ? 'low' : ''}">残り ${b.stock}個</b>`;
}
function card(b, opts = {}) {
  const upd = app.updated.has(b.id);
  return `<button class="card${b.soldOut ? ' is-soldout' : ''}${upd ? ' is-updated' : ''}" type="button" data-bread="${esc(b.id)}" aria-label="${esc(b.name)}の詳細">
    ${upd ? `<span class="updated-flag">${micIcon}いま更新</span>` : ''}
    <div class="card-img">
      <img src="${img(b.imageUrl, 520)}" alt="" width="248" height="167" loading="lazy">
      ${b.soldOut ? '<div class="soldout"><span>SOLD OUT</span></div>' : ''}
    </div>
    <div class="card-body">
      <div class="badges">${badgesOf(b)}</div>
      ${opts.line
        ? `<div class="card-name-row"><p class="card-name">${esc(b.name)}</p><p class="card-price">${yen(b.price)}</p></div>`
        : `<p class="card-name">${esc(b.name)}</p><p class="card-price">${yen(b.price)}</p>`}
      <p class="card-desc">${esc(b.description)}</p>
      <div class="card-foot"><span>焼き上がり予定 ${hm(b.bakeTime)}</span>${stockText(b)}</div>
    </div>
  </button>`;
}
function skeletonCards(n) {
  return Array.from({ length: n }, () => '<div class="skeleton" style="height:330px"></div>').join('');
}

/* ---------- ホーム ---------- */
const BLANK = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7'; // 画像が未設定のときは、何も表示しない
const HERO_FALLBACK = BLANK;
function nowCard(d) {
  const open = ['morning', 'noon', 'evening'].includes(d.screen);
  const meta = [];
  if (open) meta.push(`本日の営業 <b>${hm(d.hours.open)}〜${hm(d.hours.close)}</b>${d.hours.changed ? '（本日は時間を変更しています）' : ''}`);
  if (d.nextOpen) meta.push(`次の営業日 <b>${Number(d.nextOpen.date.slice(5, 7))}月${Number(d.nextOpen.date.slice(8))}日（${d.nextOpen.weekday.slice(0, 1)}）${hm(d.nextOpen.open)}〜</b>`);
  const kicker = { morning: 'GOOD MORNING', noon: 'LUNCH TIME', evening: 'GOOD EVENING', beforeOpen: 'BEFORE OPEN', afterClose: 'CLOSED', holiday: 'HOLIDAY' }[d.screen];
  return `<p class="now-kicker">${kicker}</p>
    <p class="now-title">${esc(open ? (d.sign.name ?? '') : d.status)}</p>
    <p class="now-text">${esc(d.closureMessage ?? d.sign.text ?? '')}</p>
    ${meta.length ? `<p class="now-meta">${meta.join('<br>')}</p>` : ''}`;
}
function setHero(url) {
  const hero = $('.hero');
  if (!hero) return;
  const target = url ? img(url, 1600) : HERO_FALLBACK;
  const cur = hero.querySelector('.hero-bg:not(.is-next)');
  if (cur?.dataset.src === target) return;
  const pre = new Image();
  pre.onload = () => {
    const next = document.createElement('div');
    next.className = 'hero-bg is-next';
    next.dataset.src = target;
    next.style.backgroundImage = `url("${target}")`;
    hero.prepend(next);
    requestAnimationFrame(() => requestAnimationFrame(() => {
      next.classList.remove('is-next');
      if (cur) { cur.classList.add('is-next'); setTimeout(() => cur.remove(), 1300); }
    }));
  };
  pre.src = target;
}

function homeShell() {
  return `
  <section class="hero" aria-label="メインビジュアル">
    <div class="hero-bg" data-src="${HERO_FALLBACK}" style="background-image:url('${HERO_FALLBACK}')"></div>
    <div class="hero-copy">
      <h1 class="hero-title">毎日に、<br>やさしいおいしさを。</h1>
      <p class="hero-sub">焼きたてのパンで、<br>しあわせなひとときを。</p>
      ${wave}
    </div>
    <div class="now-card" id="nowCard" aria-live="polite"></div>
  </section>
  <div id="strip"></div>
  <section class="home-news" aria-labelledby="homeNewsTitle">
    <div class="news-visual" id="newsVisual"><img src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7" alt=""></div>
    <div>
      <div class="news-head">
        <h2 id="homeNewsTitle"><svg viewBox="0 0 40 40" aria-hidden="true"><path d="M7 16v8h5l12 7V9L12 16H7z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/><path d="M12 24l2 8h4l-2-7M29 14a8 8 0 0 1 0 12M32 10a13 13 0 0 1 0 20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>お知らせ</h2>
        <a class="more" href="#/news">一覧を見る${chev}</a>
      </div>
      <ul class="news-list" id="homeNews"><li class="skeleton" style="height:180px;margin-top:12px"></li></ul>
    </div>
  </section>
  <section class="sec" aria-labelledby="picksTitle" style="padding-top:20px">
    <h2 class="sec-title" id="picksTitle">おすすめのパン</h2>
    <div class="picks" id="picks">${Array.from({ length: 4 }, () => '<div class="skeleton" style="aspect-ratio:263/232"></div>').join('')}</div>
  </section>
  <section class="sec" id="rankSec" aria-labelledby="rankTitle" style="padding-top:8px" hidden>
    <h2 class="sec-title" id="rankTitle">人気ランキング</h2>
    <p class="sec-lead">売れた数の多い順です。スタッフが話しかけて売れた数を伝えると、順位が変わります。</p>
    <ol class="rank" id="rank"></ol>
  </section>
  <section class="sec" aria-labelledby="todayTitle" style="padding-top:8px">
    <h2 class="sec-title" id="todayTitle">本日のパン</h2>
    <p class="sec-lead" id="todayLead">在庫と焼き上がり時刻は、お店のスタッフが話しかけると自動で変わります。</p>
    <div class="grid" id="today">${skeletonCards(8)}</div>
  </section>
  <section class="voice" aria-labelledby="voiceTitle">
    <div class="voice-head">
      <h2 id="voiceTitle">${micIcon}声の履歴</h2>
      <p>スタッフが AI に話しかけて、パンの台帳（microCMS）を更新した記録です。話した言葉そのものは表示しません。</p>
    </div>
    <ul class="voice-list" id="voice"></ul>
  </section>`;
}

let lastHomeNews = '';
function homeUpdate(d, force) {
  $('#nowCard').innerHTML = nowCard(d);
  setHero(d.sign.imageUrl);

  const open = ['morning', 'noon', 'evening'].includes(d.screen);
  $('#strip').innerHTML = open && d.closureMessage
    ? `<p class="notice-strip">${sparkle}${esc(d.closureMessage)}</p>` : '';

  // お知らせ（内容が変わったときだけ作り直す。切り替えの位置は保つ）
  const notices = d.notices.slice(0, 4);
  const sig = JSON.stringify(notices);
  if (force || sig !== lastHomeNews) {
    lastHomeNews = sig;
    $('#homeNews').innerHTML = notices.length
      ? notices.map((n, i) => `<li class="news-item" data-i="${i}">
          <button type="button" data-notice="${esc(n.id)}">
            <span class="news-date">${dot(n.date)}</span>
            <span class="news-title">${n.important ? '<span class="tag-important">重要</span>' : ''}${esc(n.title)}</span>
            ${chev}
          </button><span class="bar"></span></li>`).join('')
      : '';
    app.rotIndex = Math.min(app.rotIndex, Math.max(notices.length - 1, 0));
    startRotate(notices);
  }

  // おすすめ（閉店後・休業日は「明日のおすすめ」）
  const closed = d.screen === 'afterClose' || d.screen === 'holiday';
  $('#picksTitle').textContent = closed ? '次の営業日のおすすめ' : 'おすすめのパン';
  const picks = d.breads.filter((b) => b.tags.includes('おすすめ'));
  const pickSig = picks.map((b) => `${b.id}|${b.name}|${b.price}|${b.imageUrl}`).join(',');
  if ($('#picks').dataset.sig !== pickSig) {
    $('#picks').dataset.sig = pickSig;
    $('#picks').innerHTML = picks.map((b) => `
    <button class="pick" type="button" data-bread="${esc(b.id)}">
      <div class="pick-img"><img src="${img(b.imageUrl, 560)}" alt="" loading="lazy"></div>
      <p class="pick-name">${esc(b.name)}</p><p class="pick-price">${yen(b.price)}</p>
    </button>`).join('');
    startPicks();
  }

  // 人気ランキング（売れた数が入っているときだけ表示）
  const rk = d.ranking ?? [];
  $('#rankSec').hidden = !rk.length;
  const CROWN = '<svg viewBox="0 0 64 52" aria-hidden="true"><path d="M5 44 L9 12 L23 27 L32 7 L41 27 L55 12 L59 44 Z" fill="currentColor"/><rect x="5" y="44" width="54" height="6" rx="2" fill="currentColor"/><circle cx="9" cy="10" r="4" fill="currentColor"/><circle cx="32" cy="5" r="4" fill="currentColor"/><circle cx="55" cy="10" r="4" fill="currentColor"/></svg>';
  $('#rank').innerHTML = rk.map((r) => `
    <li><button class="rank-item rank-${r.rank}" type="button" data-bread="${esc(r.id)}">
      <span class="rank-crown" role="img" aria-label="${r.rank}位">${CROWN}<b>${r.rank}</b></span>
      <span class="rank-img"><img src="${img(r.imageUrl, 480)}" alt="" loading="lazy"></span>
      <span class="rank-name">${esc(r.name)}</span>
      <span class="rank-price">${yen(r.price)}</span>
      <span class="rank-sold">${r.soldCount}<small>個 売れました</small></span>
    </button></li>`).join('');

  // 本日のパン
  $('#todayTitle').textContent = closed ? 'パンのラインナップ' : '本日のパン';
  $('#todayLead').textContent = closed
    ? '在庫は次の営業日の朝に、初期の個数へ自動で戻ります。'
    : '在庫と焼き上がり時刻は、お店のスタッフが話しかけると自動で変わります。';
  $('#today').innerHTML = d.breads.map((b) => card(b)).join('');

  // 声の履歴
  $('#voice').innerHTML = d.history.length
    ? d.history.map((h) => `<li class="${app.newHistory.has(h.text) ? 'is-new' : ''}"><span class="voice-time">${esc(h.time)}</span><span>${esc(h.text.replace(/^\d{1,2}:\d{2}\s*/, ''))}</span></li>`).join('')
    : '';
}

// ホームのお知らせ：5秒ごとに上から順に切り替え、左の写真も替える
function startRotate(notices) {
  stopRotate();
  const list = $('#homeNews');
  const visual = $('#newsVisual');
  if (!list || !notices.length) return;
  const show = (i) => {
    app.rotIndex = i;
    list.querySelectorAll('.news-item').forEach((li, k) => {
      li.classList.toggle('is-active', k === i);
      const bar = li.querySelector('.bar');
      if (bar) { bar.style.animation = 'none'; void bar.offsetWidth; bar.style.animation = ''; }
    });
    const n = notices[i];
    const src = n.imageUrl ? img(n.imageUrl, 700) : 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
    visual.style.setProperty('--bg', n.imageUrl ? `url("${src}")` : 'none');
    const old = visual.querySelector('img:last-of-type');
    if (old?.getAttribute('src') !== src) {
      const im = new Image();
      im.alt = '';
      im.className = 'is-out';
      im.src = src;
      im.onload = () => {
        visual.append(im);
        requestAnimationFrame(() => { im.classList.remove('is-out'); im.classList.add('is-in'); });
        setTimeout(() => visual.querySelectorAll('img').forEach((x) => x !== im && x.remove()), 800);
      };
    }
    let cap = visual.querySelector('.news-visual-cap');
    if (!cap) { cap = document.createElement('span'); cap.className = 'news-visual-cap'; visual.append(cap); }
    cap.textContent = n.category ?? 'お知らせ';
  };
  list.style.setProperty('--rotate', `${ROTATE_MS}ms`);
  show(app.rotIndex % notices.length);
  app.rotTimer = setInterval(() => {
    if (app.rotPaused || notices.length < 2) return;
    show((app.rotIndex + 1) % notices.length);
  }, ROTATE_MS);
  const pause = (v) => { app.rotPaused = v; list.querySelectorAll('.news-item').forEach((li) => li.classList.toggle('is-paused', v)); };
  list.onmouseenter = () => pause(true);
  list.onmouseleave = () => pause(false);
  // キーボードで操作しているときだけ止める（クリック後にフォーカスが残っても止めない）
  list.onfocusin = (e) => { if (e.target.matches(':focus-visible')) pause(true); };
  list.onfocusout = () => pause(false);
}
// おすすめを横に自動で流す。マウスを乗せている間・キー操作中は止める
function stopPicks() { clearInterval(app.pickTimer); app.pickTimer = null; }
function startPicks() {
  stopPicks();
  const box = $('#picks');
  if (!box || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  let paused = false;
  box.onmouseenter = () => { paused = true; };
  box.onmouseleave = () => { paused = false; };
  box.onfocusin = () => { paused = true; };
  box.onfocusout = () => { paused = false; };
  app.pickTimer = setInterval(() => {
    if (paused || document.hidden || box.scrollWidth <= box.clientWidth + 4) return;
    const card = box.querySelector('.pick');
    const step = card ? card.getBoundingClientRect().width + 25 : 270;
    if (box.scrollLeft + box.clientWidth >= box.scrollWidth - 4) box.scrollTo({ left: 0, behavior: 'smooth' });
    else box.scrollBy({ left: step, behavior: 'smooth' });
  }, 3200);
}
function stopRotate() { clearInterval(app.rotTimer); app.rotTimer = null; app.rotPaused = false; }

/* ---------- 下層ページの見出し ---------- */
function subhero(key, en, title, crumb, cls = '') {
  return `<section class="subhero ${cls}" data-hero="${key}">
    <div class="subhero-inner"><p class="subhero-en">${en}</p><h1>${title}</h1>${wave}</div>
  </section>
  <div class="wrap"><nav class="crumbs" aria-label="パンくずリスト"><a href="#/">ホーム</a><span aria-hidden="true">›</span><b>${crumb}</b></nav></div>`;
}

/* ---------- お知らせ ---------- */
let lastNews = '';
const newsPage = {
  title: 'お知らせ',
  shell: () => { lastNews = ''; return `${subhero('news', 'NEWS', 'お知らせ', 'お知らせ')}
    <div class="wrap"><ul class="news-rows" id="newsRows"><li class="skeleton" style="height:300px"></li></ul></div>`; },
  update(d, force) {
    const sig = JSON.stringify(d.notices);
    if (!force && sig === lastNews) return;
    lastNews = sig;
    $('#newsRows').innerHTML = d.notices.length ? d.notices.map((n) => `<li>
      <button type="button" data-notice="${esc(n.id)}">
        <img class="nr-img" src="${n.imageUrl ? img(n.imageUrl, 300) : 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7'}" alt="" loading="lazy">
        <span><span class="nr-date">${dot(n.date)}</span>${n.category ? `<span class="nr-cat">${esc(n.category)}</span>` : ''}
          <p class="nr-title">${n.important ? '<span class="tag-important">重要</span>' : ''}${esc(n.title)}</p></span>
        ${chev}
      </button></li>`).join('') : '';
  },
};

/* ---------- 商品紹介 ---------- */
const FILTERS = ['すべて', 'おすすめ', '新商品', '期間限定', '数量限定', '甘い'];
const breadsPage = {
  title: '商品紹介',
  shell: () => `${subhero('breads', 'OUR BREADS', '商品紹介', '商品紹介')}
    <div class="wrap" style="padding-bottom:56px">
      <div class="lineup-head"><div><h2>パンのラインナップ</h2><p>気になるパンを、写真とひとこと紹介からお選びください。</p></div><span class="count" id="count"></span></div>
      <div class="chips" id="chips" role="group" aria-label="絞り込み"></div>
      <div class="grid grid--line" id="lineup">${skeletonCards(8)}</div>
    </div>`,
  update(d) {
    const count = (f) => (f === 'すべて' ? d.breads.length : d.breads.filter((b) => b.tags.includes(f)).length);
    $('#chips').innerHTML = FILTERS.filter((f) => f === 'すべて' || count(f) > 0)
      .map((f) => `<button class="chip" type="button" data-filter="${f}" aria-pressed="${app.filter === f}">${f}（${count(f)}）</button>`).join('');
    const list = app.filter === 'すべて' ? d.breads : d.breads.filter((b) => b.tags.includes(app.filter));
    $('#count').textContent = `全${d.breads.length}品`;
    $('#lineup').innerHTML = list.length ? list.map((b) => card(b, { line: true })).join('') : '';
  },
};

/* ---------- よくあるご質問（固定の文章） ---------- */
const FAQ = [
  ['営業時間は何時ですか？', '<p>通常は 8:00〜18:00 です。定休日は月曜日です。</p><p>年末年始や行事の日は、営業時間が変わることがあります。いまの営業状況は、画面上部の表示でご確認いただけます。</p>'],
  ['予約はできますか？', '<p>食パンやホールのパンは、前日の17時までにお店でご予約をうけたまわります。</p><p>※このお店は架空のため、実際のご予約はできません。</p>'],
  ['駐車場はありますか？', '<p>お店の前に2台分の駐車スペースがあります。満車の際は、近くのコインパーキングをご利用ください。</p>'],
  ['アレルギー対応はしていますか？', '<p>各商品の詳細に、含まれるアレルゲン（特定原材料など）を表示しています。</p><p>同じ工房で小麦・卵・乳などを扱っているため、微量が混ざる可能性があります。<strong>ご注文前に店頭でご確認ください。</strong></p>'],
  ['支払い方法を教えてください', '<p>現金、クレジットカード、交通系 IC カード、QR コード決済をご利用いただけます。</p>'],
  ['焼き上がりの時間はどこで分かりますか？', '<p>ホームと<a href="#/breads">商品紹介</a>に、商品ごとの焼き上がり予定を表示しています。当日の変更も、すぐに反映されます。</p>'],
  ['売り切れはサイトで分かりますか？', '<p>はい。スタッフがお店で「クロワッサン、売り切れ」と話しかけると、AI が在庫の台帳を更新し、20秒ほどでサイトの表示が変わります。</p><p>在庫は毎朝、初期の個数に自動で戻ります。</p>'],
  ['イートインはできますか？', '<p>窓ぎわに4席の小さなイートインスペースがあります。コーヒーと一緒にどうぞ。</p>'],
];
const faqPage = {
  title: 'よくあるご質問',
  shell: () => `${subhero('faq', 'FREQUENTLY ASKED QUESTIONS', 'よくあるご質問', 'よくあるご質問')}
    <div class="wrap"><div class="faq">${FAQ.map(([q, a]) => `<details><summary><span><span class="q">Q.</span>${q}</span><span class="plus" aria-hidden="true"></span></summary><div class="a">${a}</div></details>`).join('')}</div></div>`,
};

/* ---------- 店舗情報 ---------- */
const MAP_SVG = `<svg viewBox="0 0 1068 268" role="img" aria-label="架空の店舗周辺地図">
  <rect width="1068" height="268" fill="#F4EFE7"/>
  <path d="M0 210 C200 180 330 230 520 190 S860 120 1068 150" fill="none" stroke="#BFD9EA" stroke-width="26" stroke-linecap="round"/>
  <g fill="#E6EEDD"><rect x="40" y="24" width="190" height="96" rx="14"/><rect x="820" y="16" width="200" height="90" rx="14"/></g>
  <g fill="#EBE3D8"><rect x="270" y="30" width="120" height="70" rx="8"/><rect x="420" y="30" width="90" height="70" rx="8"/><rect x="600" y="40" width="160" height="60" rx="8"/><rect x="270" y="130" width="140" height="44" rx="8"/><rect x="640" y="130" width="120" height="44" rx="8"/></g>
  <g stroke="#FFFFFF" stroke-width="14" stroke-linecap="round" fill="none"><path d="M0 115 H1068"/><path d="M545 0 V268"/><path d="M250 0 L330 268"/><path d="M800 0 L760 268"/></g>
  <g stroke="#E6C9A6" stroke-width="5" stroke-dasharray="2 10" stroke-linecap="round" fill="none"><path d="M545 268 V140"/></g>
  <g font-family="Noto Sans JP, sans-serif" font-size="13" fill="#8A7B70"><text x="70" y="78">こむぎ公園</text><text x="850" y="66">やさしい小学校</text><text x="560" y="250">こむぎ通り</text><text x="20" y="108">さくら通り</text><text x="440" y="200">ふわふわ川</text></g>
  <g transform="translate(578 96)"><rect x="-6" y="-4" width="150" height="34" rx="17" fill="#fff" stroke="#E7DACB"/><text x="22" y="18" font-family="Noto Sans JP, sans-serif" font-size="13" font-weight="700" fill="#4A3426"></text><circle cx="10" cy="13" r="6" fill="#C9712F"/></g>
  <g transform="translate(545 115)"><path d="M0 0 C-14 -18 -16 -30 0 -40 C16 -30 14 -18 0 0z" fill="#C9712F"/><circle cx="0" cy="-27" r="6" fill="#fff"/></g>
  <g transform="translate(330 232)"><rect x="-26" y="-14" width="52" height="24" rx="6" fill="#6E8FB4"/><text x="0" y="3" text-anchor="middle" font-family="Noto Sans JP, sans-serif" font-size="11" font-weight="700" fill="#fff">こむぎ駅</text></g>
</svg>`;
const shopPage = {
  title: '店舗情報',
  shell: () => `${subhero('shop', 'STORE INFORMATION', '店舗情報', '店舗情報', 'subhero--shop')}
    <div class="wrap">
      <p class="shop-lead" id="shopTitle"></p>
      <div class="shop-main">
        <div class="shop-photo"><img id="shopPhoto" src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7" alt="" width="525" height="445"></div>
        <ul class="shop-info">
          <li><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 22s7-6.3 7-12a7 7 0 1 0-14 0c0 5.7 7 12 7 12z" fill="none" stroke="currentColor" stroke-width="1.8"/><circle cx="12" cy="10" r="2.6" fill="none" stroke="currentColor" stroke-width="1.8"/></svg>
            <div><h3>住所</h3><p><span id="shopAddress"></span></p></div></li>
          <li><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6.5 3.5h3l1.5 4-2 1.3a11 11 0 0 0 5.2 5.2l1.3-2 4 1.5v3a2 2 0 0 1-2.2 2A15.5 15.5 0 0 1 4.5 5.7a2 2 0 0 1 2-2.2z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/></svg>
            <div><h3>電話番号</h3><p id="shopPhone"></p></div></li>
          <li><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M12 7v5l3 2" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>
            <div><h3>営業時間</h3><p id="shopHours">—</p><span class="today" id="shopToday" hidden></span></div></li>
          <li><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="5" width="17" height="15" rx="2.5" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M3.5 10h17M8 3v4M16 3v4M8 14h2M14 14h2M8 17h2" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>
            <div><h3>定休日</h3><p id="shopClosed">—</p><small>営業時間と定休日は、microCMS の設定から表示しています。</small></div></li>
        </ul>
      </div>
      <div class="map">${MAP_SVG}<span class="map-note">※架空の地図です</span></div>
      <p class="center"><a class="outline-btn" href="#/dummy/access">詳しいアクセスを見る${chev}</a></p>
    </div>`,
  update(d) {
    const ph = $('#shopPhoto');
    if (ph && d.shop?.photoUrl) {
      const u = `${d.shop.photoUrl}?w=1050&fm=webp&q=78`;
      if (ph.getAttribute('src') !== u) ph.src = u;
    }
    $('#shopTitle').textContent = d.shop?.title ?? '';
    $('#shopAddress').textContent = d.shop?.address ?? '';
    $('#shopPhone').textContent = d.shop?.phone ?? '';
    $('#shopHours').textContent = d.shop?.open ? `${hm(d.shop.open)} – ${hm(d.shop.close)}` : '—';
    $('#shopClosed').textContent = d.shop?.closedDays?.length ? d.shop.closedDays.join('・') : 'なし';
    const t = $('#shopToday');
    const open = ['morning', 'noon', 'evening'].includes(d.screen);
    t.hidden = false;
    t.dataset.open = String(open);
    t.textContent = open ? `ただいま営業中（本日 ${hm(d.hours.open)}〜${hm(d.hours.close)}）` : `ただいま${d.status}`;
  },
};

/* ---------- 架空のお店であることを伝えるページ ---------- */
const DUMMY = {
  instagram: ['Instagram はありません', '<span data-brand></span>の Instagram は存在しません。'],
  facebook: ['Facebook はありません', '<span data-brand></span>の Facebook ページは存在しません。'],
  access: ['この地図の場所には、お店はありません', '住所も地図も、記事のために作った架空のものです。'],
  about: ['このサイトのしくみ', '表示しているパン・お知らせ・営業時間は、microCMS に登録した内容です。'],
};
const BREAD_ART = `<svg viewBox="0 0 300 240" aria-hidden="true">
  <ellipse cx="150" cy="210" rx="120" ry="14" fill="#EADCCB"/>
  <path d="M40 160c-10-50 30-100 110-106 80-6 125 40 112 96-6 26-28 40-60 44-50 6-110 6-140-2-12-4-20-14-22-32z" fill="#F0C68E" stroke="#8B5A3C" stroke-width="4"/>
  <path d="M95 78c14 22 16 58 4 92M150 66c14 26 16 68 2 104M205 76c14 24 14 60 0 92" fill="none" stroke="#C98A4E" stroke-width="6" stroke-linecap="round"/>
  <circle cx="118" cy="140" r="5" fill="#4A3426"/><circle cx="182" cy="140" r="5" fill="#4A3426"/>
  <path d="M138 160c8 8 16 8 24 0" fill="none" stroke="#4A3426" stroke-width="4" stroke-linecap="round"/>
  <circle cx="100" cy="156" r="9" fill="#F3A7A0" opacity=".6"/><circle cx="200" cy="156" r="9" fill="#F3A7A0" opacity=".6"/>
  <g transform="translate(232 30)"><circle r="26" fill="#FFF6EC" stroke="#8B5A3C" stroke-width="3"/><text y="11" text-anchor="middle" font-family="Shippori Mincho, serif" font-size="32" font-weight="700" fill="#8B5A3C">?</text></g>
</svg>`;
const dummyPage = {
  title: '架空のお店です',
  shell: () => {
    const [title, line] = DUMMY[app.sub] ?? ['このページはありません', 'このリンク先は用意していません。'];
    return `<section class="dummy">${BREAD_ART}
      <div>
        <p class="kicker">THIS IS A SAMPLE SITE</p>
        <h1>${title}</h1>
        <p>${line}</p>
        <p><span data-brand></span>は、<strong>microCMS Advent Calendar 2026</strong> の記事のために作った<strong>架空のお店</strong>です。住所・電話番号・SNS はすべて架空のものです。</p>
        <p>このサイトでは、お店のスタッフが AI に話しかけるだけで、パンの在庫や焼き上がり時刻が変わるしくみを試しています。</p>
        <div class="flow" aria-label="しくみ"><span>スタッフが話す</span><i>→</i><span>Claude（Skill + MCP）</span><i>→</i><span>microCMS</span><i>→</i><span>中継（Workers）</span><i>→</i><span>このサイト</span></div>
        <div class="btn-row"><a class="solid-btn" href="#/">ホームに戻る</a><a class="ghost-btn" href="${REPO_URL}" target="_blank" rel="noopener">コードを見る（GitHub）</a></div>
      </div></section>`;
  },
};

const PAGES = {
  home: { title: 'ホーム', shell: homeShell, update: homeUpdate },
  news: newsPage,
  breads: breadsPage,
  faq: faqPage,
  shop: shopPage,
  dummy: dummyPage,
};

/* ---------- ダイアログ ---------- */
const modal = $('#modal');
function openModal(html) {
  $('#modalBody').innerHTML = html;
  modal.showModal();
  modal.scrollTop = 0;
}
modal.addEventListener('click', (e) => {
  if (e.target === modal || e.target.closest('[data-close]')) modal.close();
});
function breadModal(id) {
  const b = app.data?.breads.find((x) => x.id === id);
  if (!b) return;
  const allergens = (b.allergens ?? []).filter((a) => a !== '対象なし');
  openModal(`<article class="m-bread">
    <div class="m-img"><img src="${img(b.imageUrl, 900)}" alt="${esc(b.name)}">${b.soldOut ? '<div class="soldout"><span>SOLD OUT</span></div>' : ''}</div>
    <div class="m-content">
      <div class="badges">${badgesOf(b)}</div>
      <h2 id="modalTitle">${esc(b.name)}</h2>
      <p class="m-price">${yen(b.price)} <small>（税込）</small></p>
      <p class="m-desc">${esc(b.description)}</p>
      <table class="m-table">
        <tr><th>焼き上がり予定</th><td>${hm(b.bakeTime)}</td></tr>
        <tr><th>本日の在庫</th><td>${b.soldOut ? '売り切れ' : `残り ${b.stock}個`}</td></tr>
        <tr><th>含むアレルゲン</th><td>${allergens.length ? `<div class="allergens">${allergens.map((a) => `<span>${esc(a)}</span>`).join('')}</div>` : '特定原材料などは含みません'}</td></tr>
      </table>
      <p class="caution">アレルゲンの表示は目安です。ご注文前に店頭でご確認ください。</p>
    </div></article>`);
}
function noticeModal(id) {
  const n = app.data?.notices.find((x) => x.id === id);
  if (!n) return;
  openModal(`<article class="m-news">
    ${n.imageUrl ? `<img src="${img(n.imageUrl, 1000)}" alt="">` : ''}
    <div class="m-content">
      <p class="meta">${dot(n.date)}${n.category ? `・${esc(n.category)}` : ''}${n.important ? '・<span class="tag-important">重要</span>' : ''}</p>
      <h2 id="modalTitle">${esc(n.title)}</h2>
      <div class="body">${esc(n.body)}</div>
    </div></article>`);
}
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-bread]');
  if (b) { breadModal(b.dataset.bread); return; }
  const n = e.target.closest('[data-notice]');
  if (n) { noticeModal(n.dataset.notice); return; }
  const f = e.target.closest('[data-filter]');
  if (f) { app.filter = f.dataset.filter; updateView(); }
});

/* ---------- 通知 ---------- */
function toast(title, text) {
  const box = $('#toasts');
  const el = document.createElement('div');
  el.className = 'toast';
  el.innerHTML = `${micIcon}<div><b>いま更新されました</b>${esc(title)}：${esc(text)}</div>`;
  box.append(el);
  setTimeout(() => { el.classList.add('is-out'); setTimeout(() => el.remove(), 450); }, 6500);
}

/* ---------- スマホのメニュー ---------- */
const menuBtn = $('.menu-btn');
function closeMenu() { $('#gnav').classList.remove('is-open'); menuBtn.setAttribute('aria-expanded', 'false'); }
menuBtn.addEventListener('click', () => {
  const open = $('#gnav').classList.toggle('is-open');
  menuBtn.setAttribute('aria-expanded', String(open));
});

function errorView() {
  return '';
  // eslint-disable-next-line no-unreachable
  return `<section class="dummy">${BREAD_ART}<div><h1>ただいま準備中です</h1><p>お店の情報を読み込めませんでした。少し時間をおいて、もう一度お試しください。</p><div class="btn-row"><button class="solid-btn" type="button" onclick="location.reload()">再読み込み</button></div></div></section>`;
}

go();
poll();
