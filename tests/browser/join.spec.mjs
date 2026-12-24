// The web scorer on /join: friends playing a shared game in the browser, with other browsers and the host's phone.
import AxeBuilder from "@axe-core/playwright";
import { greenTextProblems } from "../../scripts/green-text.mjs";
import { DAD, MUM, newCode } from "./relay.mjs";
import { expect, settle, swipe, test } from "./site.mjs";

const screen = (page, name) => page.locator(`[data-screen="${name}"]`);
const row = (page, name) => page.locator(".prow", { has: page.locator(".prow__name", { hasText: name }) });
const plus = (page, name) => row(page, name).locator("[data-plus]");
const minus = (page, name) => row(page, name).locator("[data-minus]");
const score = (page, name) => row(page, name).locator(".prow__score");
const hole = (page) => page.locator("[data-screen=scorer] [data-hole]");
const picker = (page, name) => page.locator("[data-pick] button", { hasText: name });
const open = (d) => ({ ...d, coHosts: { value: true, stamp: d.order.stamp } });
const player = (d, id, name, extra = {}) => {
  d.players[id] = { stamp: d.order.stamp, value: { colorIndex: 2, handicap: 0, id, name, ...extra } };
  d.order.value.push(id);
  return d;
};

/** Opens the invite and says who they are: a player's name, a new name, or null for just watching. */
async function join(page, code, as) {
  await page.goto(`/join/?c=${code}`);
  await page.locator("[data-start]").click();
  await expect(screen(page, "who")).toBeVisible();
  if (as !== undefined) await pick(page, as);
}
async function pick(page, as) {
  if (as === null) await page.locator("[data-watch]").click();
  else if (await picker(page, as).count()) await picker(page, as).click();
  else { await page.locator("[data-add-name]").fill(as); await page.locator("[data-add]").click(); }
  await expect(screen(page, "scorer")).toBeVisible();
}
/** Joined, and the relay has confirmed the pick. */
async function settled(page, relay, code, id) { await expect.poll(() => relay.picked(code, id)).toBe(true); await expect(page.locator("[data-people]")).toBeVisible(); }
async function lose(signal) { signal.lost = true; for (const w of [...signal.wires]) await w.drop(); }
async function regain(signal, page) { signal.lost = false; await page.evaluate(() => window.dispatchEvent(new Event("online"))); }

test.describe("the invite", () => {
  test("says whose game it is, offers the app, and copies the code", async ({ page, relay }, info) => {
    const code = await relay.host();
    await page.addInitScript(() => Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: (t) => { window.__copied = t; return Promise.resolve(); } } }));
    await page.goto(`/join/?c=${code}`);
    await expect(page.locator("[data-invite-game]")).toHaveText("Pier");
    await expect(page.locator("[data-invite-meta]")).toHaveText("9 holes · With Dad and Mum");
    await expect(page.locator("[data-start]")).toBeVisible();
    // No Android app yet: friends there play in the browser, so the app and its code to type in stay away
    if (info.project.name === "android") return expect(page.locator("[data-apps]")).toBeHidden();
    await expect(page.locator("[data-apps] .store-badge").first()).toBeVisible();
    await page.locator("[data-copy]").click();
    await expect(page.locator("[data-copied]")).not.toBeEmpty();
    expect(await page.evaluate(() => window.__copied)).toBe(code);
  });

  test("the code still copies where the clipboard is refused or missing", async ({ site, relay }, info) => {
    test.skip(info.project.name === "android", "no app to type the code into");
    const code = await relay.host();
    for (const kind of ["refused", "missing"]) {
      const { page } = await site.open();
      await page.addInitScript((kind) => {
        Object.defineProperty(navigator, "clipboard", { configurable: true, value: kind === "refused" ? { writeText: () => Promise.reject(new Error("no")) } : undefined });
        document.execCommand = () => { window.__copied = document.activeElement.value; return true; };
      }, kind);
      await page.goto(`/join/?c=${code}`);
      await page.locator("[data-copy]").click();
      await expect(page.locator("[data-copied]")).not.toBeEmpty();
      expect(await page.evaluate(() => window.__copied), kind).toBe(code);
    }
  });

  test("a share message glued onto the link is tidied away", async ({ page, relay }) => {
    const code = await relay.host();
    for (const glued of [`${code}%20Join%20our%20mini%20golf%20game`, `${code}%0AJoin`, `${code.slice(0, 3).toLowerCase()}-${code.slice(3)}`]) {
      await page.goto(`/join/?c=${glued}&utm_source=x`);
      await expect(page.locator("[data-invite-game]")).toHaveText("Pier");
      await expect(page.locator("b[data-code]")).toHaveText(`${code.slice(0, 3)} ${code.slice(3)}`);
      await expect(page).toHaveURL(`/join/?c=${code}&utm_source=x`);
    }
  });

  test("without a code, or with nonsense for one, it explains what to do", async ({ page }, info) => {
    for (const query of ["", "?c=", "?c=nope", "?c=%3Cscript%3E"]) {
      await page.goto(`/join/${query}`);
      await expect(screen(page, "nocode")).toBeVisible();
      await expect(page.locator("[data-apps]")).toBeVisible({ visible: info.project.name !== "android" });
      await expect(page.locator("[data-copy]")).toBeHidden();
    }
  });

  test("a game that isn't there says so straight away", async ({ page }) => {
    await page.goto(`/join/?c=${newCode()}`);
    await expect(page.locator("[data-error]")).toContainText("couldn't find that game");
  });

  test("a friend abroad gets the invite in their language, code and all", async ({ site, relay }) => {
    const code = await relay.host();
    const { page } = await site.open({ locale: "de-DE" });
    await page.goto(`/join/?c=${code}`);
    await expect(page).toHaveURL(`/de/join/?c=${code}`);
    await expect(page.locator("[data-invite-game]")).toHaveText("Pier");
  });
});

