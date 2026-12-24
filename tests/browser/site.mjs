// What every browser test shares: the built site (_site) served at its real address, everything outside it stood in
// for, so no test touches a live service, and a check after each test that nothing went wrong unseen.
import { test as base, expect } from "@playwright/test";
import { existsSync, readFileSync, statSync } from "node:fs";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { RealRelay, StubRelay, RELAY } from "./relay.mjs";

export { expect };
export const ORIGIN = "https://sunnyputt.wwarby.com";
export const LIVE = !!process.env.LIVE;
const BUILT = fileURLToPath(new URL("../../_site/", import.meta.url));
const TYPES = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".json": "application/json", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png",
  ".webp": "image/webp", ".avif": "image/avif", ".jpg": "image/jpeg", ".ico": "image/x-icon", ".woff2": "font/woff2", ".xml": "application/xml", ".txt": "text/plain", ".pdf": "application/pdf",
};

/** Every page a visitor can reach, from the sitemap, plus the invite pages, which search engines aren't told about. */
export function pages() {
  const listed = [...readFileSync(join(BUILT, "sitemap.xml"), "utf8").matchAll(/<loc>(.*?)<\/loc>/g)].map((m) => new URL(m[1]).pathname);
  const joins = listed.filter((p) => p.endsWith("/support/")).map((p) => p.replace("support/", "join/"));
  return [...listed, ...joins];
}

// As GitHub Pages serves it: /join goes to /join/, folders by their index.html, and 404.html for anything missing.
function serve(route) {
  const url = new URL(route.request().url()), path = decodeURIComponent(url.pathname);
  let file = normalize(join(BUILT, path));
  if (!file.startsWith(BUILT)) return route.abort();
  if (existsSync(file) && statSync(file).isDirectory()) file = join(file, "index.html");
  const found = existsSync(file);
  if (!found) file = join(BUILT, "404.html");
  return route.fulfill({ status: found ? 200 : 404, contentType: TYPES[extname(file)] ?? "application/octet-stream", body: readFileSync(file) });
}

/** Watches a page for script errors, console errors and missing files; `site.problems` must be empty at the end. */
export function watch(page, problems) {
  page.on("pageerror", (e) => problems.push(`script error: ${e.message}`));
  page.on("console", (m) => {
    // Loading failures are reported in more detail below. 2152398850 is Firefox giving up on a font as the page changes.
    if (m.type() === "error" && !/Failed to load resource|due to access control checks|status=2152398850|CORS request did not succeed|WebSocket connection to/.test(m.text())) problems.push(`console: ${m.text()}`);
  });
  page.on("response", (r) => { if (r.url().startsWith(ORIGIN) && r.status() >= 400) problems.push(`${r.status()} ${r.url()}`); });
  page.on("requestfailed", (r) => {
    const why = r.failure()?.errorText ?? "";
    if (r.url().startsWith(ORIGIN) && !/ERR_ABORTED|NS_BINDING_ABORTED|cancell?ed/i.test(why)) problems.push(`${why} ${r.url()}`);
  });
}

export const test = base.extend({
  relay: async ({}, use) => use(process.env.RELAY_DIR ? new RealRelay() : new StubRelay()),
  /** Serves the site to a browser context; `site.open(options)` makes another visitor's browser. */
  site: [async ({ browser, context, page, relay, contextOptions }, use, info) => {
    const site = { problems: [], strangers: [], support: [], usage: [] }, extra = [];
    site.supportAnswer = { status: 200, body: '{"ok":true}' };
    site.prepare = async (context) => {
      await context.route("**/*", (route) => {
        const url = new URL(route.request().url());
        if (url.origin === ORIGIN) return LIVE ? route.continue() : serve(route);
        if (["blob:", "data:"].includes(url.protocol)) return route.continue();
        if (url.href === "https://i.wwarby.com/s.js") {
          return route.fulfill({ contentType: "text/javascript", body: "(function(){var out=false;window.__usage=[];window.usage={track:function(n,p){window.__usage.push([n,p])},isOptedOut:function(){return out},report:function(){}};document.addEventListener('click',function(e){if(e.target.closest('[data-analytics-opt-out]'))out=true;if(e.target.closest('[data-analytics-opt-in]'))out=false})})()" });
        }
        if (url.href === `${RELAY}/v1/support`) {
          const cors = { "access-control-allow-origin": ORIGIN, "access-control-allow-headers": "content-type" };
          if (route.request().method() === "OPTIONS") return route.fulfill({ status: 204, headers: cors });
          site.support.push(route.request().postDataJSON());
          if (site.supportAnswer === "offline") return route.abort("internetdisconnected");
          if (site.supportAnswer === "silent") return;
          return route.fulfill({ ...site.supportAnswer, contentType: "application/json", headers: cors });
        }
        site.strangers.push(url.href);
        return route.abort();
      });
      context.on("page", (p) => watch(p, site.problems));
      return LIVE ? null : relay.serve(context);
    };
    site.open = async (options = {}) => {
      const { defaultBrowserType, ...use } = info.project.use;
      const context = await browser.newContext({ ...use, ...options });
      extra.push(context);
      const signal = await site.prepare(context);
      return { context, signal, page: await context.newPage() };
    };
    watch(page, site.problems);
    site.signal = await site.prepare(context);
    await use(site);
    for (const c of extra) await c.close();
    expect(site.problems, "nothing went wrong unseen").toEqual([]);
    expect(site.strangers, "no page called anyone unexpected").toEqual([]);
  }, { auto: true }],
});

/** A swipe, made of the plain events the scripts listen for: Firefox and desktop Safari have no Touch to construct. */
export async function swipe(locator, dx, dy = 0, fingers = 1) {
  await locator.evaluate((el, [dx, dy, fingers]) => {
    const fire = (type, x, y) => {
      const touches = Array.from({ length: fingers }, (_, i) => ({ clientX: x + i * 40, clientY: y }));
      el.dispatchEvent(Object.assign(new Event(type, { bubbles: true }), { touches: type === "touchend" ? [] : touches, changedTouches: touches }));
    };
    fire("touchstart", 200, 300); fire("touchend", 200 + dx, 300 + dy);
  }, [dx, dy, fingers]);
}

/** Waits for the page's entrance animations to finish and shows everything that reveals on scroll. */
export async function settle(page) {
  await page.evaluate(async () => {
    document.querySelectorAll(".reveal").forEach((e) => e.classList.add("is-in"));
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    await Promise.race([
      Promise.allSettled(document.getAnimations().filter((a) => a.effect?.getComputedTiming().iterations !== Infinity).map((a) => a.finished)),
      new Promise((r) => setTimeout(r, 3000)),
    ]);
  });
}
