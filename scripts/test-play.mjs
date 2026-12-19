// End-to-end test of the web scorer (join/ + assets/js/play.js) against a real local relay.
//
//   node scripts/test-play.mjs
//
// It builds the site pointed at a local relay, runs the relay with `wrangler dev` from the
// app repo (RELAY_DIR, default ../sunnyputt/relay), and plays a shared game in two browsers
// plus a "phone" that talks to the relay directly, the way the apps do. Needs Jekyll,
// Node 22+ and Playwright's Chromium. Pass RELAY=http://host:port to use a relay that is
// already running instead.
import { spawn, execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { readFileSync, writeFileSync, mkdtempSync, existsSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, extname } from "node:path";
import { createRequire } from "node:module";
import assert from "node:assert/strict";
import { greenTextProblems } from "./green-text.mjs";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");

const site = resolve(new URL("..", import.meta.url).pathname);
const relayDir = resolve(site, process.env.RELAY_DIR ?? "../sunnyputt/relay");
const fixture = JSON.parse(readFileSync(join(relayDir, "../Packages/GolfKit/Tests/GolfKitTests/Fixtures/merge.json"), "utf8")).a;
const children = [];
// Each child runs in its own process group so wrangler's workerd goes with it.
const cleanup = () => children.forEach((c) => { try { process.kill(-c.pid, "SIGTERM"); } catch {} });
process.on("exit", cleanup);
process.on("SIGINT", () => process.exit(130));

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(what, fn, ms = 6000) {
  const end = Date.now() + ms;
  let last;
  while (Date.now() < end) {
    try { last = await fn(); if (last) return last; } catch (e) { last = e; }
    await wait(100);
  }
  throw new Error(`timed out waiting for ${what} (last: ${last})`);
}

// ---- The site, pointed at the relay ----
const freePort = () => new Promise((r) => { const s = createServer().listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => r(port)); }); });
const relayPort = await freePort();
const relay = process.env.RELAY ?? `http://127.0.0.1:${relayPort}`;
const out = mkdtempSync(join(tmpdir(), "sp-site-"));
const cfg = join(out, "_config.test.yml");
writeFileSync(cfg, `relay: ${relay}\nurl: http://127.0.0.1\n`);
execFileSync("jekyll", ["build", "-q", "-s", site, "-d", join(out, "_site"), "--config", `${join(site, "_config.yml")},${cfg}`],
  { stdio: "inherit", env: { ...process.env, JEKYLL_NO_BUNDLER_REQUIRE: "true" } });
const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".png": "image/png", ".svg": "image/svg+xml", ".json": "application/json" };
const server = createServer((req, res) => {
  let p = join(out, "_site", decodeURIComponent(new URL(req.url, "http://x").pathname));
  if (existsSync(p) && statSync(p).isDirectory()) p = join(p, "index.html");
  if (!existsSync(p)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { "content-type": types[extname(p)] ?? "application/octet-stream" });
  res.end(readFileSync(p));
}).listen(0, "127.0.0.1");
await new Promise((r) => server.once("listening", r));
const web = `http://127.0.0.1:${server.address().port}`;

// ---- The relay ----
// The relay only answers browsers from the site's origin, so it's told the local one.
if (!process.env.RELAY) {
  const wr = spawn("npx", ["wrangler", "dev", "--port", String(relayPort), "--ip", "127.0.0.1", "--persist-to", mkdtempSync(join(tmpdir(), "sp-relay-")), "--var", `SITE_ORIGIN:${web}`],
    { cwd: relayDir, detached: true, stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, WRANGLER_SEND_METRICS: "false" } });
  children.push(wr);
  await until("the relay to start", async () => (await fetch(`${relay}/health`)).ok, 60000);
}

