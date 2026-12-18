/**
 * Cloudflare Pages Function: GET /api/download-pctenken?session_id=...
 * Stripe session を検証し、支払い済みの場合のみ R2 から zip をストリーム配信する
 *
 * 環境変数（Cloudflare Pages ダッシュボードで設定）:
 *   STRIPE_SECRET_KEY            — Stripe シークレットキー
 *   STRIPE_PRICE_ID_PCTENKEN     — 対象商品の price ID（商品一致検証用）
 *   PRODUCT_BUCKET               — R2 バインディング名（既存と共用）
 *   DOWNLOAD_OBJECT_KEY_PCKS     — R2 オブジェクトキー
 */

import Stripe from "stripe";

export async function onRequestGet({ request, env }) {
  const sessionId = new URL(request.url).searchParams.get("session_id");
  if (!sessionId) return new Response("missing session_id", { status: 400 });

  const stripe = new Stripe(env.STRIPE_SECRET_KEY);
  let session;
  try {
    session = await stripe.checkout.sessions.retrieve(sessionId, {
      expand: ["line_items"],
    });
  } catch {
    return new Response("invalid session", { status: 403 });
  }

  if (session.payment_status !== "paid") {
    return new Response("not paid", { status: 403 });
  }

  // 当該商品か検証
  if (env.STRIPE_PRICE_ID_PCTENKEN) {
    const ok = (session.line_items?.data || []).some(
      (li) => li.price?.id === env.STRIPE_PRICE_ID_PCTENKEN
    );
    if (!ok) return new Response("product mismatch", { status: 403 });
  }

  // 30日以上経過したセッションを弾く
  if (session.created && Date.now() / 1000 - session.created > 60 * 60 * 24 * 30) {
    return new Response("expired", { status: 403 });
  }

  // R2 からストリーム配信
  const obj = await env.PRODUCT_BUCKET.get(env.DOWNLOAD_OBJECT_KEY_PCKS);
  if (!obj) return new Response("file not found", { status: 404 });

  return new Response(obj.body, {
    headers: {
      "Content-Type": "application/zip",
      "Content-Disposition":
        "attachment; filename=\"pc-kensin.zip\"; filename*=UTF-8''pc-kensin.zip",
      "Cache-Control": "no-store",
    },
  });
}
