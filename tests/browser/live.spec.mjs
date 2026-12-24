// The live site itself, after each deploy and every morning. It reads only: nothing is sent to support, no visit is
// counted, and the game code it asks for can't exist.
import { expect, test } from "@playwright/test";
import { ORIGIN } from "./site.mjs";

test.beforeEach(({ page }) => page.route("https://i.wwarby.com/**", (r) => r.fulfill({ contentType: "text/javascript", headers: { "access-control-allow-origin": "*" }, body: "" })));

test("the pages open without an error", async ({ page }) => {
  const problems = [];
  page.on("pageerror", (e) => problems.push(e.message));
  page.on("response", (r) => { if (r.url().startsWith(ORIGIN) && r.status() >= 400) problems.push(`${r.status()} ${r.url()}`); });
  for (const path of ["/", "/privacy/", "/support/", "/join/", "/ar/", "/ja/support/"]) {
    expect((await page.goto(path)).status(), path).toBe(200);
    await expect(page.locator("h1").first()).toBeVisible();
  }
  await page.goto("/");
  await page.locator("[data-demo] [data-plus]").first().click();
  await expect(page.locator("[data-demo] [data-score]").first()).toHaveText("1");
  expect(problems).toEqual([]);
});

test("an invite link keeps its code and reaches the real relay", async ({ page }) => {
  // The apps share /join?c=CODE, without the slash.
  await page.goto("/join?c=222222");
  await expect(page).toHaveURL("/join/?c=222222");
  await expect(page.locator("[data-error]"), "the relay answers that there's no such game").toHaveText(/couldn't find that game/);
});

test("the files the apps and search engines read are there, and http becomes https", async ({ request }) => {
  const apple = await request.get("/.well-known/apple-app-site-association");
  expect(JSON.parse(await apple.text()).applinks.details[0].appIDs).toContain("57KPKGV2SY.com.wwarby.sunnyputt");
  for (const path of ["/sitemap.xml", "/robots.txt", "/favicon.ico", "/.well-known/assetlinks.json"]) expect((await request.get(path)).status(), path).toBe(200);
  expect((await request.get("/no-such-page")).status()).toBe(404);
  expect((await request.get("http://sunnyputt.wwarby.com/")).url()).toBe(`${ORIGIN}/`);
});

test("the relay is up", async ({ request }) => expect(await (await request.get("https://sunnyputt-relay.wwarby.com/health")).text()).toBe("ok"));
