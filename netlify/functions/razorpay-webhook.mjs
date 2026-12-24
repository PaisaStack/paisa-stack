// Razorpay calls this URL after every payment: https://paisastack.com/api/razorpay-webhook
// It checks Razorpay's signature, saves the order, and (if email is set up) mails the
// buyer their private reader link. Nothing here trusts data that is not signed.
import {
  verifyRazorpaySignature, orderFromPayment, orderStore, makeToken, readerUrl, sendReaderEmail,
} from "../lib/ebook.mjs";

const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

export default async (req) => {
  if (req.method !== "POST") return json(405, { error: "POST only" });

  const raw = await req.text(); // raw body: the signature is over these exact bytes
  const sig = req.headers.get("x-razorpay-signature");
  if (!verifyRazorpaySignature(raw, sig, process.env.RAZORPAY_WEBHOOK_SECRET)) {
    console.warn("razorpay-webhook: bad or missing signature");
    return json(401, { error: "invalid signature" });
  }

  let evt;
  try { evt = JSON.parse(raw); } catch { return json(400, { error: "bad json" }); }
  const store = await orderStore();

  // Refund: switch that buyer's reader link off.
  if (evt.event === "refund.processed" || evt.event === "refund.created") {
    const pid = evt.payload?.refund?.entity?.payment_id;
    if (pid) {
      const o = await store.get(pid, { type: "json" });
      if (o) await store.setJSON(pid, { ...o, revoked: true, revokedAt: Date.now() });
    }
    return json(200, { ok: true, revoked: Boolean(pid) });
  }

  if (evt.event !== "payment.captured" && evt.event !== "payment_link.paid") {
    return json(200, { ok: true, ignored: evt.event });
  }

  const payment = evt.payload?.payment?.entity;
  if (!payment?.id || payment.status !== "captured") return json(200, { ok: true, ignored: "not captured" });

  // Optional guard if the same Razorpay account sells other things too.
  const minPaise = Number(process.env.EBOOK_PRICE_PAISE || 0);
  if (minPaise && Number(payment.amount) < minPaise) return json(200, { ok: true, ignored: "amount below ebook price" });

  // Razorpay retries webhooks, and payment_link.paid + payment.captured both arrive: do the work once.
  const existing = await store.get(payment.id, { type: "json" });
  if (existing?.emailed) return json(200, { ok: true, duplicate: true });

  const linkCustomer = evt.payload?.payment_link?.entity?.customer || {};
  const order = existing || orderFromPayment(payment, { customerName: linkCustomer.name });
  if (!order.email && linkCustomer.email) order.email = String(linkCustomer.email).toLowerCase();
  order.event = evt.event;
  order.savedAt = Date.now();

  const link = readerUrl(makeToken(order), order.lang);
  let mail = { sent: false, reason: "" };
  try { mail = await sendReaderEmail(order, link); } catch (e) { mail = { sent: false, reason: String(e) }; }
  order.emailed = mail.sent;

  await store.setJSON(payment.id, order);
  console.log(`razorpay-webhook: saved ${payment.id} (emailed: ${mail.sent}${mail.reason ? ", " + mail.reason : ""})`);
  return json(200, { ok: true });
};

export const config = { path: "/api/razorpay-webhook" };
