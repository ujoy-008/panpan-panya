// 中継の計算ロジック（外部に依存しない純関数）。
// 日本時間（JST）の「今」で、画面の種類・在庫・焼き上がり・バッジ・次の営業日を決める。

const JST_OFFSET_MS = 9 * 60 * 60 * 1000;
export const WEEKDAYS = ['日曜日', '月曜日', '火曜日', '水曜日', '木曜日', '金曜日', '土曜日'];

const FRESH_MINUTES = 60; // 焼きたてバッジ: 焼き上がりから60分
const LOW_STOCK_MAX = 3; // 残りわずか: 1〜3個

const pad = (n) => String(n).padStart(2, '0');

// セレクト項目は配列で返ってくる。先頭の値を取り出す。
const first = (v) => (Array.isArray(v) ? v[0] : v);

export function jstParts(instant) {
  const d = new Date(instant.getTime() + JST_OFFSET_MS);
  return {
    date: `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`,
    minutes: d.getUTCHours() * 60 + d.getUTCMinutes(),
    weekday: d.getUTCDay(),
  };
}

export function weekdayOf(dateStr) {
  return new Date(`${dateStr}T00:00:00Z`).getUTCDay();
}

export function addDays(dateStr, n) {
  const d = new Date(`${dateStr}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}

export function toMinutes(hhmm) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(hhmm ?? '').trim());
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h > 24 || min > 59) return null;
  return h * 60 + min;
}

export function formatHHMM(hhmm) {
  const m = toMinutes(hhmm);
  return m === null ? null : `${pad(Math.floor(m / 60))}:${pad(m % 60)}`;
}

// 日付・日時の値を、日本時間の「YYYY-MM-DD」にする。
export function toJstDate(value) {
  if (!value) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return null;
  return jstParts(d).date;
}

// 「今」を決める。?at=HH:MM と ?date=YYYY-MM-DD で固定できる（記事用のデモ）。
export function resolveNow(realNow, query = {}) {
  const real = jstParts(realNow);
  let date = real.date;
  let minutes = real.minutes;
  let overridden = false;

  if (query.date && /^\d{4}-\d{2}-\d{2}$/.test(query.date) && !Number.isNaN(Date.parse(`${query.date}T00:00:00Z`))) {
    date = query.date;
    overridden = true;
  }
  if (query.at) {
    const m = toMinutes(query.at);
    if (m !== null && m < 24 * 60) {
      minutes = m;
      overridden = true;
    }
  }
  const instant = overridden
    ? new Date(Date.parse(`${date}T00:00:00Z`) + minutes * 60000 - JST_OFFSET_MS)
    : realNow;
  return { date, minutes, weekday: weekdayOf(date), instant, overridden };
}

function mediaUrl(img) {
  return img && typeof img === 'object' ? img.url ?? null : null;
}

function closuresOn(date, closures) {
  return (closures ?? []).filter((c) => {
    const s = toJstDate(c.startDate);
    const e = toJstDate(c.endDate) ?? s;
    return s && date >= s && date <= e;
  });
}

function isClosedDay(date, settings, closures) {
  const weekdayName = WEEKDAYS[weekdayOf(date)];
  const regular = (settings.closedDays ?? []).includes(weekdayName);
  const full = closuresOn(date, closures).find((c) => first(c.type) === '全休');
  return { closed: regular || Boolean(full), regular, full: full ?? null };
}

// その日の営業時間。「時間変更」の休業日設定があれば差し替える。
function hoursOn(date, settings, closures) {
  const change = closuresOn(date, closures).find((c) => first(c.type) === '時間変更');
  return {
    open: formatHHMM(change?.openTime) ?? formatHHMM(settings.openTime),
    close: formatHHMM(change?.closeTime) ?? formatHHMM(settings.closeTime),
    change: change ?? null,
  };
}

function nextOpenDay(fromDate, settings, closures) {
  for (let i = 1; i <= 60; i += 1) {
    const date = addDays(fromDate, i);
    if (!isClosedDay(date, settings, closures).closed) {
      return {
        date,
        weekday: WEEKDAYS[weekdayOf(date)],
        open: hoursOn(date, settings, closures).open,
      };
    }
  }
  return null;
}

export function computeBread(b, now) {
  const stockIsToday = b.stockUpdatedDate === now.date && typeof b.currentStock === 'number';
  const stock = stockIsToday ? b.currentStock : (b.initialStock ?? null);
  const soldOut = stock === 0;

  const bakeIsToday = b.bakeUpdatedDate === now.date && formatHHMM(b.todayBakeTime);
  const bakeTime = bakeIsToday ? formatHHMM(b.todayBakeTime) : formatHHMM(b.usualBakeTime);
  const bakeMin = toMinutes(bakeTime);

  // 期間限定の終了日を過ぎたら、期間限定タグを外す。
  let tags = b.tags ?? [];
  if (b.limitedUntil && new Date(b.limitedUntil).getTime() < now.instant.getTime()) {
    tags = tags.filter((t) => t !== '期間限定');
  }

  const badges = [];
  if (!soldOut && bakeMin !== null && now.minutes >= bakeMin && now.minutes < bakeMin + FRESH_MINUTES) {
    badges.push('焼きたて');
  }
  if (stock !== null && stock >= 1 && stock <= LOW_STOCK_MAX) {
    badges.push('残りわずか');
  }

  return {
    id: b.id,
    name: b.name,
    description: b.description,
    price: b.price,
    imageUrl: mediaUrl(b.image),
    stock,
    soldOut,
    bakeTime,
    tags,
    badges,
    allergens: b.allergens ?? [],
    priority: b.priority ?? null,
    soldCount: typeof b.soldCount === 'number' ? b.soldCount : 0,
  };
}

function sortBreads(list) {
  return [...list].sort((a, b) => {
    const pa = a.priority ?? Number.MAX_SAFE_INTEGER;
    const pb = b.priority ?? Number.MAX_SAFE_INTEGER;
    return pa - pb;
  });
}

// 売れた数の多い順に上位3つ。売れた数が0のパンは載せない。同数なら台帳の並び順。
export function computeRanking(breads, limit = 3) {
  return breads
    .map((b, i) => ({ b, i }))
    .filter(({ b }) => b.soldCount > 0)
    .sort((x, y) => y.b.soldCount - x.b.soldCount || x.i - y.i)
    .slice(0, limit)
    .map(({ b }, n) => ({ rank: n + 1, id: b.id, name: b.name, price: b.price, imageUrl: b.imageUrl, soldCount: b.soldCount }));
}

const HISTORY_PHRASE = {
  在庫更新: (n) => `${n}を在庫更新`,
  売り切れ: (n) => `${n}を売り切れに更新`,
  焼き上がり時刻の更新: (n) => `${n}の焼き上がり時刻を更新`,
  新規登録: (n) => `${n}を新規登録`,
  価格変更: (n) => `${n}の価格を変更`,
  おすすめの変更: (n) => `${n}のおすすめを変更`,
  一括変更: (n) => `${n}を一括変更`,
};

// 声の履歴は、操作の種類・パン名だけから組み立てる。話した内容と変更前後の値は使わない。
export function summarizeHistory(logs) {
  return (logs ?? []).map((l) => {
    const t = first(l.operationType);
    const name = l.breadName ?? '';
    const phrase = HISTORY_PHRASE[t] ? HISTORY_PHRASE[t](name) : `${name}を更新`;
    const when = l.operatedAt ? jstParts(new Date(l.operatedAt)) : null;
    const hhmm = when ? `${pad(Math.floor(when.minutes / 60))}:${pad(when.minutes % 60)}` : '';
    const [, mo, da] = when ? when.date.split('-') : [];
    const stamp = when ? `${Number(mo)}月${Number(da)}日 ${hhmm}` : '';
    return { time: stamp, text: `${stamp} ${phrase}`.trim() };
  });
}

function activeNotices(notices, now) {
  const t = now.instant.getTime();
  return (notices ?? [])
    .filter((n) => {
      const start = n.publishDate ? new Date(n.publishDate).getTime() : 0;
      const end = n.endDate ? new Date(n.endDate).getTime() : Infinity;
      return start <= t && t < end;
    })
    .sort((a, b) => {
      if (Boolean(b.important) !== Boolean(a.important)) return b.important ? 1 : -1;
      const pa = a.priority ?? Number.MAX_SAFE_INTEGER;
      const pb = b.priority ?? Number.MAX_SAFE_INTEGER;
      if (pa !== pb) return pa - pb;
      return new Date(b.publishDate ?? 0) - new Date(a.publishDate ?? 0);
    })
    .map((n) => ({
      id: n.id,
      title: n.title,
      body: n.body,
      category: first(n.category) ?? null,
      important: Boolean(n.important),
      imageUrl: mediaUrl(n.image),
      date: n.publishDate ? toJstDate(n.publishDate) : null,
    }));
}

export function computeState(raw, now) {
  const settings = raw.settings ?? {};
  const closures = raw.closures ?? [];

  const day = isClosedDay(now.date, settings, closures);
  const hours = hoursOn(now.date, settings, closures);
  const openMin = toMinutes(hours.open);
  const closeMin = toMinutes(hours.close);
  const noonMin = toMinutes(settings.switchNoonTime);
  const eveningMin = toMinutes(settings.switchEveningTime);

  let screen;
  if (day.closed) screen = 'holiday';
  else if (openMin !== null && now.minutes < openMin) screen = 'beforeOpen';
  else if (closeMin !== null && now.minutes >= closeMin) screen = 'afterClose';
  else if (eveningMin !== null && now.minutes >= eveningMin) screen = 'evening';
  else if (noonMin !== null && now.minutes >= noonMin) screen = 'noon';
  else screen = 'morning';

  const closureMessage = day.full?.message ?? hours.change?.message ?? null;

  const SIGN = {
    morning: { label: '営業中', name: settings.nameMorning, image: settings.imageMorning, text: settings.textMorning ?? null },
    noon: { label: '営業中', name: settings.nameNoon, image: settings.imageNoon, text: settings.textNoon ?? null },
    evening: { label: '営業中', name: settings.nameEvening, image: settings.imageEvening, text: settings.textEvening ?? null },
    beforeOpen: { label: '開店前', name: null, image: settings.imageBeforeOpen, text: settings.textBeforeOpen },
    afterClose: { label: '閉店後', name: null, image: settings.imageClosed, text: settings.textClosed },
    holiday: { label: '休業中', name: null, image: settings.imageHoliday, text: settings.textClosed },
  }[screen];

  // 期間限定の開始日より前のパンは、まだ表示しない。
  // 開始日を決めてある限定パンは、終了日を過ぎたら出さない。
  const t = now.instant.getTime();
  const started = (raw.breads ?? []).filter((b) => !b.limitedFrom || (new Date(b.limitedFrom).getTime() <= t && !(b.limitedUntil && new Date(b.limitedUntil).getTime() < t)));
  const breads = sortBreads(started.map((b) => computeBread(b, now)));

  const state = {
    now: { date: now.date, time: `${pad(Math.floor(now.minutes / 60))}:${pad(now.minutes % 60)}`, weekday: WEEKDAYS[now.weekday], demo: now.overridden },
    screen,
    status: SIGN.label,
    sign: { name: SIGN.name ?? null, imageUrl: mediaUrl(SIGN.image), text: SIGN.text ?? null },
    hours: { open: hours.open, close: hours.close, changed: Boolean(hours.change) },
    closureMessage,
    notices: activeNotices(raw.notices, now),
    breads,
    history: summarizeHistory(raw.logs),
    // 店舗情報ページ用。人が管理画面で入力する設定（AI は書き換えない）
    shop: { open: settings.openTime ?? null, close: settings.closeTime ?? null, closedDays: settings.closedDays ?? [], photoUrl: mediaUrl(settings.imageShop), title: settings.shopTitle ?? null, address: settings.shopAddress ?? null, phone: settings.shopPhone ?? null },
    ranking: computeRanking(breads),
    // 下層ページの背景写真（人が管理画面で登録。未設定は null）
    heroes: { news: mediaUrl(settings.heroNews), breads: mediaUrl(settings.heroBreads), faq: mediaUrl(settings.heroFaq), shop: mediaUrl(settings.heroShop) },
    brand: { name: settings.shopName ?? null, logoUrl: mediaUrl(settings.imageLogo) },
    sample: true, // サイト全体に「サンプルサイトです」を出す
  };

  if (screen === 'afterClose' || screen === 'holiday') {
    const next = nextOpenDay(now.date, settings, closures);
    state.nextOpen = next;
    state.recommendations = breads
      .filter((b) => b.tags.includes('おすすめ'))
      .slice(0, 3)
      .map((b) => ({ id: b.id, name: b.name, price: b.price, imageUrl: b.imageUrl }));
  }

  return state;
}
