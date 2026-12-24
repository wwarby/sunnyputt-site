// The files that go live (_site): what search engines, phones and browsers read before any script runs.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { parse } from "acorn";

const SITE = fileURLToPath(new URL("../../_site/", import.meta.url));
const ORIGIN = "https://sunnyputt.wwarby.com";
assert.ok(existsSync(join(SITE, "index.html")), "No built site: npm run build");
const walk = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)]));
const files = walk(SITE).map((f) => relative(SITE, f));
const text = (f) => readFileSync(join(SITE, f), "utf8");
const html = files.filter((f) => f.endsWith(".html")).map((f) => ({ file: f, path: "/" + f.replace(/index\.html$/, ""), body: text(f) }));
const unescape = (s) => s.replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">");
const attrs = (tag) => Object.fromEntries([...tag.matchAll(/([\w:-]+)="([^"]*)"/g)].map((m) => [m[1], unescape(m[2])]));
const tags = (body, name) => [...body.matchAll(new RegExp(`<${name}\\b[^>]*>`, "g"))].map((m) => attrs(m[0]));
const one = (page, name, key, value) => { const all = tags(page.body, name).filter((t) => t[key] === value); assert.equal(all.length, 1, `${page.path}: one ${name} ${key}="${value}"`); return all[0]; };
const served = (path) => { const f = join(SITE, decodeURIComponent(path)); return existsSync(f) && (!statSync(f).isDirectory() || existsSync(join(f, "index.html"))); };
const indexed = html.filter((p) => !/<meta name="robots" content="noindex/.test(p.body));

test("nothing but the site itself is published", () => {
  assert.deepEqual(files.filter((f) => /^(tests|scripts|node_modules|vendor|_)|Gemfile|README|package(-lock)?\.json$/.test(f)), []);
});

test("every page has one heading, a title, a description and its own address", () => {
  for (const p of html) {
    assert.equal(tags(p.body, "h1").length, 1, `${p.path}: one h1`);
    assert.match(p.body, /<title>[^<]{5,}<\/title>/, p.path);
    assert.ok(one(p, "meta", "name", "description").content.length > 10, p.path);
    assert.ok(one(p, "meta", "name", "viewport").content.includes("width=device-width"), p.path);
    if (p.file !== "404.html") assert.equal(one(p, "link", "rel", "canonical").href, ORIGIN + p.path);
    assert.equal(one(p, "meta", "property", "og:url").content, ORIGIN + p.path);
    assert.match(p.body, /^<!doctype html>\s*<html lang="[\w-]+" dir="(ltr|rtl)">/, p.path);
  }
});

test("no page shows a placeholder or an unrendered template", () => {
  for (const p of html) {
    // The scripts' own texts keep theirs: they fill them in.
    const seen = p.body.replace(/<script[\s\S]*?<\/script>/g, "");
    assert.deepEqual(seen.match(/\{\{|\{%|\{[a-z_]+\}|translation missing/g), null, p.path);
    // Pages may leave out a language's text only by mistake, and then an empty element shows it.
    assert.deepEqual(seen.match(/<(h[1-3]|summary|title|legend|label|button|option|dt)\b(?![^>]*\bdata-)[^>]*>\s*<\/\1>/g), null, `${p.path}: empty text`);
  }
});

test("every id is used once, and every #link lands on one", () => {
  for (const p of html) {
    // The drawn ball and sun repeat their gradients with each drawing: harmless while every copy is the same.
    const drawn = [...p.body.matchAll(/<defs>[\s\S]*?<\/defs>/g)].flatMap((d) => [...d[0].matchAll(/<(\w+) id="([^"]+)"[\s\S]*?<\/\1>/g)]);
    for (const [copy, , id] of drawn) assert.equal(copy, drawn.find((d) => d[2] === id)[0], `${p.path}: two different #${id}`);
    const ids = [...p.body.replace(/<defs>[\s\S]*?<\/defs>/g, "").matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]);
    assert.deepEqual(ids.filter((id, i) => ids.indexOf(id) !== i), [], p.path);
    for (const { href } of tags(p.body, "a")) if (/^#./.test(href ?? "")) assert.ok(ids.includes(href.slice(1)), `${p.path}: ${href}`);
  }
});

test("no link, picture, script, style or font is missing", () => {
  const missing = new Set();
  const check = (from, raw) => {
    if (!raw || /^(#|data:|mailto:|tel:|javascript:|about:)/.test(raw)) return;
    const url = new URL(raw, new URL(from, ORIGIN));
    if (url.origin === ORIGIN && !served(url.pathname)) missing.add(`${from} → ${raw}`);
    if (url.protocol !== "https:") missing.add(`${from} → ${raw} isn't https`);
  };
  for (const p of html) {
    for (const [name, key] of [["a", "href"], ["link", "href"], ["img", "src"], ["script", "src"], ["source", "src"], ["option", "value"]]) for (const t of tags(p.body, name)) if (!(name === "option" && !t[key]?.startsWith("/"))) check(p.path, t[key]);
    for (const name of ["img", "source", "link"]) for (const t of tags(p.body, name)) for (const part of (t.srcset ?? t.imagesrcset ?? "").split(",")) check(p.path, part.trim().split(/\s+/)[0]);
    for (const m of tags(p.body, "meta")) if (/image$/.test(m.property ?? "")) check(p.path, m.content);
  }
  for (const f of files.filter((f) => f.endsWith(".css"))) for (const m of text(f).matchAll(/url\(\s*["']?([^"')]+)/g)) check("/" + f, m[1]);
  assert.deepEqual([...missing], []);
});

test("every picture has alternative text or says it's decoration", () => {
  for (const p of html) for (const m of p.body.matchAll(/<img\b[^>]*>/g)) assert.match(m[0], /\balt(=|\s|>)/, `${p.path}: ${m[0]}`);
});

test("each page names every language's version of itself, and they name it back", () => {
  const byUrl = Object.fromEntries(indexed.map((p) => [ORIGIN + p.path, p]));
  const versions = (p) => Object.fromEntries(tags(p.body, "link").filter((t) => t.rel === "alternate" && t.hreflang).map((t) => [t.hreflang, t.href]));
  for (const p of indexed) {
    const mine = versions(p), lang = p.body.match(/<html lang="([^"]+)"/)[1];
    assert.equal(mine[lang], ORIGIN + p.path, `${p.path} names itself`);
    assert.equal(mine["x-default"], mine.en, p.path);
    assert.ok(Object.keys(mine).length >= 59, `${p.path}: every language`);
    for (const url of Object.values(mine)) { assert.ok(byUrl[url], `${p.path} → ${url}`); assert.deepEqual(versions(byUrl[url]), mine, `${p.path} ↔ ${url}`); }
  }
});

test("the sitemap lists exactly the pages search engines may index", () => {
  const listed = [...text("sitemap.xml").matchAll(/<loc>(.*?)<\/loc>/g)].map((m) => m[1]);
  assert.equal(new Set(listed).size, listed.length, "none twice");
  assert.deepEqual([...listed].sort(), indexed.map((p) => ORIGIN + p.path).sort());
  assert.ok(text("robots.txt").includes(`Sitemap: ${ORIGIN}/sitemap.xml`));
  assert.ok(!/^Disallow: \S/m.test(text("robots.txt")));
});

test("structured data and the scripts' texts are valid JSON", () => {
  for (const p of html) for (const m of p.body.matchAll(/<script type="application\/(?:ld\+)?json"[^>]*>([\s\S]*?)<\/script>/g)) {
    const data = JSON.parse(m[1]);
    if (/ld\+json/.test(m[0].slice(0, 50))) { assert.equal(data["@context"], "https://schema.org", p.path); assert.ok(!/\{[a-z_]+\}/.test(m[1]), `${p.path}: placeholder in structured data`); }
  }
});

test("invite links open the apps", () => {
  const apple = JSON.parse(text(".well-known/apple-app-site-association"));
  assert.deepEqual(apple.applinks.details[0].appIDs, ["57KPKGV2SY.com.wwarby.sunnyputt", "57KPKGV2SY.com.wwarby.sunnyputt.Clip"]);
  assert.deepEqual(apple.applinks.details[0].components.map((c) => c["/"]), ["/join", "/join/"]);
  assert.deepEqual(apple.appclips.apps, ["57KPKGV2SY.com.wwarby.sunnyputt.Clip"]);
  assert.equal(JSON.parse(text(".well-known/assetlinks.json"))[0].target.package_name, "com.wwarby.sunnyputt");
  for (const p of html.filter((p) => p.path.endsWith("/join/"))) assert.match(p.body, /apple-itunes-app" content="app-id=6843992344, app-clip-bundle-id=com\.wwarby\.sunnyputt\.Clip/, p.path);
});

test("the scripts keep to JavaScript that older phones understand", () => {
  // ES2018: iPhones from iOS 12 and Android browsers from 2018. One newer word anywhere stops the whole script.
  for (const f of files.filter((f) => /^assets\/js\/.*\.js$/.test(f))) assert.doesNotThrow(() => parse(text(f), { ecmaVersion: 2018 }), f);
  for (const p of html) for (const m of p.body.matchAll(/<script>([\s\S]*?)<\/script>/g)) assert.doesNotThrow(() => parse(m[1], { ecmaVersion: 2018 }), p.path);
});

// Promises the site makes.
test("no email address anywhere and nothing tracks with cookies", () => {
  for (const p of html) {
    assert.deepEqual(p.body.match(/mailto:|[\w.]+@[\w-]+\.(com|app)/g), null, p.path);
    assert.ok(!/document\.cookie|googletagmanager|google-analytics/.test(p.body), p.path);
  }
});