// ---- Helpers ----
const ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
const newCode = () => Array.from({ length: 6 }, () => ALPHABET[Math.floor(Math.random() * ALPHABET.length)]).join("");
const DAD = "00000000-0000-0000-0000-000000000001";
const MUM = "00000000-0000-0000-0000-000000000002";
const getDoc = async (code) => (await fetch(`${relay}/v1/games/${code}`, { cache: "no-store" })).json();
// `key` makes the creator the game's host, as the apps do now; without one the game is
// open to everyone, like games from app versions before hosts and co-hosts.
const HOST_KEY = "host-key-for-the-e2e-tests";
async function host(code, edit = (d) => d, key = null) {
  const doc = edit(structuredClone({ ...fixture, code, id: crypto.randomUUID() }));
  const headers = { "content-type": "application/json", ...(key ? { "x-sunny-key": key } : {}) };
  const r = await fetch(`${relay}/v1/games/${code}`, { method: "PUT", body: JSON.stringify(doc), headers });
  assert.equal(r.status, 201, "game created");
  return doc;
}
// A phone: changes go over the same WebSocket the apps use.
async function phone(code, key = null) {
  const ws = new WebSocket(`${relay.replace("http", "ws")}/v1/games/${code}/ws`);
  let doc;
  ws.addEventListener("message", (e) => { const m = JSON.parse(String(e.data)); if (m.type === "doc") doc = m.doc; });
  await new Promise((r) => ws.addEventListener("open", r));
  if (key) ws.send(JSON.stringify({ type: "hello", key }));
  await until("the phone's first copy", () => doc);
  return {
    get doc() { return doc; },
    set(key, value) {
      const next = structuredClone(doc);
      const [f, sub] = key.split(".");
      const prev = sub ? next[f][sub] : next[f];
      // Like the apps: a write always beats the one it replaces, even if this clock is behind.
      const reg = { value, stamp: { time: Math.max(Date.now(), (prev?.stamp.time ?? 0) + 1), device: "phone" } };
      if (sub) next[f][sub] = reg; else next[f] = reg;
      ws.send(JSON.stringify({ type: "doc", doc: next }));
    },
    close() { ws.close(); },
  };
}
const browser = await chromium.launch();
// A friend opens the invite, taps Play and says who they are: a player's name, a new
// name to add, or nobody (just keeping score).
async function friend(code, as = null) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  // Keep a handle on the page's sockets so a test can drop them like a dead spot would.
  await ctx.addInitScript(() => {
    const Native = window.WebSocket;
    window.__sockets = [];
    window.WebSocket = class extends Native { constructor(...args) { super(...args); window.__sockets.push(this); } };
  });
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("requestfailed", (r) => errors.push(`${r.url()} ${r.failure()?.errorText}`));
  page.on("response", (r) => { if (r.url().startsWith(relay) && r.status() >= 400) errors.push(`${r.url()} ${r.status()}`); });
  await page.goto(`${web}/join/?c=${code}`);
  await page.click("[data-start]");
  await page.waitForSelector('[data-screen="who"]:not([hidden]), [data-screen="error"]:not([hidden])', { timeout: 15000 });
  if (await page.locator('[data-screen="error"]').isVisible())
    throw new Error(`join failed: ${await page.locator("[data-error]").textContent()} ${errors.join(" ")}`);
  await pickAs(page, as);
  return { ctx, page, errors };
}
async function pickAs(page, as) {
  const existing = as && page.locator("[data-pick] button", { hasText: as });
  if (!as) await page.click("[data-watch]");
  else if (await existing.count()) await existing.click();
  else { await page.fill("[data-add-name]", as); await page.click("[data-add]"); }
  await page.waitForSelector('[data-screen="scorer"]:not([hidden])');
}
const row = (page, name) => page.locator(".prow", { has: page.locator(".prow__name", { hasText: name }) });
const shown = (page, name) => row(page, name).locator(".prow__score").textContent();
const hole = (page) => page.locator("[data-hole]").textContent();

let passed = 0;
async function check(name, fn) {
  try { await fn(); passed++; console.log(`  ok  ${name}`); }
  catch (e) { console.error(`  FAIL ${name}\n       ${e.message}`); process.exitCode = 1; }
}

console.log(`web scorer e2e (relay ${relay})`);

await check("an unknown code shows a friendly error, not a broken page", async () => {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await page.goto(`${web}/join/?c=${newCode()}`);
  await page.waitForSelector('[data-screen="error"]:not([hidden])');
  assert.ok((await page.locator("[data-error]").textContent()).trim().length > 0);
  await ctx.close();
});

