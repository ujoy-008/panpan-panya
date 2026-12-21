# AI エージェントが更新するパン屋のサンプルサイト

架空のパン屋のサイトを、AI（Claude）が更新するデモです。
店員が「クロワッサン、売り切れ」と Claude に伝えると、AI が microCMS の台帳を書き換え、約20秒後にサイトの表示が変わります。

**実在の店舗ではありません。** 店名・住所・電話番号・SNS などはすべて架空です。

## 何ができるか

- 在庫（売り切れ表示）、焼き上がり時刻、おすすめ、価格、人気ランキングを、AI への指示で更新できる。
- 時刻と曜日で、ホームの看板が切り替わる（朝・昼・夕方・開店前・閉店後・休業中）。
- 「声の履歴」に、AI が行った更新が日時つきで並ぶ。
- ページは、ホーム・お知らせ・商品紹介・店舗情報・よくあるご質問の5つ。

## 仕組み

```
店員が Claude に伝える
        ↓
Claude（Agent Skills + microCMS 公式 MCP サーバー）
        ↓ 台帳を書き換える
microCMS（5つの API：settings / breads / closures / notices / logs）
        ↓ 取得のみ
中継（Cloudflare Workers）
        ↓ 15秒ごとに取得
サイト（Cloudflare Pages）
```

- サイトは microCMS に直接つながず、中継を通します。microCMS の鍵を、ブラウザに出さないためです。
- 中継は、公開してよい項目だけを microCMS から取得して返します。操作履歴の詳細、話した内容、変更前後の値は取得しません。
- 日本時間での画面の切り替え、在庫、焼き上がり時刻、次の営業日の計算は、中継が行います。

## AI に許している操作

- パン（breads）の作成・更新
- 操作履歴（logs）の作成（追加のみ）
- 削除は許可していません。

AI の手順書（Agent Skills の Skill）は、このリポジトリには含まれていません。

## フォルダ

- `relay/` … 中継（Cloudflare Workers）。詳しくは `relay/README.md`
- `site/` … サイト本体（ビルドなしの静的サイト）。詳しくは `site/README.md`

## 試す

中継のテスト：

```
cd relay
npm install
npm test
```

サイトをローカルで見る：

```
cd site
python3 -m http.server 8000
```

ブラウザで `http://localhost:8000` を開きます。表示データは、`site/app.js` の `RELAY` に書いた中継の URL から取得します。

## 鍵について

microCMS の API キーは、このリポジトリに含まれません。
中継が使う取得専用の鍵は、Cloudflare Workers のシークレットにだけ置いています。

## 補足

microCMS の無料（Hobby）プランの範囲で動かしています。