test.describe("when the relay misbehaves", () => {
  for (const [name, answer] of Object.entries({ "is broken": { status: 500, raw: "oops" }, "sends something that isn't a game": { status: 200, raw: "{}" }, "sends half an answer": { status: 200, raw: '{"id":' } })) {
    test(`and ${name}, there's a way to try again`, async ({ page, site, relay }) => {
      const code = await relay.host();
      site.signal.answer = answer;
      await page.goto(`/join/?c=${code}`);
      await page.locator("[data-start]").click();
      await expect(page.locator("[data-error]")).toContainText("can't reach the game");
      delete site.signal.answer;
      await page.locator("[data-retry]").click();
      await expect(screen(page, "who")).toBeVisible();
    });
  }
  test("and never answers, waiting comes to an end", async ({ page, site, relay }) => {
    const code = await relay.host();
    site.signal.hang = true;
    await page.clock.install();
    await page.goto(`/join/?c=${code}`);
    await page.locator("[data-start]").click();
    await expect(screen(page, "loading")).toBeVisible();
    await page.clock.runFor(16_000);
    await expect(page.locator("[data-error]")).toContainText("can't reach the game");
  });
});

test.describe("who are you", () => {
  test("adding yourself: the phone and other browsers see you", async ({ page, site, relay }) => {
    const code = await relay.host(), phone = await relay.phone(code);
    await join(page, code, "Gran");
    await expect(page.locator(".prow.is-me .prow__name")).toHaveText("Gran");
    await expect(page.locator(".prow.is-me .prow__you")).toBeVisible();
    const gran = () => Object.values(phone.doc.players).map((r) => r.value).find((p) => p?.name === "Gran");
    await expect.poll(gran).toMatchObject({ colorIndex: 2, handicap: 0, id: expect.stringMatching(/^[0-9A-F]{8}(-[0-9A-F]{4}){3}-[0-9A-F]{12}$/) });
    await expect.poll(() => phone.doc.order.value.at(-1)).toBe(gran().id);
    await expect(plus(page, "Gran")).toBeEnabled();
    await expect(plus(page, "Dad")).toBeHidden();
    await plus(page, "Gran").click();
    await expect.poll(() => phone.doc.strokes[`${gran().id}#2`]?.value).toBe(1);
    const other = await site.open();
    await join(other.page, code);
    await expect(picker(other.page, "Gran")).toBeDisabled();
    await expect(other.page.locator("[data-pick] button")).toHaveCount(3);
    phone.close();
  });

  test("a name that's already playing asks first", async ({ page, relay }) => {
    const code = await relay.host();
    await join(page, code);
    await page.locator("[data-add-name]").fill(" mum ");
    await page.locator("[data-add-name]").press("Enter");
    await expect(page.locator("[data-same-title]")).toHaveText("Mum is already playing");
    await page.locator("dialog button[value=cancel]").click();
    await expect(page.locator("[data-add-name]")).toBeFocused();
    await page.locator("[data-add]").click();
    await page.keyboard.press("Escape");
    await expect(page.locator("dialog")).toBeHidden();
    await expect(screen(page, "who")).toBeVisible();
    await page.locator("[data-add]").click();
    await page.locator("dialog button[value=yes]").click();
    await expect(page.locator(".prow.is-me .prow__name")).toHaveText("Mum");
    expect(Object.keys((await relay.doc(code)).players)).toHaveLength(2);
    await page.locator("[data-change]").click();
    await expect(screen(page, "who")).toBeVisible();
  });

  test("odd names are shown exactly as typed", async ({ page, relay }) => {
    const code = await relay.host((d) => player(d, "x", "🦄 $& <b>"));
    await join(page, code);
    await expect(picker(page, "🦄 $& <b>").locator(".prow__badge")).toHaveText("🦄");
    await pick(page, "🦄 $& <b>");
    await expect(page.locator("[data-me]")).toHaveText("Playing as 🦄 $& <b>");
    await expect(plus(page, "🦄")).toHaveAttribute("aria-label", "One more stroke for 🦄 $& <b>");
  });

  test("an empty name does nothing, and a full game offers no Add me", async ({ page, relay }) => {
    await join(page, await relay.host());
    await page.locator("[data-add-name]").fill("   ");
    await page.locator("[data-add]").click();
    await expect(screen(page, "who")).toBeVisible();
    await expect(page.locator("[data-add-name]")).toBeFocused();
    await join(page, await relay.host((d) => { for (let i = 3; i <= 6; i++) player(d, `p${i}`, `P${i}`); return d; }));
    await expect(page.locator("[data-pick] button")).toHaveCount(6);
    await expect(page.locator("[data-add-form]")).toBeHidden();
    await expect(page.locator("[data-full]")).toBeVisible();
  });

  test("a friend scoring Mum can still add themselves, which frees Mum", async ({ page, relay }) => {
    const code = await relay.host();
    await join(page, code, "Mum");
    await settled(page, relay, code, MUM);
    await page.locator("[data-change]").click();
    await pick(page, "Gran");
    await expect.poll(async () => Object.values((await relay.doc(code)).players).some((p) => p.value?.name === "Gran")).toBe(true);
    await expect.poll(() => relay.picked(code, MUM)).toBe(false);
    await expect(plus(page, "Gran")).toBeEnabled();
  });

  test("a friend can't score, or be, someone else's player", async ({ page, site, relay }) => {
    const code = await relay.host();
    await page.addInitScript(() => { const N = window.WebSocket; window.__sockets = []; window.WebSocket = function (...a) { const s = new N(...a); window.__sockets.push(s); return s; }; });
    await join(page, code, "Mum");
    await settled(page, relay, code, MUM);
    await expect(page.locator("[data-people]")).toContainText("Host");
    // Even a browser that tries, writing Dad's score into its copy, can't change it.
    await page.evaluate(({ dad, code }) => {
      const doc = JSON.parse(localStorage.getItem(`sunnyputt.game.${code}`));
      doc.strokes[`${dad}#2`] = { value: 1, stamp: { time: Date.now() + 1000, device: "sneaky" } };
      window.__sockets.at(-1).send(JSON.stringify({ type: "doc", doc }));
    }, { dad: DAD, code });
    await plus(page, "Mum").click();
    await expect.poll(() => relay.stroke(code, MUM)).toBe(1);
    expect(await relay.stroke(code, DAD)).toBeUndefined();
    await expect(score(page, "Dad")).toHaveText("–");
    const other = await site.open();
    await join(other.page, code);
    await expect(picker(other.page, "Mum")).toBeDisabled();
    await expect(other.page.locator("[data-watch]")).toContainText("watching");
  });
});

