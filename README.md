# しゃべるパン屋（サンプルサイト）

話しかけるだけで、パン屋サイトの在庫・表示が更新される仕組みのデモです。
microCMS の公式 MCP サーバーと Agent Skills で台帳を更新し、サイトの表示が変わります。

**このサイトは架空のパン屋の「サンプルサイト」です。** 実在の店舗ではありません。

## 構成

```
店員が話す → Claude（Skill + microCMS MCP）→ microCMS（台帳）
                                                  ↓ 取得のみ
                                  中継（Cloudflare Workers）→ サイト（Cloudflare Pages）
```

- `relay/` … 中継（Cloudflare Workers）。microCMS の鍵を持ち、公開してよい項目だけを返す。
- `site/` … サイト本体（Cloudflare Pages。ビルドなしの静的サイト）。中継から15秒ごとに状態を取得して表示する。

## 鍵について

microCMS の API キーは、このリポジトリに含まれません。
中継の鍵は Cloudflare Workers のシークレットにだけ置いています。

microCMS の無料（Hobby）プランの範囲で動かしています。
