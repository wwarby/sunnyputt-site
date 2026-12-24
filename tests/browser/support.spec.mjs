// The support form. Nothing here reaches the real inbox.
import { expect, test } from "./site.mjs";

test.beforeEach(async ({ page }) => page.goto("/support/"));
const status = (page) => page.locator("[data-status]");

test("a message is sent once, with what's needed to answer it", async ({ page, site }) => {
  await page.locator("input[value=bug]").check({ force: true });
  await page.locator("textarea").fill("  The ball <b>rolled</b> away 🎉  ");
  await page.locator("input[name=email]").fill("visitor@example.com");
  await page.locator("[data-send]").click();
  await expect(status(page)).toHaveClass(/is-ok/);
  expect(site.support).toHaveLength(1);
  expect(site.support[0]).toMatchObject({ kind: "bug", message: "The ball <b>rolled</b> away 🎉", email: "visitor@example.com", website: "", source: "website", locale: "en", page: "/support/" });
  await expect(page.locator("textarea")).toHaveValue("");
  await expect(page.locator("[data-send]")).toBeEnabled();
});

test("too short a message or a mistyped address is caught, and the field gets the cursor", async ({ page, site }) => {
  await page.locator("textarea").fill(" a ");
  await page.locator("[data-send]").click();
  await expect(status(page)).toHaveClass(/is-error/);
  await expect(page.locator("textarea")).toBeFocused();
  await page.locator("textarea").fill("A real question");
  for (const bad of ["visitor", "visitor@", "a b@example.com", "visitor@example"]) {
    await page.locator("input[name=email]").fill(bad);
    await page.locator("[data-send]").click();
    await expect(status(page)).toHaveClass(/is-error/);
    await expect(page.locator("input[name=email]")).toBeFocused();
  }
  expect(site.support).toEqual([]);
  await page.locator("input[name=email]").fill("");
  await page.locator("[data-send]").click();
  await expect(status(page), "the address is optional").toHaveClass(/is-ok/);
});

for (const [name, answer] of Object.entries({ "the relay refuses": { status: 429, body: '{"error":"slow down"}' }, "the relay is broken": { status: 502, body: "oops" }, "there's no signal": "offline" })) {
  test(`when ${name}, it says so and keeps the message to send again`, async ({ page, site }) => {
    site.supportAnswer = answer;
    await page.locator("textarea").fill("Please help");
    await page.locator("[data-send]").click();
    await expect(status(page)).toHaveClass(/is-error/);
    await expect(page.locator("textarea")).toHaveValue("Please help");
    site.supportAnswer = { status: 200, body: '{"ok":true}' };
    await page.locator("[data-send]").click();
    await expect(status(page)).toHaveClass(/is-ok/);
  });
}

test("a request that never comes back is given up on", async ({ page, site }) => {
  await page.clock.install();
  await page.reload();
  site.supportAnswer = "silent";
  await page.locator("textarea").fill("Please help");
  await page.locator("[data-send]").click();
  await expect(page.locator("[data-send]")).toBeDisabled();
  await expect.poll(() => site.support.length).toBe(1);
  await page.clock.runFor(21_000);
  await expect(status(page)).toHaveClass(/is-error/);
  await expect(page.locator("[data-send]")).toBeEnabled();
});
