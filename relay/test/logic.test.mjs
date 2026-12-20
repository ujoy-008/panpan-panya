import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeRanking, computeState, resolveNow, summarizeHistory, toJstDate } from '../src/logic.js';

const img = (name) => ({ url: `https://images.example/${name}.png` });

const settings = {
  nameMorning: '朝のパン', nameNoon: 'お昼のパン', nameEvening: '夕方のパン',
  imageMorning: img('morning'), imageNoon: img('noon'), imageEvening: img('evening'),
  imageBeforeOpen: img('before'), imageClosed: img('closed'), imageHoliday: img('holiday'),
  openTime: '08:00', closeTime: '18:00', switchNoonTime: '11:00', switchEveningTime: '15:00',
  closedDays: ['月曜日'],
  textBeforeOpen: 'ただいま準備中です。8:00 に開店します。',
  textClosed: '本日の営業は終了しました。',
};

const breads = [
  { id: 'a', name: 'クロワッサン', price: 280, image: img('a'), initialStock: 24, currentStock: 0, stockUpdatedDate: '2026-12-13', usualBakeTime: '07:30', tags: ['おすすめ'], priority: 2, allergens: ['小麦'] },
  { id: 'b', name: '食パン', price: 500, image: img('b'), initialStock: 10, currentStock: 8, stockUpdatedDate: '2026-12-12', usualBakeTime: '07:00', todayBakeTime: '09:00', bakeUpdatedDate: '2026-12-12', tags: [], priority: 1, allergens: ['小麦'] },
  { id: 'c', name: 'カレーパン', price: 260, image: img('c'), initialStock: 3, usualBakeTime: '10:30', tags: [], priority: 3, allergens: [] },
  { id: 'd', name: '栗あんぱん', price: 300, image: img('d'), initialStock: 14, usualBakeTime: '09:30', tags: ['期間限定', '甘い', 'おすすめ'], limitedUntil: '2026-12-12T14:59:59.000Z', priority: 4, allergens: [] },
];

const closures = [
  { startDate: '2026-12-30T15:00:00.000Z', endDate: '2027-01-02T15:00:00.000Z', type: ['全休'], message: '年末年始のお休みです。' },
  { startDate: '2026-12-23T15:00:00.000Z', endDate: '2026-12-23T15:00:00.000Z', type: ['時間変更'], openTime: '08:00', closeTime: '20:00', message: 'クリスマスイブは20時まで営業します。' },
];

const raw = { settings, breads, closures, notices: [], logs: [] };
const at = (date, time) => resolveNow(new Date(), { date, at: time });
const state = (date, time, r = raw) => computeState(r, at(date, time));

test('日付: UTC の日時を日本時間の日付にする', () => {
  assert.equal(toJstDate('2026-12-30T15:00:00.000Z'), '2026-12-31');
  assert.equal(toJstDate('2026-12-13'), '2026-12-13');
});

test('画面: 営業時間と切り替え時刻で6画面が決まる（日曜 2026-12-13）', () => {
  assert.equal(state('2026-12-13', '07:59').screen, 'beforeOpen');
  assert.equal(state('2026-12-13', '08:00').screen, 'morning');
  assert.equal(state('2026-12-13', '10:59').screen, 'morning');
  assert.equal(state('2026-12-13', '11:00').screen, 'noon');
  assert.equal(state('2026-12-13', '15:00').screen, 'evening');
  assert.equal(state('2026-12-13', '18:00').screen, 'afterClose');
  assert.equal(state('2026-12-14', '12:00').screen, 'holiday'); // 月曜は定休日
});

test('画面: 全休の休業日（年末年始）は休業中、メッセージを返す', () => {
  const s = state('2026-12-31', '12:00');
  assert.equal(s.screen, 'holiday');
  assert.equal(s.closureMessage, '年末年始のお休みです。');
  // 1/3（日）まで全休。1/4（月）は定休日なので、次の営業日は 1/5（火）
  assert.equal(s.nextOpen.date, '2027-01-05');
});

test('画面: 時間変更の休業日は、閉店時間が差し替わる', () => {
  assert.equal(state('2026-12-24', '19:00').screen, 'evening');
  assert.equal(state('2026-12-24', '20:00').screen, 'afterClose');
  assert.equal(state('2026-12-24', '19:00').hours.close, '20:00');
  assert.equal(state('2026-12-25', '19:00').screen, 'afterClose'); // 翌日は通常の18時
});

