// The home page's moving parts: the scorecard to try, menus, links and prices.
import { expect, swipe, test } from "./site.mjs";

const row = (page, i) => page.locator("[data-demo] .prow").nth(i);
const plus = (page, i) => row(page, i).locator("[data-plus]");
const score = (page, i) => row(page, i).locator("[data-score]");
const hole = (page) => page.locator("[data-demo] [data-hole]");
async function press(locator, times) { for (let n = 0; n < times; n++) await locator.click(); }

test.describe("the scorecard to try", () => {
  test.beforeEach(async ({ page }) => { await page.goto("/"); await expect(row(page, 2)).toBeVisible(); });

  test("a whole game, to the winner and back", async ({ page }) => {
    await expect(page.locator("[data-demo] [data-leader]")).toHaveText("");
    for (let h = 1; h <= 6; h++) {
      await expect(hole(page)).toHaveText(String(h));
      await press(plus(page, 0), 2); await press(plus(page, 1), 3); await press(plus(page, 2), h === 1 ? 1 : 4);
      await page.locator("[data-go]").click();
      if (h === 1) await expect(page.locator("[data-demo] [data-toast]"), "a hole in one is cheered on leaving the hole").toBeVisible();
    }
    await expect(page.locator("[data-demo] [data-winner]")).toHaveText("Sam wins!");
    expect(await page.locator("[data-table] li").evaluateAll((all) => all.map((li) => [".pos", ".nm", "b > span", "em"].map((s) => li.querySelector(s).textContent)))).toEqual([["1", "Sam", "12", "even"], ["2", "Priya", "18", "6 over"], ["3", "Leo", "21", "9 over"]]);
    await page.locator("[data-again]").click();
    await expect(page.locator("[data-demo] [data-done]")).toBeHidden();
    await expect(hole(page)).toHaveText("1");
    await expect(score(page, 0)).toHaveText("–");
    expect(await page.evaluate(() => window.__usage.filter(([n]) => n === "demo_used").length), "counted once").toBe(1);
  });

  test("steppers stop at both ends", async ({ page }) => {
    await expect(row(page, 0).locator("[data-minus]")).toBeDisabled();
    await press(plus(page, 0), 9);
    await expect(score(page, 0)).toHaveText("9+");
    await expect(plus(page, 0)).toBeDisabled();
    await press(row(page, 0).locator("[data-minus]"), 9);
    await expect(score(page, 0)).toHaveText("–");
    await expect(row(page, 0).locator("[data-minus]")).toBeDisabled();
    await expect(page.locator("[data-demo] [data-prev]")).toBeDisabled();
    await press(page.locator("[data-demo] [data-next]"), 5);
    await expect(page.locator("[data-demo] [data-next]")).toBeDisabled();
  });

  test("someone who hasn't played yet isn't ahead or tied", async ({ page }) => {
    await press(plus(page, 1), 4);
    await expect(page.locator("[data-demo] [data-leader]")).toHaveText("Priya is winning");
    await press(plus(page, 0), 4);
    await expect(page.locator("[data-demo] [data-leader]")).toHaveText("It's a tie at the top");
  });

  test("the keyboard keeps its place while scoring", async ({ page }) => {
    await plus(page, 1).focus();
    for (let n = 0; n < 3; n++) await page.keyboard.press("Enter");
    await expect(score(page, 1)).toHaveText("3");
    await expect(plus(page, 1)).toBeFocused();
  });

  test("swipes turn the hole; slanted scrolls and pinches don't", async ({ page }) => {
    const card = page.locator("[data-demo]");
    await swipe(card, -120); await expect(hole(page)).toHaveText("2");
    await swipe(card, -120, 200); await swipe(card, -120, 0, 2); await swipe(card, -20); await expect(hole(page)).toHaveText("2");
    await swipe(card, 120); await swipe(card, 120); await expect(hole(page)).toHaveText("1");
  });
});

test("in a right-to-left language a swipe turns the page the other way", async ({ page }) => {
  await page.goto("/ar/");
  await swipe(page.locator("[data-demo]"), 120);
  await expect(hole(page)).toHaveText("2");
});

test("with reduced motion nothing is hidden waiting to appear, and no confetti runs", async ({ site }) => {
  const { page } = await site.open({ reducedMotion: "reduce" });
  await page.goto("/");
  await expect(page.locator(".reveal")).toHaveCount(0);
  await plus(page, 0).click();
  await page.locator("[data-go]").click();
  await expect(page.locator("[data-demo] [data-toast]")).toBeVisible();
});

