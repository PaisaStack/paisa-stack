// The buyer's order page asks here, with their UTR + email or WhatsApp number, whether the
// owner has approved the payment yet. Once approved, it returns the private reader link.
import {
  orderStore, cleanUtr, contactMatches, makeToken, readerUrl, orderLabel, readyLangs, LANGS, BOOK,
} from "../lib/ebook.mjs";

const json = (status, body) => new Response(JSON.stringify(body), {
  status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
});

export default async (req) => {
  if (req.method !== "POST") return json(405, { error: "POST only" });
  let b = {};
  try { b = await req.json(); } catch {}
  const utr = cleanUtr(b.utr);
  if (!utr) return json(400, { error: "utr" });

  const store = await orderStore();
  const ref = await store.get(`utr_${utr}`, { type: "json" });
  const order = ref && (await store.get(ref.id, { type: "json" }));
  // Same answer for "no such UTR" and "wrong contact", so nobody can probe other buyers' orders.
  if (!order || !contactMatches(order, b.contact)) return json(404, { error: "not_found" });

  const base = { order: orderLabel(order.id), name: order.name, book: BOOK.title, status: order.status };
  if (order.status === "pending") return json(200, base);
  if (order.status === "rejected") return json(200, { ...base, note: order.note || "" });
  if (order.status === "revoked") return json(200, base);

  const lang = LANGS[b.lang] ? b.lang : order.lang || "";
  return json(200, { ...base, lang, readyLangs: readyLangs(), link: readerUrl(makeToken({ paymentId: order.id, name: order.name }), lang) });
};

export const config = { path: "/api/upi-status" };