test.describe("scoring", () => {
  test("two browsers and a phone see each other's scores live", async ({ page, site, relay }) => {
    const code = await relay.host((d) => d, null), phone = await relay.phone(code), b = await site.open();
    await join(page, code, null); await join(b.page, code, null);
    await expect(hole(page), "opens on the host's hole").toHaveText("2");
    for (let i = 0; i < 3; i++) await plus(page, "Dad").click();
    await expect(score(b.page, "Dad")).toHaveText("3");
    await expect.poll(() => phone.doc.strokes[`${DAD}#2`]?.value).toBe(3);
    phone.set(`strokes.${MUM}#2`, 5);
    for (const p of [page, b.page]) await expect(score(p, "Mum")).toHaveText("5");
    await expect(page.locator("[data-play-status]")).toHaveText("Live");
    phone.close();
  });

  test("a clash on one score settles to the same everywhere", async ({ page, site, relay }) => {
    const code = await relay.host((d) => d, null), b = await site.open();
    await join(page, code, null); await join(b.page, code, null);
    await Promise.all([plus(page, "Mum").click(), plus(b.page, "Mum").click().then(() => plus(b.page, "Mum").click())]);
    await expect(async () => {
      const kept = await relay.stroke(code, MUM);
      expect(kept).toBeGreaterThan(0);
      expect([await score(page, "Mum").textContent(), await score(b.page, "Mum").textContent()]).toEqual([String(kept), String(kept)]);
    }).toPass();
  });

  test("a friend's score arriving mid-tap doesn't swallow the tap, or the keyboard's place", async ({ page, relay }) => {
    const code = await relay.host((d) => d, null), phone = await relay.phone(code);
    await join(page, code, null);
    await plus(page, "Dad").scrollIntoViewIfNeeded();
    const box = await plus(page, "Dad").boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    phone.set(`strokes.${MUM}#2`, 4);
    await expect(score(page, "Mum")).toHaveText("4");
    await page.mouse.up();
    await expect(score(page, "Dad")).toHaveText("1");
    await plus(page, "Dad").focus();
    await page.keyboard.press("Enter"); await page.keyboard.press("Enter");
    await expect(score(page, "Dad")).toHaveText("3");
    await expect(plus(page, "Dad")).toBeFocused();
    phone.close();
  });

  test("the cap shows as 9+, minus goes back to nothing, and each stops its button", async ({ page, relay }) => {
    await join(page, await relay.host((d) => d, null), null);
    for (let i = 0; i < 9; i++) await plus(page, "Dad").click();
    await expect(score(page, "Dad")).toHaveText("9+");
    await expect(plus(page, "Dad")).toBeDisabled();
    for (let i = 0; i < 9; i++) await minus(page, "Dad").click();
    await expect(score(page, "Dad")).toHaveText("–");
    await expect(minus(page, "Dad")).toBeDisabled();
  });

  test("holes turn by arrow and swipe, stop at the ends, and a hole in one is cheered", async ({ page, relay }) => {
    await join(page, await relay.host((d) => d, null), null);
    const card = screen(page, "scorer");
    await swipe(card, 120); await expect(hole(page)).toHaveText("1");
    await swipe(card, 120); await expect(hole(page)).toHaveText("1");
    await expect(page.locator("[data-prev]")).toBeDisabled();
    await swipe(card, -120, 150); await swipe(card, -120, 0, 2); await expect(hole(page)).toHaveText("1");
    await swipe(card, -120); await expect(hole(page)).toHaveText("2");
    await plus(page, "Dad").click();
    await page.locator("[data-next]").click();
    await expect(page.locator("[data-toast]")).toBeVisible();
    for (let h = 4; h <= 9; h++) await page.locator("[data-next]").click();
    await expect(hole(page)).toHaveText("9");
    await expect(page.locator("[data-next]")).toBeDisabled();
  });

  test("36 holes, no cap, par and handicaps", async ({ page, relay }) => {
    const code = await relay.host((d) => {
      d.settings.value = { ...d.settings.value, holeCount: 36, strokeCap: null, parEnabled: true, defaultPar: 3, parOverrides: { 1: 5 } };
      d.players[DAD].value.handicap = 2;
      return d;
    }, null);
    await join(page, code, null);
    await expect(page.locator("[data-dots] i")).toHaveCount(0);
    await expect(page.locator("[data-par]")).toHaveText("3");
    for (let i = 0; i < 11; i++) await plus(page, "Mum").click();
    await expect(score(page, "Mum")).toHaveText("11");
    // Hole 1, par 5, has Dad 3 (counts as 1) and Mum 4; hole 2, par 3, adds Mum's 11.
    await expect(row(page, "Dad").locator(".prow__v")).toHaveText(["1", "4 under"]);
    await expect(row(page, "Mum").locator(".prow__v")).toHaveText(["15", "7 over"]);
    await expect(page.locator("[data-leader]")).toHaveText("Dad is winning");
  });

  test("a co-host can change everyone's scores", async ({ page, relay }) => {
    const code = await relay.host(open);
    await join(page, code, "Mum");
    await expect(page.locator("[data-people]")).toContainText("Co-host");
    await plus(page, "Dad").click();
    await expect.poll(() => relay.stroke(code, DAD)).toBe(1);
  });

  test("a player the host removes goes, and whoever was scoring them is asked again", async ({ page, relay }) => {
    const code = await relay.host(), phone = await relay.phone(code);
    await join(page, code, "Mum");
    await settled(page, relay, code, MUM);
    phone.set(`players.${MUM}`, null);
    await relay.release(code, MUM).catch(() => {}); // the real relay has freed the pick by itself
    await expect(screen(page, "who")).toBeVisible();
    await expect(page.locator("[data-pick] button")).toHaveCount(1);
    phone.close();
  });
});

