// Private reader: https://paisastack.com/ebook/read?t=<signed token>&lang=gu
// Without a valid signed token nothing of the ebook is sent.
import { readToken, loadEbookHtml, readyLangs, LANGS, orderStore, orderLabel, htmlEscape, BOOK } from "../lib/ebook.mjs";

const HEADERS = {
  "Content-Type": "text/html; charset=utf-8",
  "Cache-Control": "private, no-store",
  "X-Robots-Tag": "noindex, nofollow, noarchive",
  "Referrer-Policy": "no-referrer", // the link is personal: never leak it to other sites
  "X-Content-Type-Options": "nosniff",
};

function page(title, bodyHtml, status = 200) {
  return new Response(`<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>${htmlEscape(title)} | Paisa Stack</title>
<style>body{margin:0;background:#FBFAF7;color:#12203D;font:16px/1.6 system-ui,'Noto Sans Gujarati','Noto Sans Devanagari','Noto Sans Tamil',sans-serif}.w{max-width:520px;margin:0 auto;padding:40px 20px}h1{font-size:26px;margin:0 0 10px}.c{background:#fff;border:1px solid rgba(18,32,61,.12);border-radius:14px;padding:22px}a.b{display:block;margin:10px 0;padding:14px;border-radius:10px;background:#12203D;color:#fff;text-decoration:none;font-weight:600;text-align:center}.m{color:#5B6472;font-size:14px}</style></head><body><div class="w"><div class="c">${bodyHtml}</div></div></body></html>`, { status, headers: HEADERS });
}

function licenceSnippet({ name, order, lang, ready, token }) {
  const data = JSON.stringify({ name, order, lang }).replace(/</g, "\\u003c");
  const opts = ready.map((l) => `<option value="${l}"${l === lang ? " selected" : ""}>${htmlEscape(LANGS[l])}</option>`).join("");
  const head = `<meta name="robots" content="noindex,nofollow"><script>
(function(){var L=${data};window.PS_LICENCE=L;
try{var u=new URL(location.href);u.searchParams.set('name',L.name);u.searchParams.set('order',L.order);history.replaceState(null,'',u)}catch(e){}
document.addEventListener('DOMContentLoaded',function(){
  document.querySelectorAll('[id^="lic-name"],[data-lic-name]').forEach(function(el){el.textContent=L.name});
  document.querySelectorAll('[id^="lic-order"],[data-lic-order]').forEach(function(el){el.textContent=L.order});
});})();
</script>`;
  const bar = `<div id="ps-licence" style="background:#0E1B33;color:#fff;font:500 12px/1.4 system-ui,sans-serif;padding:6px 12px;display:flex;gap:10px;align-items:center;justify-content:center;flex-wrap:wrap">
<span>Paisa Stack · Licensed to <b>${htmlEscape(name)}</b> · Order #${htmlEscape(order)} · personal use only</span>
${ready.length > 1 ? `<form method="get" action="/ebook/read" style="margin:0"><input type="hidden" name="t" value="${htmlEscape(token)}"><select name="lang" aria-label="Language" onchange="this.form.submit()" style="font:inherit;border-radius:6px;padding:2px 4px">${opts}</select></form>` : ""}
</div>`;
  return { head, bar };
}

export default async (req) => {
  const url = new URL(req.url);
  const token = url.searchParams.get("t") || "";
  let lic;
  try { lic = readToken(token); } catch (e) { console.error(e); return page("Not available", "<h1>Reader is being set up</h1><p class=m>Please try again in a few minutes.</p>", 503); }
  if (!lic) {
    return page("Link not valid", `<h1>This reading link is not valid</h1><p>Please open the link from your purchase email, or get it again on the <a href="/store/thank-you/">order page</a> with your UPI reference number (UTR).</p>`, 403);
  }

  // Refunded orders lose access.
  try {
    const o = await (await orderStore()).get(lic.paymentId, { type: "json" });
    if (o?.revoked) return page("Access ended", "<h1>This order was refunded</h1><p class=m>So this reading link no longer works.</p>", 410);
    if (lic.paymentId.startsWith("upi_") && o && o.status !== "approved") return page("Not available", "<h1>This order is not approved</h1><p class=m>Check your order status on the <a href=\"/store/thank-you/\">order page</a>.</p>", 403);
  } catch (e) { console.warn("ebook-read: order store not reachable", e); }

  const order = orderLabel(lic.paymentId);
  const ready = readyLangs();
  const lang = url.searchParams.get("lang") || "";

  if (!lang || !ready.includes(lang)) {
    if (!ready.length) return page(BOOK.title, `<h1>Your ebook is almost ready</h1><p>Thank you, ${htmlEscape(lic.name)}. Your order #${htmlEscape(order)} is confirmed and this link is yours. The ebook files are being uploaded: please open this same link again a little later.</p>`);
    const btns = ready.map((l) => `<a class="b" href="/ebook/read?t=${encodeURIComponent(token)}&lang=${l}">${htmlEscape(LANGS[l])}</a>`).join("");
    return page(BOOK.title, `<h1>${htmlEscape(BOOK.title)}</h1><p>Namaste ${htmlEscape(lic.name)} · Order #${htmlEscape(order)}</p><p>Choose your language:</p>${btns}<p class=m>Save this page's link. It is your personal copy.</p>`);
  }

  let html = loadEbookHtml(lang);
  const { head, bar } = licenceSnippet({ name: lic.name, order, lang, ready, token });
  html = /<head[^>]*>/i.test(html) ? html.replace(/<head[^>]*>/i, (m) => m + head) : head + html;
  // The ebooks carry a sample licence line (<div class="lic">…Demo Buyer…</div>): swap in this buyer's.
  const LIC = /<div class="lic">[\s\S]*?<\/div>/;
  if (LIC.test(html)) html = html.replace(LIC, () => bar);
  else html = /<body[^>]*>/i.test(html) ? html.replace(/<body[^>]*>/i, (m) => m + bar) : html + bar;
  return new Response(html, { status: 200, headers: HEADERS });
};

export const config = { path: "/ebook/read" };
