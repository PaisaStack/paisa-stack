// Shared helpers for paid-ebook delivery (Razorpay -> signed private reader link).
//
// Secrets come ONLY from Netlify environment variables, never from the repo:
//   RAZORPAY_WEBHOOK_SECRET  the secret typed when creating the webhook in Razorpay
//   EBOOK_SIGNING_KEY        any long random string; signs every buyer's reader link
// Optional:
//   RAZORPAY_KEY_ID / RAZORPAY_KEY_SECRET  lets the thank-you page confirm a payment
//                                          directly with Razorpay if the webhook is late
//   RESEND_API_KEY / EBOOK_EMAIL_FROM      sends the buyer an email with their link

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
  return "PS-" + String(paymentId).replace(/^pay_/, "");
}

// ---------- Razorpay webhook signature ----------
// Razorpay signs the RAW request body with HMAC-SHA256 (hex) using the webhook secret.
export function verifyRazorpaySignature(rawBody, signature, secret) {
  if (!secret || !signature) return false;
  const expected = crypto.createHmac("sha256", secret).update(rawBody).digest("hex");
  return safeEqual(expected, signature);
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
    if (data.b !== BOOK.id || !/^pay_[A-Za-z0-9]+$/.test(data.p)) return null;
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
export async function orderStore() {
  const { getStore } = await import("@netlify/blobs");
  return getStore({ name: "ebook-orders", consistency: "strong" });
}

// ---------- pull buyer details out of a Razorpay event ----------
// Works for Payment Pages and Payment Links. Custom form fields arrive in payment.notes,
// keyed by the field's name, so we look for anything that looks like "name" / "language".
export function orderFromPayment(payment, extra = {}) {
  const notes = payment && payment.notes && !Array.isArray(payment.notes) ? payment.notes : {};
  const pick = (re) => {
    for (const [k, v] of Object.entries(notes)) if (re.test(k) && typeof v === "string" && v.trim()) return v.trim();
    return "";
  };
  const email = String(payment.email || pick(/mail/i) || "").trim().toLowerCase();
  const name = cleanName(pick(/name/i) || extra.customerName || (email ? email.split("@")[0] : "") || "Paisa Stack reader");
  const langRaw = pick(/lang|bhasha|edition/i).toLowerCase();
  const LANG_WORDS = [["hinglish", "hinglish"], ["gujarati", "gu"], ["hindi", "hi"], ["marathi", "mr"], ["tamil", "ta"], ["english", "en"]];
  const hit = LANG_WORDS.find(([w]) => langRaw.includes(w));
  const lang = hit ? hit[1] : (LANGS[langRaw] ? langRaw : "");
  return {
    paymentId: payment.id,
    email,
    phone: String(payment.contact || ""),
    name,
    lang,
    amount: payment.amount,
    currency: payment.currency,
    status: payment.status,
    createdAt: payment.created_at,
  };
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
<p>Thank you for buying <b>${BOOK.title}</b> from Paisa Stack. Your order number is <b>#${htmlEscape(orderLabel(order.paymentId))}</b>.</p>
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