test.describe("the results", () => {
  test("the standings so far, there and back", async ({ page, relay }) => {
    await join(page, await relay.host((d) => { d.players[DAD].value.handicap = 2; return d; }, null), null);
    await page.locator("[data-show-results]").click();
    await expect(page.locator("[data-table] li b > span")).toHaveText(["1", "4"]);
    await expect(page.locator("[data-finished]")).toBeHidden();
    await page.locator("[data-back]").click();
    await expect(screen(page, "scorer")).toBeVisible();
  });

  test("when the host finishes, everyone sees the winner; when they carry on, so does everyone", async ({ page, site, relay }) => {
    const code = await relay.host(), phone = await relay.phone(code), b = await site.open();
    await join(page, code, "Mum"); await join(b.page, code); // one still choosing who they are
    phone.set("finishedAt", Date.now());
    for (const p of [page, b.page]) {
      await expect(screen(p, "results").locator("[data-winner]")).toHaveText("Dad wins!");
      await expect(p.locator("[data-back]")).toBeHidden();
    }
    phone.set("finishedAt", null);
    await page.locator("[data-back]").click();
    await expect(screen(page, "scorer")).toBeVisible();
    phone.close();
  });
});

test.describe("coming and going", () => {
  test("scores made with no signal arrive once it's back, and survive a reload", async ({ page, site, relay }) => {
    const code = await relay.host((d) => d, null), phone = await relay.phone(code);
    await join(page, code, null);
    await page.locator("[data-next]").click(); await page.locator("[data-prev]").click();
    await lose(site.signal);
    await expect(page.locator("[data-play-status]")).toContainText("Offline");
    await plus(page, "Dad").click(); await plus(page, "Dad").click();
    phone.set(`strokes.${MUM}#2`, 4);
    expect(await relay.stroke(code, DAD)).toBeUndefined();
    // Reloading in the dead spot still has the game.
    await page.reload();
    await expect(score(page, "Dad")).toHaveText("2");
    await regain(site.signal, page);
    await expect.poll(() => relay.stroke(code, DAD)).toBe(2);
    await expect(score(page, "Mum")).toHaveText("4");
    await page.reload();
    await expect(screen(page, "scorer"), "no button to press, no who-are-you").toBeVisible();
    await expect(hole(page)).toHaveText("2");
    await expect(score(page, "Dad")).toHaveText("2");
    phone.close();
  });

  test("a pick survives a reload, until the host lets someone else score that player", async ({ page, relay }) => {
    const code = await relay.host();
    await join(page, code, "Mum");
    await settled(page, relay, code, MUM);
    await page.reload();
    await expect(page.locator(".prow.is-me .prow__name")).toHaveText("Mum");
    await expect(plus(page, "Mum")).toBeEnabled();
    await expect(page.locator("[data-people]")).toBeVisible();
    // Freed while looking at the standings: asked on the way back.
    await page.locator("[data-show-results]").click();
    await relay.release(code, MUM);
    await expect.poll(() => page.evaluate((c) => localStorage.getItem(`sunnyputt.game.${c}.me`), code)).toBeNull();
    await page.locator("[data-back]").click();
    await expect(screen(page, "who")).toBeVisible();
  });

  test("a pick freed while the friend had no signal stays free", async ({ page, site, relay }) => {
    const code = await relay.host();
    await join(page, code, "Mum"); await settled(page, relay, code, MUM);
    await lose(site.signal);
    await relay.release(code, MUM);
    await regain(site.signal, page);
    await expect(screen(page, "who")).toBeVisible();
    expect(await relay.picked(code, MUM)).toBe(false);
  });

  test("switching to watching with no signal lands the scores already made, then frees the pick", async ({ page, site, relay }) => {
    const code = await relay.host();
    await join(page, code, "Mum"); await settled(page, relay, code, MUM);
    await lose(site.signal);
    await plus(page, "Mum").click();
    await page.locator("[data-change]").click(); await pick(page, null);
    await regain(site.signal, page);
    await expect.poll(() => relay.stroke(code, MUM)).toBe(1);
    await expect.poll(() => relay.picked(code, MUM)).toBe(false);
  });

  test("switching player with no signal: the new player's scores land", async ({ page, site, relay }) => {
    const code = await relay.host();
    await join(page, code, "Mum"); await settled(page, relay, code, MUM);
    await lose(site.signal);
    await page.locator("[data-change]").click(); await pick(page, "Dad");
    await plus(page, "Dad").click();
    await regain(site.signal, page);
    await expect.poll(() => relay.stroke(code, DAD)).toBe(1);
  });

  test("a player someone else took meanwhile is refused, and the scores made for them undone", async ({ page, site, relay }) => {
    const code = await relay.host();
    await join(page, code, "Mum"); await settled(page, relay, code, MUM);
    await lose(site.signal);
    await page.locator("[data-change]").click(); await pick(page, "Dad");
    await plus(page, "Dad").click();
    const b = await site.open();
    await join(b.page, code, "Dad"); await settled(b.page, relay, code, DAD);
    await regain(site.signal, page);
    await expect(page.locator("[data-who-note]")).toContainText("Someone else already picked Dad");
    await page.locator("[data-watch]").click();
    await expect(score(page, "Dad")).toHaveText("–");
    expect(await relay.stroke(code, DAD)).toBeUndefined();
  });

  test("a game that has been cleared still shows this browser's scores, and stops calling", async ({ page, site, relay }) => {
    test.skip(!relay.expire, "the stand-in relay only: the real one takes three days");
    const code = await relay.host((d) => d, null);
    await join(page, code, null);
    await page.clock.install();
    relay.expire(code);
    await expect(page.locator("[data-play-status]")).toHaveText("");
    const sockets = site.signal.sockets;
    await page.clock.runFor(120_000);
    expect(site.signal.sockets, "no more calls").toBe(sockets);
    await page.reload();
    await expect(screen(page, "results")).toBeVisible();
    await expect(page.locator("[data-table] li b > span")).toHaveText(["3", "4"]);
  });

  test("a code used again for another game opens the new game", async ({ page, relay }) => {
    const code = await relay.host();
    await page.goto("/join/");
    const old = { ...(await relay.doc(code)), id: "long-gone", name: { value: "Old game", stamp: { time: 1, device: "x" } } };
    await page.evaluate(([code, old, mum]) => { localStorage.setItem(`sunnyputt.game.${code}`, JSON.stringify(old)); localStorage.setItem(`sunnyputt.game.${code}.me`, mum); }, [code, old, MUM]);
    await page.goto(`/join/?c=${code}`);
    await expect(screen(page, "who")).toBeVisible();
    await expect(page.locator("[data-invite-game]")).toHaveText("Pier");
  });

  test("anything broken in storage is ignored", async ({ page, relay }) => {
    const code = await relay.host();
    for (const junk of ["{}", "null", "{oops", '{"id":"x","settings":5}']) {
      await page.goto("/join/");
      await page.evaluate(([code, junk]) => { localStorage.setItem(`sunnyputt.game.${code}`, junk); localStorage.setItem(`sunnyputt.game.${code}.hole`, "x"); localStorage.setItem("sunnyputt.key", "bad key"); }, [code, junk]);
      await page.goto(`/join/?c=${code}`);
      await page.locator("[data-start]").click();
      await expect(screen(page, "who"), junk).toBeVisible();
    }
  });

  for (const how of ["refuses", "is full"]) {
    test(`a browser whose storage ${how} can still play`, async ({ page, relay }) => {
      const code = await relay.host();
      await page.addInitScript((how) => {
        const no = () => { throw new DOMException("no", how === "is full" ? "QuotaExceededError" : "SecurityError"); };
        if (how === "is full") Storage.prototype.setItem = no;
        else Object.defineProperty(window, "localStorage", { configurable: true, get: no });
      }, how);
      await join(page, code, "Mum");
      await expect(page.locator("[data-people]")).toBeVisible();
      await plus(page, "Mum").click();
      await expect.poll(() => relay.stroke(code, MUM)).toBe(1);
      await page.locator("[data-next]").click();
      await expect(hole(page)).toHaveText("3");
    });
  }
});