await check("two browsers and a phone see each other's scores live", async () => {
  const code = newCode();
  await host(code);
  const a = await friend(code), b = await friend(code);
  const p = await phone(code);
  assert.equal(await hole(a.page), "2", "opens on the host's current hole");
  for (let i = 0; i < 3; i++) await row(a.page, "Dad").locator("[data-plus]").click();
  await until("B to see Dad's 3", async () => (await shown(b.page, "Dad")) === "3");
  await until("the relay to store it", async () => (await getDoc(code)).strokes[`${DAD}#2`]?.value === 3);
  await until("the phone to hear it", () => p.doc.strokes[`${DAD}#2`]?.value === 3);
  p.set(`strokes.${MUM}#2`, 5);
  await until("both browsers to see the phone's 5", async () => (await shown(a.page, "Mum")) === "5" && (await shown(b.page, "Mum")) === "5");
  assert.deepEqual([...a.errors, ...b.errors], []);
  p.close(); await a.ctx.close(); await b.ctx.close();
});

await check("a clash on the same score settles to one value everywhere", async () => {
  const code = newCode();
  await host(code);
  const a = await friend(code), b = await friend(code);
  await Promise.all([
    row(a.page, "Mum").locator("[data-plus]").click(),
    row(b.page, "Mum").locator("[data-plus]").click(),
    row(b.page, "Mum").locator("[data-plus]").click(),
  ]);
  await wait(1500);
  const stored = (await getDoc(code)).strokes[`${MUM}#2`]?.value;
  assert.ok(stored >= 1, "something was stored");
  await until("both to agree with the relay", async () => (await shown(a.page, "Mum")) === String(stored) && (await shown(b.page, "Mum")) === String(stored));
  await a.ctx.close(); await b.ctx.close();
});

await check("scores made offline arrive after reconnecting, and survive a reload", async () => {
  const code = newCode();
  await host(code);
  const a = await friend(code);
  const p = await phone(code);
  await a.page.click("[data-next]"); await a.page.click("[data-prev]"); // the friend has moved around
  // A dead spot: no network, and the open socket drops.
  await a.ctx.setOffline(true);
  await a.page.evaluate(() => window.__sockets.forEach((ws) => ws.close()));
  await until("the page to notice", async () => (await a.page.evaluate(() => window.__sockets.every((ws) => ws.readyState >= 2))));
  for (let i = 0; i < 2; i++) await row(a.page, "Dad").locator("[data-plus]").click();
  p.set(`strokes.${MUM}#2`, 4);
  await wait(500);
  assert.equal((await getDoc(code)).strokes[`${DAD}#2`], undefined, "nothing reached the relay while offline");
  await a.ctx.setOffline(false);
  await a.page.evaluate(() => window.dispatchEvent(new Event("online")));
  await until("the offline score to reach the relay", async () => (await getDoc(code)).strokes[`${DAD}#2`]?.value === 2, 15000);
  await until("the browser to pick up the phone's score", async () => (await shown(a.page, "Mum")) === "4");
  // A returning friend goes straight back to the scorer, no button to press and no "who are you?".
  await a.page.reload();
  await a.page.waitForSelector('[data-screen="scorer"]:not([hidden])');
  assert.equal(await hole(a.page), "2", "back on the same hole after a reload");
  assert.equal(await shown(a.page, "Dad"), "2", "kept through a reload");
  p.close(); await a.ctx.close();
});

await check("the stroke cap shows as 9+ and stops the plus button", async () => {
  const code = newCode();
  await host(code);
  const a = await friend(code);
  const plus = row(a.page, "Dad").locator("[data-plus]");
  for (let i = 0; i < 9; i++) await plus.click();
  assert.equal(await shown(a.page, "Dad"), "9+");
  assert.ok(await plus.isDisabled(), "plus is disabled at the cap");
  await a.ctx.close();
});

