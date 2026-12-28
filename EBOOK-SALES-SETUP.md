# Ebook sales: one-time setup (UPI QR + Netlify)

No payment gateway is used. Buyers pay to the owner's personal UPI QR / UPI ID, and the
owner confirms each payment by hand. **Personal UPI cannot be verified automatically.**

Flow:
1. Buyer opens `/store/family-cyber-kavach/`, picks a language, pays ₹199 by scanning the QR
   (on a phone they can also tap "Open my UPI app", a `upi://pay` link).
2. Buyer fills the form on the same page: name, WhatsApp and/or email, the 12-digit UPI
   reference number (UTR), optional payment screenshot. → `/api/upi-order` saves it as **pending**.
3. Buyer lands on `/store/thank-you/`, which checks the order every minute (`/api/upi-status`).
4. Owner opens `/store/admin/`, enters the admin password, checks the UTR in their bank / UPI
   app, and taps **Approve**. The buyer's page unlocks the reader link (`/ebook/read?t=...`),
   and the admin page gives a ready **Send on WhatsApp** / email message.
5. Refund? Tap **Refunded · turn link off**: that buyer's link stops working.

One UTR can only be used for one order.

## 1. UPI details on the site
- QR image: `static/store/upi-qr.png`
- UPI ID / name / amount: the `data-upi-id`, `data-upi-name`, `data-amount` values on the
  `<section id="pay">` in `static/store/family-cyber-kavach/index.html`
- Price must match in three places: that page (₹199 text + `data-amount`) and
  `PRICE_RUPEES` in `netlify/lib/ebook.mjs`.

## 2. Netlify environment variables
Netlify → site **thunderous-liger-c3c008** → Site configuration → Environment variables →
**Add a variable** (all scopes, all deploy contexts):

| Key | Value | Needed? |
|-----|-------|---------|
| `ORDERS_ADMIN_PASSWORD` | password for `/store/admin/`, 10+ characters, not used anywhere else | Required |
| `EBOOK_SIGNING_KEY` | any random text, 40+ characters (changing it breaks old links) | Required (already set) |
| `EBOOK_FILES_KEY` | key that unlocks the encrypted ebooks | Required (already set) |
| `RESEND_API_KEY` + `EBOOK_EMAIL_FROM` | resend.com key + verified sender, e.g. `Paisa Stack <ebooks@paisastack.com>` | Optional: emails buyers their link on approval |
| `ORDERS_NOTIFY_EMAIL` | your email, to get a mail for each new order (needs Resend too) | Optional |

The old Razorpay variables (`RAZORPAY_*`, `EBOOK_PRICE_PAISE`) are no longer used and can be deleted.
After adding variables: Deploys → **Trigger deploy**.

## 3. Ebook files
The six ebooks are stored encrypted in `ebooks-private/*.html.enc` (see the README there).

## Test before going live
Pay ₹199 yourself from another UPI app (or ask
a family member), submit the form, approve it in `/store/admin/`, open the ebook.
