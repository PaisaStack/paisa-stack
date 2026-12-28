// Shared helpers for paid-ebook delivery (UPI payment -> manual check -> signed private reader link).
//
// Personal UPI cannot be verified automatically: the buyer submits their UPI reference
// number (UTR), the owner checks it in their bank / UPI app, and approves it on /store/admin/.
//
// Secrets come ONLY from Netlify environment variables, never from the repo:
//   EBOOK_SIGNING_KEY        any long random string; signs every buyer's reader link
//   EBOOK_FILES_KEY          unlocks the encrypted ebook files in /ebooks-private
//   ORDERS_ADMIN_PASSWORD    password for the orders admin page (/store/admin/)
// Optional:
//   RESEND_API_KEY / EBOOK_EMAIL_FROM      emails the buyer their link when approved
//   ORDERS_NOTIFY_EMAIL                    emails the owner when a new order comes in

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const SITE_URL = (process.env.URL || "https://paisastack.com").replace(/\/$/, "");

export const BOOK = {
  id: "family-cyber-kavach",
  title: "Family Cyber Kavach",
};

// Language code -> label. A language is "ready" once ebooks-private/<code>.html exists.
export const LANGS = {
  gu: "ગુજરાતી (Gujarati)",
  hi: "हिंदी (Hindi)",
  hinglish: "Hinglish",
  mr: "मराठी (Marathi)",
  ta: "தமிழ் (Tamil)",
  en: "English",
};

// ---------- small utils ----------
const b64u = (buf) => Buffer.from(buf).toString("base64url");
const fromB64u = (s) => Buffer.from(s, "base64url");

