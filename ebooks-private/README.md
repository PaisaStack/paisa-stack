# Ebook files (encrypted)

The full ebooks are stored here **encrypted**, one file per language:
`gu`, `hi`, `hinglish`, `mr`, `ta`, `en` → `<code>.html.enc` (AES-256-GCM: 12-byte IV, 16-byte tag, ciphertext).

The GitHub repo is public, so plain `.html` files must never be committed (`.gitignore` blocks them).
The key is only in the Netlify env var `EBOOK_FILES_KEY`. The reader function
(`netlify/functions/ebook-read.mjs`) decrypts a book only for a buyer with a valid signed link,
and adds the buyer's name, order number and a language switcher.

A language is offered to buyers as soon as its `.html.enc` file is here.
