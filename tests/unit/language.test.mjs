// The first-visit language redirect, run as built: which page each visitor ends up on.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const script = (page) => readFileSync(new URL(`../../_site/${page}index.html`, import.meta.url), "utf8").match(/<script>\s*(\(function \(\) \{\s*try \{\s*var langs[\s\S]*?)<\/script>/)[1];
const scripts = Object.fromEntries(["", "join/", "fr/", "de/support/"].map((p) => [p, script(p)]));

function visit(page, languages, { saved = null, agent = "Mozilla/5.0", search = "", hash = "", storage = true } = {}) {
  let to = null;
  vm.runInNewContext(scripts[page], {
    navigator: { languages, language: languages[0], userAgent: agent },
    localStorage: { getItem: () => { if (!storage) throw new Error("denied"); return saved; } },
    location: { search, hash, replace: (url) => { to = url; } },
  });
  return to;
}

test("each preference opens the right language", () => {
  const expected = {
    "en-GB": null, en: null, "fr-FR": "/fr/", "fr-CA": "/fr-ca/", "fr-BE": "/fr/", "de-AT": "/de/", "es-ES": "/es/", es: "/es/", "es-MX": "/es-419/", "es-419": "/es-419/",
    "pt-BR": "/pt-br/", pt: "/pt-br/", "pt-PT": "/pt-pt/", "zh-CN": "/zh-hans/", zh: "/zh-hans/", "zh-TW": "/zh-hant/", "zh-HK": "/zh-hk/", "zh-Hant-HK": "/zh-hk/", "zh-Hans-HK": "/zh-hans/",
    "zh-Hant-TW": "/zh-hant/", nb: "/no/", "nb-NO": "/no/", "nn-NO": "/no/", iw: "/he/", in: "/id/", "ar-EG": "/ar/", ja: "/ja/", "ja_JP": "/ja/", "cy-GB": null, "": null,
  };
  for (const [tag, to] of Object.entries(expected)) assert.equal(visit("", [tag]), to, tag);
});
test("the first language the site has wins, and English counts", () => {
  assert.equal(visit("", ["cy", "de", "fr"]), "/de/");
  assert.equal(visit("", ["cy", "en-GB", "fr"]), null);
});
test("an invite keeps its code", () => assert.equal(visit("join/", ["de"], { search: "?c=K7PQR2", hash: "#x" }), "/de/join/?c=K7PQR2#x"));
test("a language chosen from the menu always wins", () => {
  assert.equal(visit("", ["fr"], { saved: "en" }), null);
  assert.equal(visit("fr/", ["fr"], { saved: "en" }), "/");
  assert.equal(visit("de/support/", ["de"], { saved: "zh-HK" }), "/zh-hk/support/");
  assert.equal(visit("", ["fr"], { saved: "nonsense" }), "/fr/");
});
test("other languages' pages, crawlers and blocked storage stay put", () => {
  assert.equal(visit("fr/", ["de"]), null);
  assert.equal(visit("", ["de"], { agent: "Mozilla/5.0 (compatible; Googlebot/2.1)" }), null);
  assert.equal(visit("", ["de"], { storage: false }), null);
});