await check("handicap strokes come off the total, never below 1 a hole", async () => {
  const code = newCode();
  await host(code, (d) => { d.players[DAD].value.handicap = 2; return d; });
  const a = await friend(code);
  // Hole 1 already has Dad 3 and Mum 4 in the fixture; Dad's counts as 3 - 2 = 1.
  await a.page.click("[data-show-results]");
  await a.page.waitForSelector('[data-screen="results"]:not([hidden])');
  const totals = await a.page.locator("[data-table] li").evaluateAll((lis) => lis.map((li) => [li.querySelector(".nm").textContent, li.querySelector("b span").textContent]));
  assert.deepEqual(Object.fromEntries(totals), { Dad: "1", Mum: "4" });
  await a.ctx.close();
});

await check("when the host finishes, every browser shows the winner", async () => {
  const code = newCode();
  await host(code);
  const a = await friend(code), b = await friend(code);
  const p = await phone(code);
  p.set("finishedAt", Date.now());
  for (const f of [a, b]) {
    await f.page.waitForSelector('[data-screen="results"]:not([hidden])', { timeout: 6000 });
    assert.match(await f.page.locator("[data-winner]").textContent(), /Dad/);
  }
  p.close(); await a.ctx.close(); await b.ctx.close();
});

await check("the invite says whose game it is, and the code copies", async () => {
  const code = newCode();
  await host(code);
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, permissions: ["clipboard-read", "clipboard-write"] });
  const page = await ctx.newPage();
  await page.goto(`${web}/join/?c=${code}`);
  await until("the game details", async () => (await page.locator("[data-invite-game]").textContent()) === "Pier");
  assert.match(await page.locator("[data-invite-meta]").textContent(), /9 holes · With Dad and Mum/);
  assert.ok(await page.locator("[data-start]").isVisible(), "Play in your browser is on show");
  assert.ok(await page.locator("[data-apps]").isVisible(), "the app is offered too");
  await page.click("[data-copy]");
  await until("the copied note", async () => (await page.locator("[data-copied]").textContent()).length > 0);
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), code);
  await ctx.close();
});

await check("a link with the share message glued onto the code still opens the game", async () => {
  // As shared from Sunny Putt 1.0 on iPhone: "?c=CODE Join our mini golf game on Sunny Putt".
  const code = newCode();
  await host(code);
  for (const tail of [" Join our mini golf game on Sunny Putt", "%0AJoin our mini golf game", ""]) {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const page = await ctx.newPage();
    const glued = tail ? `${code}${tail.startsWith("%") ? tail : encodeURIComponent(tail)}` : `${code.slice(0, 3).toLowerCase()}-${code.slice(3)}`;
    await page.goto(`${web}/join/?c=${glued}`);
    await until("the game details", async () => (await page.locator("[data-invite-game]").textContent()) === "Pier");
    assert.equal(await page.locator("b[data-code]").textContent(), `${code.slice(0, 3)} ${code.slice(3)}`);
    assert.equal(new URL(page.url()).searchParams.get("c"), code, "the address bar is tidied to just the code");
    await ctx.close();
  }
});

await check("a link without a code explains what to do", async () => {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await page.goto(`${web}/join/`);
  await page.waitForSelector('[data-screen="nocode"]:not([hidden])');
  assert.ok(await page.locator("[data-apps]").isVisible());
  assert.ok(!(await page.locator("[data-copy]").isVisible()), "no code to copy");
  await ctx.close();
});

await check("a friend adds themselves, and the phone and other browsers see them", async () => {
  const code = newCode();
  await host(code);
  const p = await phone(code);
  const a = await friend(code, "Gran");
  assert.equal(await a.page.locator(".prow.is-me .prow__name").textContent(), "Gran");
  const gran = await until("the phone to see Gran", () => Object.values(p.doc.players).map((r) => r.value).find((v) => v?.name === "Gran"));
  assert.match(gran.id, /^[0-9A-F-]{36}$/, "an upper-case UUID, as the apps write");
  assert.equal(gran.colorIndex, 2, "the first free colour");
  assert.equal(gran.handicap, 0);
  assert.deepEqual(p.doc.order.value.slice(-1), [gran.id], "appended to the order");
  await row(a.page, "Gran").locator("[data-plus]").click();
  await until("the phone to see Gran's score", () => p.doc.strokes[`${gran.id}#2`]?.value === 1);
  // Gran is A's now: B sees her taken, and nobody was added twice.
  const b = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const bp = await b.newPage();
  await bp.goto(`${web}/join/?c=${code}`);
  await bp.click("[data-start]");
  await bp.waitForSelector('[data-screen="who"]:not([hidden])');
  await until("Gran to show as taken", async () => await bp.locator("[data-pick] button", { hasText: "Gran" }).isDisabled());
  assert.equal(await bp.locator("[data-pick] button").count(), 3);
  p.close(); await a.ctx.close(); await b.close();
});