test('閉店後: 次の営業日と明日のおすすめを返す。日曜の閉店後は月曜定休なので火曜', () => {
  const s = state('2026-12-13', '19:00');
  assert.equal(s.nextOpen.date, '2026-12-15');
  assert.equal(s.nextOpen.weekday, '火曜日');
  assert.deepEqual(s.recommendations.map((r) => r.name), ['クロワッサン', '栗あんぱん']); // 売り切れでも、明日の在庫は戻るので候補に含める
});

test('在庫: 更新日が今日なら現在の在庫、そうでなければ初期個数。0 は売り切れ', () => {
  const s = state('2026-12-13', '12:00');
  const by = Object.fromEntries(s.breads.map((b) => [b.name, b]));
  assert.equal(by['クロワッサン'].stock, 0);
  assert.equal(by['クロワッサン'].soldOut, true);
  assert.equal(by['食パン'].stock, 10); // 更新日が昨日なので初期個数に戻る
  assert.equal(by['食パン'].soldOut, false);
  // 翌日になったら、売り切れも初期個数に戻る
  const next = state('2026-12-14', '12:00');
  assert.equal(next.breads.find((b) => b.name === 'クロワッサン').soldOut, false);
});

test('焼き上がり: 更新日が今日なら本日の時刻、そうでなければ通常の時刻', () => {
  const by = (s) => Object.fromEntries(s.breads.map((b) => [b.name, b]));
  assert.equal(by(state('2026-12-12', '12:00'))['食パン'].bakeTime, '09:00');
  assert.equal(by(state('2026-12-13', '12:00'))['食パン'].bakeTime, '07:00');
});

test('バッジ: 焼きたて（60分以内）と残りわずか（1〜3個）', () => {
  const by = (s) => Object.fromEntries(s.breads.map((b) => [b.name, b]));
  assert.deepEqual([...by(state('2026-12-13', '10:45'))['カレーパン'].badges].sort(), ['残りわずか', '焼きたて'].sort());
  assert.deepEqual(by(state('2026-12-13', '11:31'))['カレーパン'].badges, ['残りわずか']); // 60分を過ぎた
  assert.deepEqual(by(state('2026-12-13', '12:00'))['クロワッサン'].badges, []); // 売り切れにバッジは付かない
});

test('期間限定: 終了日を過ぎたら期間限定タグを外す', () => {
  const by = (s) => Object.fromEntries(s.breads.map((b) => [b.name, b]));
  assert.deepEqual(by(state('2026-12-13', '12:00'))['栗あんぱん'].tags, ['甘い', 'おすすめ']);
  assert.deepEqual(by(state('2026-12-12', '12:00'))['栗あんぱん'].tags, ['期間限定', '甘い', 'おすすめ']);
});

test('並び順: 表示の優先度が小さいほど先頭', () => {
  assert.deepEqual(state('2026-12-13', '12:00').breads.map((b) => b.name), ['食パン', 'クロワッサン', 'カレーパン', '栗あんぱん']);
});

test('お知らせ: 掲載期間内のものだけ。重要なものが先頭', () => {
  const notices = [
    { id: '1', title: '普通', publishDate: '2026-12-01T00:00:00.000Z', important: false, priority: 1, category: ['その他'] },
    { id: '2', title: '重要', publishDate: '2026-12-01T00:00:00.000Z', important: true, priority: 5, category: ['その他'] },
    { id: '3', title: '期限切れ', publishDate: '2026-11-01T00:00:00.000Z', endDate: '2026-11-30T00:00:00.000Z', important: true },
    { id: '4', title: 'まだ先', publishDate: '2027-01-01T00:00:00.000Z' },
  ];
  const s = state('2026-12-13', '12:00', { ...raw, notices });
  assert.deepEqual(s.notices.map((n) => n.title), ['重要', '普通']);
});

test('声の履歴: 操作の種類とパン名だけから要約し、話した内容や変更前後の値は出さない', () => {
  const logs = [
    { operatedAt: '2026-12-13T01:32:00.000Z', operationType: ['在庫更新'], breadName: 'クロワッサン', utterance: '秘密', detail: '{"x":1}', beforeValue: '1', afterValue: '2' },
    { operatedAt: '2026-12-13T01:31:00.000Z', operationType: ['おすすめの変更'], breadName: '全件（4件）' },
  ];
  const h = summarizeHistory(logs);
  assert.equal(h[0].text, '12月13日 10:32 クロワッサンを在庫更新');
  assert.equal(h[1].text, '12月13日 10:31 全件（4件）のおすすめを変更');
  assert.equal(JSON.stringify(h).includes('秘密'), false);
});