export function safeEqual(a, b) {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

export function htmlEscape(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

export function cleanName(s) {
  return String(s ?? "").replace(/[\u0000-\u001f<>]/g, "").replace(/\s+/g, " ").trim().slice(0, 40);
}

export function orderLabel(paymentId) {
  return "PS-" + String(paymentId).replace(/^(pay|upi)_/, "");
}

// ---------- price + UPI details ----------
// PRICE: keep the same as the price shown on /store/family-cyber-kavach/.
export const PRICE_RUPEES = 199;

export function newOrderId() {
  // e.g. upi_MJ4K2A7QX: time-ordered, short enough to read out on WhatsApp.
  return "upi_" + Date.now().toString(36).toUpperCase() + crypto.randomBytes(3).toString("hex").toUpperCase().slice(0, 4);
}

export const isOrderId = (s) => /^upi_[A-Z0-9]{8,20}$/.test(String(s));

// UPI reference number (also called UTR / RRN / UPI Ref No / UPI transaction ID): 12 digits.
export function cleanUtr(s) {
  const d = String(s ?? "").replace(/[\s-]/g, "");
  return /^\d{12}$/.test(d) ? d : "";
}

// Indian mobile number -> 91XXXXXXXXXX (for wa.me links), or "" if it does not look right.
export function cleanPhone(s) {
  let d = String(s ?? "").replace(/\D/g, "");
  if (d.length === 12 && d.startsWith("91")) d = d.slice(2);
  if (d.length === 11 && d.startsWith("0")) d = d.slice(1);
  return /^[6-9]\d{9}$/.test(d) ? "91" + d : "";
}

export function cleanEmail(s) {
  const e = String(s ?? "").trim().toLowerCase().slice(0, 120);
  return /^[^\s@<>]+@[^\s@<>]+\.[a-z]{2,}$/.test(e) ? e : "";
}

// Same contact? Used when a buyer looks up their order with UTR + email or WhatsApp number.
export function contactMatches(order, contact) {
  const c = String(contact ?? "").trim();
  if (!c) return false;
  if (c.includes("@")) return Boolean(order.email) && cleanEmail(c) === order.email;
  const p = cleanPhone(c);
  return Boolean(p) && p === order.phone;
}

// ---------- admin password ----------
export function checkAdmin(req) {
  const pw = process.env.ORDERS_ADMIN_PASSWORD;
  if (!pw || pw.length < 10) return { ok: false, status: 503, error: "admin_not_configured" };
  const given = req.headers.get("x-admin-password") || "";
  return safeEqual(given, pw) ? { ok: true } : { ok: false, status: 401, error: "wrong_password" };
}

// ---------- reader-link tokens ----------
// token = base64url(JSON payload) + "." + base64url(HMAC-SHA256(payload, EBOOK_SIGNING_KEY))
function signingKey() {
  const k = process.env.EBOOK_SIGNING_KEY;
  if (!k || k.length < 24) throw new Error("EBOOK_SIGNING_KEY is missing or too short (use 32+ random characters)");
  return k;
}

export function makeToken({ paymentId, name }) {
  const payload = b64u(JSON.stringify({ b: BOOK.id, p: paymentId, n: cleanName(name), t: Math.floor(Date.now() / 1000) }));
  const sig = b64u(crypto.createHmac("sha256", signingKey()).update(payload).digest());
  return payload + "." + sig;
}

export function readToken(token) {
  if (typeof token !== "string" || token.length > 1000) return null;
  const [payload, sig] = token.split(".");
  if (!payload || !sig) return null;
  const expected = b64u(crypto.createHmac("sha256", signingKey()).update(payload).digest());
  if (!safeEqual(expected, sig)) return null;
  try {
    const data = JSON.parse(fromB64u(payload).toString("utf8"));
    if (data.b !== BOOK.id || !/^(pay|upi)_[A-Za-z0-9]+$/.test(data.p)) return null;
    return { paymentId: data.p, name: cleanName(data.n), issuedAt: data.t };
  } catch {
    return null;
  }
}

export function readerUrl(token, lang) {
  const u = new URL(SITE_URL + "/ebook/read");
  u.searchParams.set("t", token);
  if (lang && LANGS[lang]) u.searchParams.set("lang", lang);
  return u.toString();
}

// ---------- order store (Netlify Blobs) ----------
// Keys: upi_<id> -> order JSON, utr_<12 digits> -> { id } (stops one payment being used twice).
export async function orderStore() {
  const { getStore } = await import("@netlify/blobs");
  return getStore({ name: "ebook-orders", consistency: "strong" });
}

// Payment screenshots (optional, uploaded by buyers), key = order id.
export async function screenshotStore() {
  const { getStore } = await import("@netlify/blobs");
  return getStore({ name: "ebook-upi-screenshots", consistency: "strong" });
}

// ---------- private ebook files ----------
// The full ebooks live in /ebooks-private (NOT in /static), so Netlify never serves them
// as plain files. They are bundled into the reader function via netlify.toml included_files.
function privateDirCandidates() {
  const here = path.dirname(fileURLToPath(import.meta.url));
  return [
    path.resolve(process.cwd(), "ebooks-private"),
    path.resolve(here, "../../ebooks-private"),
    path.resolve(here, "ebooks-private"),
    path.resolve("/var/task/ebooks-private"),
  ];
}

// In the repo the ebooks are stored ENCRYPTED (<lang>.html.enc, AES-256-GCM), so they can sit in
// a public GitHub repo. The key lives only in the Netlify env var EBOOK_FILES_KEY (base64, 32 bytes).
// File layout: 12-byte IV | 16-byte auth tag | ciphertext.
export function decryptEbook(buf, keyB64 = process.env.EBOOK_FILES_KEY) {
  const key = Buffer.from(String(keyB64 || ""), "base64");
  if (key.length !== 32) throw new Error("EBOOK_FILES_KEY is missing or not 32 bytes (base64)");
  const d = crypto.createDecipheriv("aes-256-gcm", key, buf.subarray(0, 12));
  d.setAuthTag(buf.subarray(12, 28));
  return Buffer.concat([d.update(buf.subarray(28)), d.final()]).toString("utf8");
}

export function encryptEbook(html, keyB64) {
  const key = Buffer.from(keyB64, "base64");
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv("aes-256-gcm", key, iv);
  const body = Buffer.concat([c.update(Buffer.from(html, "utf8")), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), body]);
}

function findEbookFile(lang) {
  if (!LANGS[lang]) return null;
  for (const dir of privateDirCandidates()) {
    const enc = path.join(dir, `${lang}.html.enc`);
    if (fs.existsSync(enc)) return { file: enc, encrypted: true };
    const plain = path.join(dir, `${lang}.html`); // local testing only, never committed
    if (fs.existsSync(plain)) return { file: plain, encrypted: false };
  }
  return null;
}

export function loadEbookHtml(lang) {
  const f = findEbookFile(lang);
  if (!f) return null;
  return f.encrypted ? decryptEbook(fs.readFileSync(f.file)) : fs.readFileSync(f.file, "utf8");
}

export function readyLangs() {
  return Object.keys(LANGS).filter((l) => findEbookFile(l) !== null);
}

// ---------- email (optional) ----------
export async function sendReaderEmail(order, link) {
  const key = process.env.RESEND_API_KEY, from = process.env.EBOOK_EMAIL_FROM;
  if (!key || !from || !order.email) return { sent: false, reason: "email not configured" };
  const html = `<p>Namaste ${htmlEscape(order.name)},</p>
<p>Thank you for buying <b>${BOOK.title}</b> from Paisa Stack. Your order number is <b>#${htmlEscape(orderLabel(order.id || order.paymentId))}</b>.</p>
<p><a href="${htmlEscape(link)}" style="display:inline-block;background:#D4AF5A;color:#0E1B33;padding:12px 20px;border-radius:8px;text-decoration:none;font-weight:600">Open my ebook</a></p>
<p>This is your personal link. Save this email to open the ebook again on any phone. You can switch language inside the ebook.</p>
<p>Please do not share or resell this link: it carries your name and order number.</p>
<p>Paisa Stack</p>`;
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({ from, to: [order.email], subject: `Your ebook: ${BOOK.title}`, html }),
  });
  return { sent: res.ok, reason: res.ok ? "" : `resend ${res.status}` };
}

// Tells the owner a new UPI order is waiting (only if Resend + ORDERS_NOTIFY_EMAIL are set).
export async function sendOwnerNotice(order) {
  const key = process.env.RESEND_API_KEY, from = process.env.EBOOK_EMAIL_FROM, to = process.env.ORDERS_NOTIFY_EMAIL;
  if (!key || !from || !to) return { sent: false, reason: "notice not configured" };
  const html = `<p>New ebook order waiting for your check:</p>
<p><b>${htmlEscape(order.name)}</b> · ₹${htmlEscape(order.amount)} · UTR <b>${htmlEscape(order.utr)}</b><br>
Order #${htmlEscape(orderLabel(order.id))}</p>
<p>Check this UTR in your bank / UPI app, then approve it here: <a href="${SITE_URL}/store/admin/">${SITE_URL}/store/admin/</a></p>`;
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({ from, to: [to], subject: `New ebook order: ₹${order.amount} UTR ${order.utr}`, html }),
  });
  return { sent: res.ok, reason: res.ok ? "" : `resend ${res.status}` };
}
