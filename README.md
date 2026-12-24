# Sunny Putt website

The marketing site for [Sunny Putt](https://sunnyputt.wwarby.com), the mini golf scorecard for iPhone, iPad, Apple Watch and Android. Plain Jekyll, built by GitHub Pages on every push to `main`, served at `sunnyputt.wwarby.com` (a Cloudflare CNAME to `wwarby.github.io`, DNS only).

```sh
bundle install && bundle exec jekyll serve   # http://localhost:4000
```

- Product name, price, store link and support address: `_config.yml`.
- Words: `_data/i18n/<code>.yml`, one file per language (English is the source; every change to it goes into all the others in the same PR, checked by `python3 scripts/check-i18n.py`). Languages and their URLs: `_data/languages.yml`, all published. Page bodies live once, in `_layouts/home.html` and `_includes/pages/`; each language folder only holds front matter. New language: `scripts/new-language.sh <code>`.
- Pages: home (`_layouts/home.html`), `privacy/`, `support/` (the form posts to the relay's `/v1/support`, which emails the support inbox), `how-to-keep-score/` (a scoring guide), `printable-scorecard/` (a scorecard to print; the choices and the paper layout are CSS only), `join/` (where invite links land when Sunny Putt isn't installed: friends tap Play in your browser, pick their name or add themselves, and score live; the app and the code to type in come second) and `404.html`.
- `/.well-known/apple-app-site-association` lets invite links open the app or the App Clip.
- `assets/js/site.js` runs the playable scorer demo on the home page, the support form and the join page.
- `assets/js/play.js` is the browser scorer on `join/`, including "Who are you?" and adding yourself as a player. Test it end to end with `node scripts/test-play.mjs`: it runs the app repo's relay locally (`RELAY_DIR`, default `../sunnyputt/relay`) and plays a shared game in two browsers and a simulated phone.
- Favicons (`favicon.ico`, `favicon-32.png`, `favicon.png`, `favicon-192.png`, `apple-touch-icon.png`): rendered from the app icon by `python3 scripts/favicons.py` (needs Pillow; source defaults to `../sunnyputt/Resources/Assets.xcassets/AppIcon.appiconset/icon-light.png`). All have iOS-style rounded corners and transparent outsides; re-run it whenever the app icon changes.
- Store badges: `assets/img/badges/`; run `python3 scripts/badge-sizes.py` after adding one, so the page knows its width before it loads.
- Search: when a page's text changes, bump its date under `updated` in `_config.yml` (the sitemap's `lastmod`), and once it is live run `node scripts/indexnow.mjs <that date>` to tell Bing and others.
