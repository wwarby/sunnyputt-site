// Every page in every language, opened in every browser: nothing errors, nothing is missing, nothing sticks out.
import AxeBuilder from "@axe-core/playwright";
import { existsSync } from "node:fs";
import { greenTextProblems } from "../../scripts/green-text.mjs";
import { expect, pages, settle, test } from "./site.mjs";

const all = existsSync(new URL("../../_site/sitemap.xml", import.meta.url)) ? pages() : [];
const language = (path) => path.match(/^\/([a-z]{2}(?:-[a-z0-9]+)?)\//)?.[1] ?? "en";
const byLanguage = Object.groupBy(all, language);

for (const [lang, paths] of Object.entries(byLanguage)) {
  test(`${lang}: every page opens cleanly and fits the screen`, async ({ page }) => {
    test.setTimeout(90_000);
    for (const path of paths) {
      await page.goto(path);
      await expect(page.locator("h1").first()).toBeVisible();
      const wide = await page.evaluate(() => {
        const width = document.documentElement.clientWidth;
        if (document.documentElement.scrollWidth <= width) return null;
        return [...document.querySelectorAll("body *")].filter((e) => { const r = e.getBoundingClientRect(); return r.width && (r.right > width + 1 || r.left < -1); }).slice(0, 5).map((e) => `${e.tagName}.${e.className}`);
      });
      expect(wide, `${path} scrolls sideways`).toBeNull();
      // The bar's button and language menu stay on screen however long the words are.
      for (const part of [".nav__cta", ".lang--nav"]) {
        const item = page.locator(part).first();
        if (path.endsWith("/join/") && !(await item.isVisible())) continue; // an invite keeps the bar to itself
        const box = await item.boundingBox();
        expect(box && box.x >= 0 && box.x + box.width <= page.viewportSize().width + 1, `${path}: ${part} is on screen`).toBeTruthy();
      }
      expect(await page.locator("img").evaluateAll((all) => all.filter((i) => i.complete && !i.naturalWidth).map((i) => i.src)), `${path}: pictures`).toEqual([]);
    }
  });
}

test("the smallest phones and largest screens fit too", async ({ page }) => {
  test.setTimeout(90_000);
  for (const width of [320, 768, 1024, 2200]) {
    await page.setViewportSize({ width, height: 700 });
    for (const path of all.filter((p) => ["en", "de", "ar", "ta"].includes(language(p)))) {
      await page.goto(path);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), `${path} at ${width}px`).toBeLessThanOrEqual(0);
    }
  }
});

test.describe("accessibility", () => {
  // The same engine reads the same page whatever browser it runs in: once on a computer and once on a phone is enough.
  test.beforeEach(({}, info) => test.skip(!["chrome", "iphone"].includes(info.project.name)));
  for (const lang of ["en", "de", "ar", "ja"]) {
    test(`${lang}: WCAG AA, and only black on the green`, async ({ page }) => {
      test.setTimeout(90_000);
      for (const path of byLanguage[lang] ?? []) {
        await page.goto(path);
        await settle(page);
        const { violations } = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
        expect(violations.map((v) => `${v.id}: ${v.nodes.slice(0, 3).map((n) => n.target.join(" ") + " " + (n.any[0]?.message ?? "")).join(" | ")}`), path).toEqual([]);
        expect(await greenTextProblems(page), path).toEqual([]);
      }
    });
  }
});

test("a missing page says so and leads home", async ({ page, site }) => {
  const answer = await page.goto("/no/such/page");
  expect(answer.status()).toBe(404);
  site.problems.length = 0;
  await expect(page.locator(".notfound a")).toBeVisible();
  // Its language menu leads to that language's home page: there is no translated copy of a page that isn't there.
  await page.locator(".lang--nav select").selectOption({ label: "Français (France)" });
  await expect(page).toHaveURL("/fr/");
  await page.goto("/404.html");
  await page.locator(".notfound a").click();
  await expect(page).toHaveURL(/wwarby\.com\/(fr\/)?$/);
});

test("the site works with scripts off", async ({ site }) => {
  const { page } = await site.open({ javaScriptEnabled: false });
  await page.goto("/");
  await expect(page.locator(".hero .store-badge").first()).toBeVisible();
  await expect(page.locator("#features h2")).toBeVisible();
  expect(await page.locator(".feature").first().evaluate((e) => getComputedStyle(e).opacity)).toBe("1");
});