await check("typing a name that's already playing asks first, with Cancel and Yes", async () => {
  const code = newCode();
  await host(code);
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await ctx.newPage();
  await page.goto(`${web}/join/?c=${code}`);
  await page.click("[data-start]");
  await page.waitForSelector('[data-screen="who"]:not([hidden])');
  await page.fill("[data-add-name]", " mum ");
  await page.click("[data-add]");
  await page.waitForSelector("dialog[open]");
  assert.match(await page.locator("[data-same-title]").textContent(), /Mum/);
  await page.click('dialog button[value="cancel"]');
  assert.ok(await page.locator('[data-screen="who"]').isVisible(), "Cancel stays on the picker");
  await page.click("[data-add]");
  await page.click('dialog button[value="yes"]');
  await page.waitForSelector('[data-screen="scorer"]:not([hidden])');
  assert.equal(await page.locator(".prow.is-me .prow__name").textContent(), "Mum");
  assert.equal(Object.keys((await getDoc(code)).players).length, 2, "nobody was added");
  // Change goes back to the picker.
  await page.click("[data-change]");
  await page.waitForSelector('[data-screen="who"]:not([hidden])');
  await ctx.close();
});

await check("a full game offers no Add me", async () => {
  const code = newCode();
  await host(code, (d) => {
    for (let i = 3; i <= 6; i++) {
      const id = `00000000-0000-0000-0000-00000000000${i}`;
      d.players[id] = { stamp: d.order.stamp, value: { colorIndex: i - 1, handicap: 0, id, name: `P${i}` } };
      d.order.value.push(id);
    }
    return d;
  });
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await page.goto(`${web}/join/?c=${code}`);
  await page.click("[data-start]");
  await page.waitForSelector('[data-screen="who"]:not([hidden])');
  assert.equal(await page.locator("[data-pick] button").count(), 6);
  assert.ok(!(await page.locator("[data-add-form]").isVisible()) && (await page.locator("[data-full]").isVisible()));
  await ctx.close();
});

await check("a friend keeps only their own score, and can't take someone else's player", async () => {
  const code = newCode();
  await host(code, (d) => d, HOST_KEY);
  const p = await phone(code, HOST_KEY);
  const a = await friend(code, "Mum");
  await until("the relay to confirm Mum is A's", async () => (await a.page.locator('[data-people]').isVisible()));
  assert.ok(await row(a.page, "Mum").locator("[data-plus]").isEnabled(), "her own steppers work");
  assert.ok(!(await row(a.page, "Dad").locator("[data-plus]").isVisible()), "Dad's steppers rest");
  assert.match(await a.page.locator("[data-people]").textContent(), /Host/);
  await row(a.page, "Mum").locator("[data-plus]").click();
  await until("the host's phone to see Mum's 1", () => p.doc.strokes[`${MUM}#2`]?.value === 1);
  // Even a browser that tries, writing Dad's score into its copy, can't change it.
  await a.page.evaluate((dad) => {
    const ws = window.__sockets.at(-1);
    const doc = JSON.parse(localStorage.getItem(Object.keys(localStorage).find((k) => /^sunnyputt\.game\.[A-Z0-9]{6}$/.test(k))));
    doc.strokes[`${dad}#2`] = { value: 1, stamp: { time: Date.now() + 1000, device: "sneaky" } };
    ws.send(JSON.stringify({ type: "doc", doc }));
  }, DAD);
  await wait(800);
  assert.equal((await getDoc(code)).strokes[`${DAD}#2`], undefined, "the relay refused Dad's score");
  assert.equal(await shown(a.page, "Dad"), "–", "and A's page put it back");
  // B can't be Mum too.
  const b = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const bp = await b.newPage();
  await bp.goto(`${web}/join/?c=${code}`);
  await bp.click("[data-start]");
  await bp.waitForSelector('[data-screen="who"]:not([hidden])');
  await until("Mum to show as taken", async () => await bp.locator("[data-pick] button", { hasText: "Mum" }).isDisabled());
  assert.match(await bp.locator("[data-watch]").textContent(), /watching/);
  assert.deepEqual(a.errors, []);
  p.close(); await a.ctx.close(); await b.close();
});

