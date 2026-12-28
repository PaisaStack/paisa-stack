// Owner-only: list UPI orders, see screenshots, approve / reject / revoke.
// Every request must carry the header x-admin-password = ORDERS_ADMIN_PASSWORD (Netlify env).
import {
  checkAdmin, orderStore, screenshotStore, isOrderId, makeToken, readerUrl, orderLabel,
  sendReaderEmail, BOOK, PRICE_RUPEES,
} from "../lib/ebook.mjs";

const json = (status, body) => new Response(JSON.stringify(body), {
  status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
});
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function withLink(o) {
  if (o.status !== "approved") return { ...o, label: orderLabel(o.id) };
  return { ...o, label: orderLabel(o.id), link: readerUrl(makeToken({ paymentId: o.id, name: o.name }), o.lang) };
}

export default async (req) => {
  const auth = checkAdmin(req);
  if (!auth.ok) {
    if (auth.status === 401) await sleep(1200); // slows down password guessing
    return json(auth.status, { error: auth.error });
  }
  const url = new URL(req.url);
  const store = await orderStore();

  if (req.method === "GET" && url.searchParams.get("screenshot")) {
    const id = url.searchParams.get("screenshot");
    if (!isOrderId(id)) return json(400, { error: "bad_id" });
    const r = await (await screenshotStore()).getWithMetadata(id, { type: "arrayBuffer" });
    if (!r) return json(404, { error: "no_screenshot" });
    return new Response(r.data, { headers: { "Content-Type": r.metadata?.type || "image/jpeg", "Cache-Control": "private, no-store" } });
  }

  if (req.method === "GET") {
    const { blobs } = await store.list({ prefix: "upi_" });
    const keys = blobs.map((x) => x.key).sort().reverse().slice(0, 300); // ids are time-ordered
    const orders = (await Promise.all(keys.map((k) => store.get(k, { type: "json" })))).filter(Boolean).map(withLink);
    return json(200, { ok: true, price: PRICE_RUPEES, book: BOOK.title, orders });
  }

  if (req.method !== "POST") return json(405, { error: "GET or POST" });
  let b = {};
  try { b = await req.json(); } catch {}
  if (!isOrderId(b.id)) return json(400, { error: "bad_id" });
  const order = await store.get(b.id, { type: "json" });
  if (!order) return json(404, { error: "not_found" });

  const now = Date.now();
  if (b.action === "approve") {
    if (order.status === "approved") return json(200, { ok: true, order: withLink(order) });
    order.status = "approved";
    order.approvedAt = now;
    delete order.note;
    const link = readerUrl(makeToken({ paymentId: order.id, name: order.name }), order.lang);
    try { order.emailed = (await sendReaderEmail(order, link)).sent; } catch { order.emailed = false; }
  } else if (b.action === "reject") {
    order.status = "rejected";
    order.note = String(b.note || "").slice(0, 200);
    order.rejectedAt = now;
  } else if (b.action === "revoke") {
    order.status = "revoked";
    order.revoked = true; // the reader checks this flag and stops opening the ebook
    order.revokedAt = now;
  } else if (b.action === "reopen") {
    order.status = "pending";
    delete order.revoked;
    delete order.note;
  } else {
    return json(400, { error: "bad_action" });
  }
  if (order.status !== "revoked") delete order.revoked;
  await store.setJSON(order.id, order);
  return json(200, { ok: true, order: withLink(order) });
};

export const config = { path: "/api/upi-admin" };
