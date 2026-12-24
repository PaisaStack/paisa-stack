// The thank-you page calls this with the buyer's Razorpay payment ID (pay_...).
// If that payment was confirmed (by the signed webhook, or directly with Razorpay's API
// when keys are set), it returns the buyer's private reader link.
import { orderStore, orderFromPayment, makeToken, readerUrl, orderLabel, LANGS, readyLangs, BOOK } from "../lib/ebook.mjs";

const json = (status, body) => new Response(JSON.stringify(body), {
  status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
});

async function fetchFromRazorpay(paymentId) {
  const id = process.env.RAZORPAY_KEY_ID, secret = process.env.RAZORPAY_KEY_SECRET;
  if (!id || !secret) return null;
  const res = await fetch(`https://api.razorpay.com/v1/payments/${encodeURIComponent(paymentId)}`, {
    headers: { Authorization: "Basic " + Buffer.from(`${id}:${secret}`).toString("base64") },
  });
  if (!res.ok) return null;
  const p = await res.json();
  if (p.status !== "captured") return null;
  const minPaise = Number(process.env.EBOOK_PRICE_PAISE || 0);
  if (minPaise && Number(p.amount) < minPaise) return null;
  return orderFromPayment(p);
}

export default async (req) => {
  if (req.method !== "POST") return json(405, { error: "POST only" });
  let body = {};
  try { body = await req.json(); } catch {}
  const paymentId = String(body.paymentId || "").trim();
  const email = String(body.email || "").trim().toLowerCase();
  if (!/^pay_[A-Za-z0-9]{8,30}$/.test(paymentId)) return json(400, { error: "bad_payment_id" });

  const store = await orderStore();
  let order = await store.get(paymentId, { type: "json" });
  if (!order) {
    order = await fetchFromRazorpay(paymentId);
    if (order) await store.setJSON(paymentId, { ...order, event: "claim-api-check", savedAt: Date.now() });
  }
  if (!order) return json(404, { error: "not_found_yet" }); // webhook may still be on its way
  if (order.revoked) return json(410, { error: "refunded" });
  // If the buyer typed an email, it must match the one they paid with.
  if (email && order.email && email !== order.email) return json(404, { error: "not_found_yet" });

  const lang = LANGS[body.lang] ? body.lang : (order.lang || "");
  const token = makeToken(order);
  return json(200, {
    ok: true,
    book: BOOK.title,
    name: order.name,
    order: orderLabel(order.paymentId),
    lang,
    readyLangs: readyLangs(),
    link: readerUrl(token, lang),
  });
};

export const config = { path: "/api/ebook-claim" };