await check("a pick survives a reload, until the host lets someone else score that player", async () => {
  const code = newCode();
  await host(code, (d) => d, HOST_KEY);
  const a = await friend(code, "Mum");
  await until("Mum to be A's", async () => (await a.page.locator('[data-people]').isVisible()));
  await a.page.reload();
  await a.page.waitForSelector('[data-screen="scorer"]:not([hidden])');
  await until("still Mum after a reload", async () => (await row(a.page, "Mum").locator("[data-plus]").isEnabled()) && (await a.page.locator(".prow.is-me .prow__name").textContent()) === "Mum");
  const r = await fetch(`${relay}/v1/games/${code}/room`, { method: "POST", body: JSON.stringify({ type: "release", player: MUM }), headers: { "content-type": "application/json", "x-sunny-key": HOST_KEY } });
  assert.equal(r.status, 200);
  await a.page.waitForSelector('[data-screen="who"]:not([hidden])', { timeout: 6000 });
  await a.ctx.close();
});

await check("a pick freed while looking at the standings asks again on the way back", async () => {
  const code = newCode();
  await host(code, (d) => d, HOST_KEY);
  const a = await friend(code, "Mum");
  await until("Mum to be A's", async () => (await a.page.locator('[data-people]').isVisible()));
  await a.page.click("[data-show-results]");
  const r = await fetch(`${relay}/v1/games/${code}/room`, { method: "POST", body: JSON.stringify({ type: "release", player: MUM }), headers: { "content-type": "application/json", "x-sunny-key": HOST_KEY } });
  assert.equal(r.status, 200);
  await a.page.click("[data-back]");
  await a.page.waitForSelector('[data-screen="who"]:not([hidden])', { timeout: 6000 });
  await a.page.reload();
  await a.page.waitForSelector('[data-screen="who"]:not([hidden])', { timeout: 15000 });
  await a.ctx.close();
});
await check("switching to watching while offline frees the pick once back online", async () => {
  const code = newCode();
  await host(code, (d) => d, HOST_KEY);
  const a = await friend(code, "Mum");
  await until("Mum to be A's", async () => (await a.page.locator('[data-people]').isVisible()));
  await a.ctx.setOffline(true);
  await a.page.evaluate(() => window.__sockets.forEach((ws) => ws.close()));
  await until("the page to notice", async () => (await a.page.evaluate(() => window.__sockets.every((ws) => ws.readyState >= 2))));
  await a.page.click("[data-change]");
  await pickAs(a.page, null);
  await a.ctx.setOffline(false);
  await a.page.evaluate(() => window.dispatchEvent(new Event("online")));
  const claimed = async () => (await (await fetch(`${relay}/v1/games/${code}/room`, { headers: { "x-sunny-key": HOST_KEY } })).json()).people.some((x) => x.player === MUM);
  await until("the relay to free Mum", async () => !(await claimed()), 15000);
  const b = await friend(code, "Mum");
  assert.ok(await row(b.page, "Mum").locator("[data-plus]").isEnabled(), "Mum is free for someone else");
  assert.equal(await b.page.locator(".prow.is-me .prow__name").textContent(), "Mum");
  // Who's here says who is online in words too, not only with the dot's colour.
  assert.match(await b.page.locator(".people__chip").first().textContent(), /Online|Offline/);
  await a.ctx.close(); await b.ctx.close();
});
async function dropOffline(f) {
  await f.ctx.setOffline(true);
  await f.page.evaluate(() => window.__sockets.forEach((ws) => ws.close()));
  await until("the page to notice", async () => (await f.page.evaluate(() => window.__sockets.every((ws) => ws.readyState >= 2))));
}
async function backOnline(f) {
  await f.ctx.setOffline(false);
  await f.page.evaluate(() => window.dispatchEvent(new Event("online")));
}
const release = (code, player) => fetch(`${relay}/v1/games/${code}/room`, { method: "POST", body: JSON.stringify({ type: "release", player }), headers: { "content-type": "application/json", "x-sunny-key": HOST_KEY } });
await check("a pick the host frees while a friend is offline stays free when they're back", async () => {
  const code = newCode();
  await host(code, (d) => d, HOST_KEY);
  const a = await friend(code, "Mum");
  await until("Mum to be A's", async () => (await a.page.locator('[data-people]').isVisible()));
  await dropOffline(a);
  assert.equal((await release(code, MUM)).status, 200);
  await backOnline(a);
  await a.page.waitForSelector('[data-screen="who"]:not([hidden])', { timeout: 15000 });
  await a.ctx.close();
});
await check("switching player offline: the new player's scores land once back", async () => {
  const code = newCode();
  await host(code, (d) => d, HOST_KEY);
  const a = await friend(code, "Mum");
  await until("Mum to be A's", async () => (await a.page.locator('[data-people]').isVisible()));
  await dropOffline(a);
  await a.page.click("[data-change]");
  await pickAs(a.page, "Dad");
  await row(a.page, "Dad").locator("[data-plus]").click();
  await backOnline(a);
  await until("Dad's offline score to reach the relay", async () => Object.entries((await getDoc(code)).strokes).some(([k, v]) => k.startsWith(DAD) && v.stamp.device.startsWith("web-")), 15000);
  await a.ctx.close();
});
await check("Mum's offline scores still land when she switches to watching before reconnecting", async () => {
  const code = newCode();
  await host(code, (d) => d, HOST_KEY);
  const a = await friend(code, "Mum");
  await until("Mum to be A's", async () => (await a.page.locator('[data-people]').isVisible()));
  await dropOffline(a);
  await row(a.page, "Mum").locator("[data-plus]").click();
  await a.page.click("[data-change]");
  await pickAs(a.page, null);
  await backOnline(a);
  await until("Mum's offline score to reach the relay", async () => Object.entries((await getDoc(code)).strokes).some(([k, v]) => k.startsWith(MUM) && v.stamp.device.startsWith("web-")), 15000);
  const claimed = async () => (await (await fetch(`${relay}/v1/games/${code}/room`, { headers: { "x-sunny-key": HOST_KEY } })).json()).people.some((x) => x.player === MUM);
  await until("Mum to be free", async () => !(await claimed()));
  await a.ctx.close();
});
await check("a pick someone else took meanwhile is refused, and its offline scores are undone", async () => {
  const code = newCode();
  await host(code, (d) => d, HOST_KEY);
  const a = await friend(code, "Mum");
  await until("Mum to be A's", async () => (await a.page.locator('[data-people]').isVisible()));
  await dropOffline(a);
  await a.page.click("[data-change]");
  await pickAs(a.page, "Dad");
  const before = await shown(a.page, "Dad");
  await row(a.page, "Dad").locator("[data-plus]").click();
  const b = await friend(code, "Dad");
  await backOnline(a);
  await a.page.waitForSelector('[data-screen="who"]:not([hidden])', { timeout: 15000 });
  assert.match(await a.page.locator("[data-who-note]").textContent(), /Dad/, "says Dad was taken");
  await a.page.click("[data-watch]");
  await until("A's Dad score to be undone", async () => (await shown(a.page, "Dad")) === before);
  assert.ok(!Object.entries((await getDoc(code)).strokes).some(([k, v]) => k.startsWith(DAD) && v.stamp.device.startsWith("web-")), "the relay never took A's Dad score");
  await a.ctx.close(); await b.ctx.close();
});
await check("a friend scoring Mum can still Add me under a new name", async () => {
  const code = newCode();
  await host(code, (d) => d, HOST_KEY);
  const a = await friend(code, "Mum");
  await until("Mum to be A's", async () => (await a.page.locator('[data-people]').isVisible()));
  await a.page.click("[data-change]");
  await pickAs(a.page, "Gran");
  await until("Gran to be in the game", async () => Object.values((await getDoc(code)).players).some((p) => p.value?.name === "Gran"), 8000);
  await until("Gran to be A's", async () => (await a.page.locator(".prow.is-me .prow__name").textContent()) === "Gran" && (await row(a.page, "Gran").locator("[data-plus]").isEnabled()));
  const b = await friend(code, "Mum");
  assert.equal(await b.page.locator(".prow.is-me .prow__name").textContent(), "Mum", "Mum is free again");
  await a.ctx.close(); await b.ctx.close();
});
await check("a friend who isn't on the card adds themselves and keeps their own score", async () => {
  const code = newCode();
  await host(code, (d) => d, HOST_KEY);
  const a = await friend(code, "Gran");
  const gran = await until("Gran on the relay", async () => Object.values((await getDoc(code)).players).map((r) => r.value).find((v) => v?.name === "Gran"));
  assert.equal((await getDoc(code)).order.value.at(-1), gran.id, "the relay put her last in the order");
  await until("Gran to be A's", async () => (await row(a.page, "Gran").locator("[data-plus]").isEnabled()) && !(await row(a.page, "Dad").locator("[data-plus]").isVisible()));
  await row(a.page, "Gran").locator("[data-plus]").click();
  await until("Gran's score on the relay", async () => (await getDoc(code)).strokes[`${gran.id}#2`]?.value === 1);
  assert.deepEqual(a.errors, []);
  await a.ctx.close();
});