test("every language's scorer works, and fits a phone", async ({ site, relay }, info) => {
  test.skip(info.project.name !== "iphone" && info.project.name !== "firefox", "one phone and one other engine are enough");
  test.setTimeout(120_000);
  const code = await relay.host((d) => player(d, "long", "Maximiliana Featherston"), null);
  for (const lang of ["de", "ar", "ta", "ja", "ru", "fi", "ml", "zh-hant"]) {
    const { page, context } = await site.open({ viewport: { width: 320, height: 640 } });
    await page.goto(`/${lang}/join/?c=${code}`);
    const fits = async (where) => expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), `${lang} ${where}`).toBeLessThanOrEqual(0);
    await page.locator("[data-start]").click(); await expect(screen(page, "who")).toBeVisible(); await fits("who");
    await page.locator("[data-watch]").click(); await plus(page, "Dad").click(); await fits("scorer");
    await page.locator("[data-show-results]").click(); await expect(screen(page, "results")).toBeVisible(); await fits("results");
    await context.close();
  }
});

test("every screen meets WCAG AA, with only black on the green", async ({ page, relay }, info) => {
  test.skip(!["chrome", "iphone"].includes(info.project.name), "the same checks whatever the browser");
  const code = await relay.host();
  const look = async (where) => {
    await settle(page);
    const { violations } = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
    expect(violations.map((v) => `${v.id}: ${v.nodes.slice(0, 3).map((n) => n.target.join(" ") + " " + (n.any[0]?.message ?? "")).join(" | ")}`), where).toEqual([]);
    expect(await greenTextProblems(page), where).toEqual([]);
  };
  await page.goto(`/join/?c=${code}`);
  await expect(page.locator("[data-invite-game]")).toBeVisible(); await look("invite");
  await join(page, code); await look("who are you");
  await page.locator("[data-add-name]").fill("Mum"); await page.locator("[data-add]").click();
  await expect(page.locator("dialog")).toBeVisible(); await look("same name");
  await page.locator("dialog button[value=yes]").click(); await settled(page, relay, code, MUM); await plus(page, "Mum").click(); await look("scorer");
  await page.locator("[data-show-results]").click(); await look("results");
  await page.goto(`/join/?c=${newCode()}`); await expect(screen(page, "error")).toBeVisible(); await look("error");
  // And the green check does notice white on turf.
  await page.evaluate(() => { const p = document.createElement("p"); p.textContent = "White"; p.style.cssText = "background: var(--turf); color: #fff"; document.body.prepend(p); });
  expect(await greenTextProblems(page)).toHaveLength(1);
});
