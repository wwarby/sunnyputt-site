# Sunny Putt website

The marketing site for [Sunny Putt](https://sunnyputt.wwarby.com), the mini golf scorecard for iPhone, iPad, Apple Watch and Android. Plain Jekyll, built by GitHub Pages on every push to `main`, served at `sunnyputt.wwarby.com` (a Cloudflare CNAME to `wwarby.github.io`, DNS only).

```sh
bundle install && bundle exec jekyll serve   # http://localhost:4000
```

- Product name, price, store link and support address: `_config.yml`.
- Words: `_data/i18n/<code>.yml`, one file per language (English is the source; every change to it goes into all the others in the same PR, checked by the tests). Languages and their URLs: `_data/languages.yml`, all published. Page bodies live once, in `_layouts/home.html` and `_includes/pages/`; each language folder only holds front matter. New language: `scripts/new-language.sh <code>`.
- Pages: home (`_layouts/home.html`), `privacy/`, `support/` (the form posts to the relay's `/v1/support`, which emails the support inbox), `how-to-keep-score/` (a scoring guide), `printable-scorecard/` (a scorecard to print; the choices and the paper layout are CSS only), `join/` (where invite links land when Sunny Putt isn't installed: friends tap Play in your browser, pick their name or add themselves, and score live; the app and the code to type in come second) and `404.html`.
- `/.well-known/apple-app-site-association` lets invite links open the app or the App Clip.
- `assets/js/site.js` runs the playable scorer demo on the home page, the support form and the join page.
- `assets/js/play.js` is the browser scorer on `join/`, including "Who are you?" and adding yourself as a player.
- Favicons (`favicon.ico`, `favicon-32.png`, `favicon.png`, `favicon-192.png`, `apple-touch-icon.png`): rendered from the app icon by `python3 scripts/favicons.py` (needs Pillow; source defaults to `../sunnyputt/Resources/Assets.xcassets/AppIcon.appiconset/icon-light.png`). All have iOS-style rounded corners and transparent outsides; re-run it whenever the app icon changes.
- Store badges: `assets/img/badges/`; run `python3 scripts/badge-sizes.py` after adding one, so the page knows its width before it loads.
- Search: when a page's text changes, bump its date under `updated` in `_config.yml` (the sitemap's `lastmod`), and once it is live run `node scripts/indexnow.mjs <that date>` to tell Bing and others.

## Tests

```sh
cd tests && npm ci && npx playwright install
npm run all                              # build, unit, then every browser
npm run browser -- --project=iphone      # one of chrome, firefox, safari, iphone, android
npm run live -- --project=chrome         # the live site; reads only
RELAY_DIR=/path/to/relay npm run browser -- join.spec.mjs   # the web scorer against the real relay
```

- `tests/unit/`: the scorer's rules (with the merge and access fixtures the apps and the relay share), the language redirect, translations, and the built pages (titles, links, `hreflang`, sitemap, structured data, JavaScript old phones understand).
- `tests/browser/`: every page in every language (found through the sitemap), the home page's scorecard, menus and prices, the support form, and the web scorer with several friends, lost signal and a host's phone. The built site is served at its real address and everything outside it is stood in for, so nothing reaches the live relay, the support inbox or the visit counts. Any script error, console error or missing file fails the test it happens in.
- `tests/browser/relay.mjs` stands in for the relay. After changing how the scorer talks to it, run the tests with `RELAY_DIR` too.
- `.github/workflows/site.yml` runs them on every change and deploys only what passed, when Settings > Pages > Source is "GitHub Actions". It also checks the live site after each deploy and every morning.
