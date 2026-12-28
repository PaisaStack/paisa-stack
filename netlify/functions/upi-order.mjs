// The buyer sends this form after paying by UPI: name, email and/or WhatsApp number,
// language, the 12-digit UPI reference number (UTR) and an optional payment screenshot.
// The order is saved as "pending". Nothing is unlocked until the owner checks the UTR
// in their bank / UPI app and approves it on /store/admin/.
import {
  orderStore, screenshotStore, newOrderId, cleanUtr, cleanPhone, cleanEmail, cleanName,
  orderLabel, sendOwnerNotice, LANGS, PRICE_RUPEES,
} from "../lib/ebook.mjs";

const json = (status, body) => new Response(JSON.stringify(body), {
  status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
});

const MAX_SHOT_BYTES = 1_500_000; // the page shrinks screenshots to well under this

function readScreenshot(dataUrl) {
  if (!dataUrl) return null;
  const m = /^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/=]+)$/.exec(String(dataUrl));
  if (!m) return { error: "bad_screenshot" };
  const buf = Buffer.from(m[2], "base64");
  if (buf.length > MAX_SHOT_BYTES) return { error: "screenshot_too_big" };
  const isJpeg = buf[0] === 0xff && buf[1] === 0xd8;
  const isPng = buf.subarray(0, 4).toString("hex") === "89504e47";
  const isWebp = buf.subarray(8, 12).toString() === "WEBP";
  if (!isJpeg && !isPng && !isWebp) return { error: "bad_screenshot" };
  return { buf, type: isJpeg ? "image/jpeg" : isPng ? "image/png" : "image/webp" };
}

export default async (req) => {
  if (req.method !== "POST") return json(405, { error: "POST only" });
  let b = {};
  try { b = await req.json(); } catch { return json(400, { error: "bad_request" }); }
  if (b.website) return json(200, { ok: true }); // honeypot: bots fill every field

  const name = cleanName(b.name);
  const email = cleanEmail(b.email);
  const phone = cleanPhone(b.phone);
  const utr = cleanUtr(b.utr);
  const lang = LANGS[b.lang] ? b.lang : "";
  if (name.length < 2) return json(400, { error: "name" });
  if (b.email && !email) return json(400, { error: "email" });
  if (b.phone && !phone) return json(400, { error: "phone" });
  if (!email && !phone) return json(400, { error: "contact" });
  if (!utr) return json(400, { error: "utr" });
  const shot = readScreenshot(b.screenshot);
  if (shot?.error) return json(400, { error: shot.error });

  const store = await orderStore();
  // One UPI payment can only be used for one order.
  const used = await store.get(`utr_${utr}`, { type: "json" });
  if (used) {
    const prev = await store.get(used.id, { type: "json" });
    const same = prev && ((email && prev.email === email) || (phone && prev.phone === phone));
    // Same buyer pressed submit twice: just send them to their order.
    if (same) return json(200, { ok: true, order: orderLabel(prev.id), status: prev.status, duplicate: true });
    return json(409, { error: "utr_used" });
  }

  const id = newOrderId();
  const order = {
    id, name, email, phone, lang, utr,
    amount: PRICE_RUPEES,
    status: "pending",            // pending -> approved | rejected; approved -> revoked (refund)
    hasScreenshot: Boolean(shot),
    createdAt: Date.now(),
  };
  if (shot) await (await screenshotStore()).set(id, shot.buf, { metadata: { type: shot.type } });
  await store.setJSON(`utr_${utr}`, { id });
  await store.setJSON(id, order);

  try { await sendOwnerNotice(order); } catch (e) { console.warn("upi-order: owner notice failed", e); }
  console.log(`upi-order: new pending order ${id}`);
  return json(200, { ok: true, order: orderLabel(id), status: "pending" });
};

export const config = { path: "/api/upi-order" };