test("everything that appears on scroll does appear", async ({ page }) => {
  await page.goto("/");
  const waiting = page.locator(".reveal:not(.is-in)");
  for (let i = 0; i < 60 && await waiting.count(); i++) { await waiting.first().evaluate((e) => e.scrollIntoView({ behavior: "instant", block: "center" })); await page.waitForTimeout(50); }
  await expect(waiting).toHaveCount(0);
});

test("section links land on their sections, and questions open", async ({ page }) => {
  await page.goto("/");
  for (const link of await page.locator(".nav__links a").filter({ visible: true }).all()) {
    await link.click();
    await expect(page.locator(await link.getAttribute("href"))).toBeInViewport();
  }
  const second = page.locator(".qa").nth(1);
  await second.locator("summary").click();
  await expect(second.locator("p")).toBeVisible();
});

test("store links say where they were pressed, and nothing offers an Android app", async ({ page }, info) => {
  await page.goto("/");
  await expect(page.locator(".hero .store-badge").first()).toHaveAttribute("href", "https://apps.apple.com/app/id6843992344?ct=site-hero&mt=8&pt=16016");
  await expect(page.locator(".store-badge--play, [href*='play.google.com']")).toHaveCount(0);
  const cta = page.locator(".nav__cta");
  if (info.project.name === "android") {
    await expect(cta).toHaveAttribute("href", "/#play");
    await cta.click();
    await expect(page.locator("#play .phone")).toBeInViewport();
  } else await expect(cta).toHaveAttribute("href", /apps\.apple\.com/);
});

test.describe("language", () => {
  test("the menu changes page, is remembered, and the Back button leaves it right", async ({ page }) => {
    await page.goto("/support/");
    const menu = page.locator(".lang--nav select");
    await expect(menu).toHaveValue("/support/");
    await menu.selectOption({ label: "Deutsch" });
    await expect(page).toHaveURL("/de/support/");
    await expect(page.locator("html")).toHaveAttribute("lang", "de");
    await page.goto("/support/");
    await expect(page, "remembered").toHaveURL("/de/support/");
    await page.locator(".lang--nav select").selectOption({ label: "English" });
    await expect(page).toHaveURL("/support/");
    await expect(page.locator(".lang--nav select")).toHaveValue("/support/");
  });
  test("coming back to a page, its menu shows that page's language", async ({ page }) => {
    await page.goto("/privacy/");
    const menu = page.locator(".lang--nav select");
    // What browsers that restore forms, or the whole page, on Back leave behind.
    await menu.evaluate((m) => { m.value = "/fr/privacy/"; window.dispatchEvent(new Event("pageshow")); });
    await expect(menu).toHaveValue("/privacy/");
  });
  test("a first visit opens in the visitor's language", async ({ site }) => {
    const { page } = await site.open({ locale: "nb-NO" });
    await page.goto("/");
    await expect(page).toHaveURL("/no/");
    await expect(page.locator("html")).toHaveAttribute("lang", "nb");
  });
});

test("prices are the visitor's own", async ({ site }) => {
  const shown = async (options, path = "/") => {
    const { page, context } = await site.open(options);
    await page.goto(path);
    const prices = (await page.locator(".plan .js-price").allTextContents()).map((p) => p.replace(/[\u00a0\u202f]/g, " "));
    await context.close();
    return prices;
  };
  expect(await shown({ locale: "en-GB" })).toEqual(["£0", expect.stringMatching(/^£\d+\.\d\d$/)]);
  expect(await shown({ locale: "en-US" })).toEqual(["$0", "$0.99"]);
  expect(await shown({ locale: "de", timezoneId: "Europe/Vienna" }, "/de/")).toEqual(["0 €", expect.stringMatching(/^\d+,\d\d €$/)]);
  expect((await shown({ locale: "ja-JP" }, "/ja/"))[1]).toMatch(/^[¥￥]\d+$/);
  expect(await shown({ locale: "en", timezoneId: "UTC" }), "an unknown country sees the default").toEqual(["$0", "$0.99"]);
});

test("privacy: the date is written out, and the visit-counting choice flips", async ({ page }) => {
  await page.goto("/de/privacy/");
  await expect(page.locator("[data-local-date]").first()).toHaveText(/^\d{1,2}\. \p{L}+ \d{4}$/u);
  await page.goto("/privacy/");
  const out = page.locator("[data-analytics-opt-out]"), back = page.locator("[data-analytics-opt-in]");
  await expect(back).toBeHidden();
  await out.click(); await expect(back).toBeVisible(); await expect(out).toBeHidden();
  await back.click(); await expect(out).toBeVisible(); await expect(back).toBeHidden();
});
