// The scorecard to print: its choices change the card, and only the card reaches the paper.
import { expect, test } from "./site.mjs";

test("holes and players change the card, and printing leaves the rest of the page out", async ({ page }) => {
  await page.addInitScript(() => { window.print = () => { window.__printed = true; }; });
  await page.goto("/printable-scorecard/");
  const card = page.locator(".golfcard").first();
  const size = () => card.evaluate((c) => { const seen = (e) => getComputedStyle(e).display !== "none" && e.getBoundingClientRect().height > 0; const rows = [...c.querySelectorAll("tr")].filter(seen); return [rows.length, Math.max(...rows.map((r) => [...r.children].filter(seen).length))]; });
  const start = await size();
  await page.locator("input[name=players][value='6']").check({ force: true });
  const more = await size();
  expect(more, "more players make a bigger card").not.toEqual(start);
  await page.locator("input[name=holes][value='9']").check({ force: true });
  expect(await size(), "fewer holes make a smaller one").not.toEqual(more);
  await page.locator(".cardmaker__choices button").click();
  expect(await page.evaluate(() => window.__printed)).toBe(true);
  await page.emulateMedia({ media: "print" });
  await expect(card).toBeVisible();
  for (const other of [".nav", ".footer", ".cardmaker__choices", ".store-badges"]) await expect(page.locator(other).first(), other).toBeHidden();
});