await check("when the host lets friends edit everyone's scores, they can", async () => {
  const code = newCode();
  await host(code, (d) => ({ ...d, coHosts: { value: true, stamp: d.order.stamp } }), HOST_KEY);
  const a = await friend(code, "Mum");
  await until("A to be a co-host", async () => /Co-host/.test(await a.page.locator("[data-people]").textContent()));
  await row(a.page, "Dad").locator("[data-plus]").click();
  await until("the relay to keep Dad's score from a co-host", async () => (await getDoc(code)).strokes[`${DAD}#2`]?.value === 1);
  await a.ctx.close();
});

await check("text on the turf green is black everywhere: home, invite, Who are you, scorer, results", async () => {
  const code = newCode();
  await host(code, (d) => d, HOST_KEY);
  const problems = [];
  const look = async (page, where) => problems.push(...(await greenTextProblems(page)).map((p) => `${where}: ${p}`));
  for (const width of [390, 1280]) {
    const ctx = await browser.newContext({ viewport: { width, height: 900 } });
    const page = await ctx.newPage();
    await page.goto(`${web}/`);
    await page.evaluate(() => document.querySelectorAll(".reveal").forEach((e) => e.classList.add("is-in")));
    await look(page, `home ${width}px`);
    await ctx.close();
  }
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await ctx.newPage();
  await page.goto(`${web}/join/?c=${code}`);
  await page.waitForSelector('[data-screen="start"]:not([hidden])');
  await look(page, "invite");
  await page.click("[data-start]");
  await page.waitForSelector('[data-screen="who"]:not([hidden])', { timeout: 15000 });
  await look(page, "Who are you");
  await pickAs(page, "Mum");
  await row(page, "Mum").locator("[data-plus]").click();
  await look(page, "scorer");
  await page.click("[data-show-results]");
  await page.waitForSelector('[data-screen="results"]:not([hidden])');
  await look(page, "results");
  assert.deepEqual(problems, []);
  // And the check itself notices white on turf.
  await page.evaluate(() => { const d = document.createElement("p"); d.textContent = "White on green"; d.style.cssText = "background: var(--turf); color: #fff"; document.body.prepend(d); });
  assert.equal((await greenTextProblems(page)).length, 1, "the green check catches white text");
  await ctx.close();
});

await browser.close();
server.close();
console.log(`${passed} passed${process.exitCode ? ", some FAILED" : ""}`);
cleanup();
process.exit(process.exitCode ?? 0);
