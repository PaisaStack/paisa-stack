# Ebook sales: one-time setup (Razorpay + Netlify)

Flow: buyer opens `/store/family-cyber-kavach/` → taps **Buy now** → pays on Razorpay
(`https://rzp.io/rzp/as1lmNV2`) → Razorpay sends them back to `/store/thank-you/` →
their personal reader link opens (`/ebook/read?t=...`) with their name and order number.

Behind the scenes Razorpay also calls `/api/razorpay-webhook`. That function checks
Razorpay's signature and saves the order. Without a valid signed link, the ebook is
never sent.

## 1. Razorpay payment page settings
Razorpay Dashboard → Payment Pages → open this page → Edit:

1. **Add a field**: Single line text, label `Full Name`, mandatory.
   Description: "Printed on your ebook". (Email + Phone are already there by default.)
2. Optional: **Add a field**: Dropdown, label `Language`, options Gujarati, Hindi,
   Hinglish, Marathi, Tamil, English. (The buyer can also switch language later.)
3. **Page Settings → Action after successful payment → Redirect to your website**:
   `https://paisastack.com/store/thank-you/`
4. Make sure the amount matches the price shown on `/store/family-cyber-kavach/`.

## 2. Razorpay webhook
Razorpay Dashboard → Account & Settings → Webhooks → **+ Add New Webhook**

- Webhook URL: `https://paisastack.com/api/razorpay-webhook`
- Secret: make a long random password (save it, you need it in step 3)
- Active events: `payment.captured`, `refund.processed` (and `payment_link.paid` if shown)

## 3. Netlify environment variables (secrets)
Netlify → site **thunderous-liger-c3c008** → Site configuration → Environment variables →
**Add a variable** (scopes: all; deploy contexts: all):

| Key | Value | Needed? |
|-----|-------|---------|
| `RAZORPAY_WEBHOOK_SECRET` | the same secret typed in step 2 | Required |
| `EBOOK_SIGNING_KEY` | any random text, 40+ characters (never share; changing it breaks old links) | Required |
| `EBOOK_FILES_KEY` | the key that unlocks the encrypted ebook files (given to you privately, never in GitHub) | Required |
| `RAZORPAY_KEY_ID` | Razorpay → Account & Settings → API Keys → Key Id | Recommended |
| `RAZORPAY_KEY_SECRET` | Key Secret from the same screen | Recommended |
| `RESEND_API_KEY` | API key from resend.com (to email the link) | For email |
| `EBOOK_EMAIL_FROM` | e.g. `Paisa Stack <ebooks@paisastack.com>` (domain verified in Resend) | For email |
| `EBOOK_PRICE_PAISE` | price in paise, e.g. `19900` for ₹199. Only payments at least this big get the ebook | Optional |

After adding variables: Deploys → **Trigger deploy** so functions pick them up.

## 4. Ebook files
The six ebooks are stored encrypted in `ebooks-private/*.html.enc` (see the README there),
so the repository can stay public. Without `EBOOK_FILES_KEY` in Netlify the reader cannot open them.

## Email delivery: what it needs
- Razorpay always collects the buyer's email (mandatory field), and the webhook saves it.
- To actually *send* the link by email, set up a free Resend account, verify
  `paisastack.com` there (add the DNS records it shows), then add `RESEND_API_KEY` and
  `EBOOK_EMAIL_FROM` in Netlify.
- Without email set up, buyers still get the link on the thank-you page right after paying,
  and can get it again any time at `/store/thank-you/` with the Payment ID from their
  Razorpay receipt + their email.

## Test before going live
Use Razorpay **Test mode** (separate test webhook + test secret), or a real ₹1 payment and
refund it. A refund switches that buyer's link off automatically.
