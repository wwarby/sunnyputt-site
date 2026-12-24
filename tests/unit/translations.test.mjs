// Every language has exactly the English file's texts, with every {placeholder} kept.
import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, existsSync } from "node:fs";
import { load } from "js-yaml";

const root = new URL("../../", import.meta.url);
const yaml = (path) => load(readFileSync(new URL(path, root), "utf8"));
const languages = yaml("_data/languages.yml");
const english = yaml("_data/i18n/en.yml");

function faults(en, other, path) {
  if (Array.isArray(en)) return !Array.isArray(other) || en.length !== other.length ? [`${path}: list length`] : en.flatMap((v, i) => faults(v, other[i], `${path}[${i}]`));
  if (en && typeof en === "object") {
    if (!other || typeof other !== "object") return [`${path}: not a map`];
    return [...Object.keys(en).flatMap((k) => (k in other ? faults(en[k], other[k], `${path}.${k}`) : [`${path}.${k}: missing`])), ...Object.keys(other).filter((k) => !(k in en)).map((k) => `${path}.${k}: extra`)];
  }
  if (typeof en !== "string") return [];
  if (typeof other !== "string" || !other.trim()) return [`${path}: empty`];
  const marks = (s) => [...new Set(s.match(/\{[a-z_]+\}/g) ?? [])].sort().join(" ");
  return [marks(en) !== marks(other) && !marks(en).split(" ").filter(Boolean).every((m) => other.includes(m)) && `${path}: lost a placeholder`, ...marks(other).split(" ").filter((m) => m && !/^\{(app|price|developer|support_url)\}$/.test(m) && !en.includes(m)).map((m) => `${path}: unknown ${m}`)].filter(Boolean);
}

for (const file of readdirSync(new URL("_data/i18n/", root)).filter((f) => f !== "en.yml")) {
  test(`${file} matches English`, () => assert.deepEqual(faults(english, yaml(`_data/i18n/${file}`), ""), []));
}
test("every language listed has its text, and every text is listed", () => {
  assert.deepEqual(readdirSync(new URL("_data/i18n/", root)).map((f) => f.replace(".yml", "")).sort(), languages.map((l) => l.code).sort());
});
test("every language has the same pages as English", () => {
  const list = (dir) => readdirSync(new URL(dir, root), { withFileTypes: true }).filter((d) => d.isDirectory() && existsSync(new URL(`${dir}${d.name}/index.html`, root))).map((d) => d.name);
  const slugs = languages.map((l) => l.slug).filter(Boolean);
  const wanted = list("./").filter((d) => !slugs.includes(d) && !d.startsWith("_")).sort();
  for (const slug of slugs) assert.deepEqual(list(`${slug}/`).sort(), wanted, slug);
});

test("someone else's trademark stays out, in every script", () => {
  const banned = /putt[\s-]*putt|ፓት ፓት|بوت بوت|পাট পাট|پات پات|પટ પટ|פאט פאט|पट पट|ಪಟ್ ಪಟ್|പട്ട് പട്ട്|ਪੱਟ ਪੱਟ|புட் புட்|పట్ పట్|พัตต์พัตต์|پٹ پٹ/i;
  for (const l of languages) assert.ok(!banned.test(readFileSync(new URL(`_data/i18n/${l.code}.yml`, root), "utf8")), l.code);
});
