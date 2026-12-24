# Private ebook files (never public)

Put the full ebook HTML files here, one per language:

| File            | Edition   |
|-----------------|-----------|
| `gu.html`       | Gujarati  |
| `hi.html`       | Hindi     |
| `hinglish.html` | Hinglish  |
| `mr.html`       | Marathi   |
| `ta.html`       | Tamil     |
| `en.html`       | English   |

This folder is NOT copied into the website (`_site`), so nobody can open these files
by URL. Only the reader function (`netlify/functions/ebook-read.mjs`) reads them, and
only for a buyer whose signed link is valid. It adds the buyer's name and order number
(licence banner) and a language switcher on the fly.

A language shows up for buyers as soon as its file is here. Missing files are simply
not offered.

Note: the repository on GitHub is public, so anything committed here is readable on
GitHub. Before going live, make the GitHub repository private (Netlify keeps working),
or the ebooks can be read for free on GitHub.
