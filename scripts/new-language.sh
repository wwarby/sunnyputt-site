#!/usr/bin/env bash
# Creates the page stubs for one language, e.g.  scripts/new-language.sh fr
# Every page's body lives once in _layouts/home.html or _includes/pages/<page>.html;
# a language's pages are only front matter pointing at them. Then translate
# _data/i18n/<code>.yml (copy en.yml) and set enabled: true in _data/languages.yml.
# Optional: localised store badges at assets/img/badges/app-store-<code>.svg and
# google-play-<code>.webp (English is used where they're missing), then scripts/badge-sizes.py.
set -euo pipefail
cd "$(dirname "$0")/.."
code="${1:?usage: scripts/new-language.sh <code from _data/languages.yml>}"
slug=$(ruby -ryaml -e 'l = YAML.load_file("_data/languages.yml").find { |x| x["code"].to_s == ARGV[0] } or abort("unknown code"); puts l["slug"]' "$code")
[ -n "$slug" ] || { echo "English lives at the root"; exit 1; }
mkdir -p "$slug/privacy" "$slug/support" "$slug/join" "$slug/how-to-keep-score" "$slug/printable-scorecard"
printf -- '---\nlayout: home\nlang: "%s"\nkey: home\npath_suffix: ""\n---\n' "$code" > "$slug/index.html"
for page in privacy support join how-to-keep-score printable-scorecard; do
  # Same front matter as the English page, in this language. The code is quoted: YAML reads a bare no (Norwegian) as false.
  sed -e "s/^lang: \"en\"$/lang: \"$code\"/" "$page/index.html" > "$slug/$page/index.html"
done
[ -f "_data/i18n/$code.yml" ] || cp _data/i18n/en.yml "_data/i18n/$code.yml"
echo "Created $slug/. Now translate _data/i18n/$code.yml and set enabled: true for $code in _data/languages.yml."
