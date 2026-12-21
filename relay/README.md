# AI エージェントが更新するパン屋のサンプルサイト 中継（Cloudflare Workers）

これは架空のパン屋の**サンプルサイト**の一部です。microCMS の鍵を持ち、公開してよい項目だけを返します。

## 役割

- microCMS の鍵（取得のみ）は、Workers のシークレットにだけ置く。ブラウザには出さない。
- 画面の種類（朝・昼・夕方・開店前・閉店後・休業中）、在庫、焼き上がり時刻、バッジ、次の営業日を、日本時間で計算して返す。
- 白リストの項目だけを取得する。操作履歴の detail・話した内容・変更前後の値は、取得しない。

## API

- `GET /api/state` … 画面の状態を返す
  - `?at=13:10` … 時刻を固定する（記事用のデモ）
  - `?date=2026-12-14` … 日付を固定する（同上）
- `GET /api/health` … 動作確認

## 試す

```
npm install
npm test
```

## 公開する手順

1. Cloudflare にログインする: `npx wrangler login`
2. 鍵を入れる: `npx wrangler secret put MICROCMS_API_KEY`（relay-readonly の鍵を貼る）
3. 公開する: `npx wrangler deploy`

鍵は、コード・リポジトリ・記事・画像に出さないこと。
