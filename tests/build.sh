#!/bin/sh
# Builds the site into _site exactly as GitHub Pages does, for the tests to open.
set -e
cd "$(dirname "$0")/.."
export LANG="${LANG:-C.UTF-8}" JEKYLL_ENV=production
bundle check >/dev/null 2>&1 || bundle install
bundle exec jekyll build -q