test('出力に、非公開の項目（detail・utterance）が含まれない', () => {
  const logs = [{ operatedAt: '2026-12-13T01:32:00.000Z', operationType: ['在庫更新'], breadName: 'A', utterance: '内緒の発話', detail: '内緒の詳細' }];
  const s = JSON.stringify(state('2026-12-13', '12:00', { ...raw, logs }));
  assert.equal(s.includes('内緒'), false);
});

test('お知らせに日本時間の掲載日、店舗情報に通常の営業時間と定休日を返す', () => {
  const notices = [{ id: '1', title: 'A', publishDate: '2026-12-11T15:30:00.000Z' }];
  const s = state('2026-12-13', '12:00', { ...raw, notices });
  assert.equal(s.notices[0].date, '2026-12-12');
  assert.deepEqual(s.shop, { open: '08:00', close: '18:00', closedDays: ['月曜日'], photoUrl: null, title: null, address: null, phone: null });
  const info = state('2026-12-13', '12:00', { ...raw, settings: { ...raw.settings, shopTitle: 'T', shopAddress: 'A', shopPhone: '00-0000-0000' }, notices });
  assert.deepEqual([info.shop.title, info.shop.address, info.shop.phone], ['T', 'A', '00-0000-0000']);
  const withPhoto = state('2026-12-13', '12:00', { ...raw, settings: { ...raw.settings, imageShop: { url: 'https://images.microcms-assets.io/x.jpg' } }, notices });
  assert.equal(withPhoto.shop.photoUrl, 'https://images.microcms-assets.io/x.jpg');
});

test('店名とロゴ画像を返す（未設定なら null）', () => {
  const none = state('2026-12-13', '12:00', raw);
  assert.deepEqual(none.brand, { name: null, logoUrl: null });
  const set = state('2026-12-13', '12:00', { ...raw, settings: { ...raw.settings, shopName: 'テストベーカリー', imageLogo: { url: 'https://images.microcms-assets.io/logo.png' } } });
  assert.deepEqual(set.brand, { name: 'テストベーカリー', logoUrl: 'https://images.microcms-assets.io/logo.png' });
});

test('営業中の補足文は時間帯ごとの設定から返す（未設定なら null）', () => {
  const none = state('2026-12-13', '09:00', raw);
  assert.equal(none.sign.text, null);
  const set = { ...raw, settings: { ...raw.settings, textMorning: '朝の一言', textNoon: '昼の一言', textEvening: '夕方の一言' } };
  assert.equal(state('2026-12-13', '09:00', set).sign.text, '朝の一言');
  assert.equal(state('2026-12-13', '12:00', set).sign.text, '昼の一言');
  assert.equal(state('2026-12-13', '16:00', set).sign.text, '夕方の一言');
});

test('computeRanking: 売れた数の多い順に上位3つ、0個は載せない', () => {
  const mk = (id, soldCount) => ({ id, name: id, price: 1, imageUrl: null, soldCount });
  const r = computeRanking([mk('a', 5), mk('b', 9), mk('c', 0), mk('d', 9), mk('e', 1)]);
  assert.deepEqual(r.map((x) => [x.rank, x.id]), [[1, 'b'], [2, 'd'], [3, 'a']]);
  assert.deepEqual(computeRanking([mk('a', 0)]), []);
});

test('computeState: 期間限定の開始日より前のパンは出さない', () => {
  const xmas = { id: 'x', name: 'シュトーレン', price: 780, image: img('x'), initialStock: 12, usualBakeTime: '08:00', tags: ['期間限定'], limitedFrom: '2026-12-23T15:00:00.000Z', limitedUntil: '2026-12-25T15:00:00.000Z', priority: 1, allergens: [] };
  const r = { ...raw, breads: [...breads, xmas] };
  const before = computeState(r, resolveNow(new Date(), { date: '2026-12-23', at: '12:00' }));
  assert.ok(!before.breads.some((b) => b.id === 'x'));
  const during = computeState(r, resolveNow(new Date(), { date: '2026-12-24', at: '12:00' }));
  assert.ok(during.breads.some((b) => b.id === 'x'));
  const after = computeState(r, resolveNow(new Date(), { date: '2026-12-26', at: '12:00' }));
  assert.ok(!after.breads.some((b) => b.id === 'x'));
});
