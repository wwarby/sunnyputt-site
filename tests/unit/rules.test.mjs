// The scorer's pure rules (assets/js/play.js). The merge and access fixtures are the ones the apps and the relay are
// tested with, so all of them agree about every game.
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { existsSync, readFileSync } from "node:fs";

const rules = createRequire(import.meta.url)("../../assets/js/play.js");
const at = (path) => new URL(path, import.meta.url);
const read = (path) => JSON.parse(readFileSync(at(path), "utf8"));
const { a, b, merged } = read("../fixtures/merge.json");
const access = read("../fixtures/access.json");
const plain = (v) => JSON.parse(JSON.stringify(v));

test("two copies of a game merge to the same thing whichever way round", () => {
  assert.deepEqual(plain(rules.merge(a, b)), merged);
  assert.deepEqual(plain(rules.merge(b, a)), merged);
  assert.deepEqual(plain(rules.merge(merged, merged)), merged);
  assert.deepEqual(rules.merge(null, a), a);
  assert.deepEqual(rules.merge(a, null), a);
});

test("another game's copy is never merged in", () => assert.deepEqual(rules.merge(a, { ...b, id: "other" }), a));

for (const c of access.cases) {
  test(`access: ${c.name}`, () => assert.deepEqual(plain(rules.merge(access.base, rules.permitted(c.incoming, access.base, c.role, c.player))), c.merged));
}

const app = "../../../sunnyputt/Packages/GolfKit/Tests/GolfKitTests/Fixtures/";
test("the fixtures are the apps' own", { skip: !existsSync(at(app)) && "the app repo isn't here" }, () => {
  for (const f of ["merge.json", "access.json"]) assert.deepEqual(read(`../fixtures/${f}`), read(app + f), f);
});

test("the code is found in every kind of link people send", () => {
  for (const raw of ["K7PQR2", "k7pqr2", "K7P-QR2", "k7p qr2", " K7PQR2 ", "K7PQR2 Join our mini golf game on Sunny Putt", "K7PQR2\nJoin our game", "K7P QR2 Join us", "K7PQR2.", "Join us: K7PQR2"]) {
    assert.equal(rules.codeFrom(raw), "K7PQR2", JSON.stringify(raw));
  }
  // 0, 1, I, L and O are never in a code: they look like each other.
  for (const raw of [null, undefined, "", "K7PQR", "K7PQR0", "IL01OO", "<script>", "🎉🎉🎉"]) assert.equal(rules.codeFrom(raw), null, JSON.stringify(raw));
});

test("a hole counts the capped strokes less the handicap, never below 1", () => {
  assert.equal(rules.counted(12, 9, 0), 9);
  assert.equal(rules.counted(12, null, 0), 12);
  assert.equal(rules.counted(12, 9, 2), 7);
  assert.equal(rules.counted(2, 9, 5), 1);
  assert.equal(rules.counted(3, 9, undefined), 3);
});

const stamp = { time: 1, device: "t" };
function game({ scores, settings = {}, handicaps = {}, order = Object.keys(scores) }) {
  const reg = (value) => ({ value, stamp });
  const doc = { id: "g", name: reg("G"), currentHole: reg(1), finishedAt: reg(null), order: reg(order), players: {}, strokes: {}, settings: reg({ holeCount: 9, strokeCap: 9, parEnabled: false, defaultPar: 2, parOverrides: {}, ...settings }) };
  Object.entries(scores).forEach(([id, holes], i) => {
    doc.players[id] = reg({ id, name: id, colorIndex: i, handicap: handicaps[id] ?? 0 });
    holes.forEach((s, h) => { if (s != null) doc.strokes[`${id}#${h + 1}`] = reg(s); });
  });
  return doc;
}
const table = (g) => rules.standings(game(g)).map((l) => [l.p.id, l.pos, l.total, l.toPar]);

test("standings: lowest wins, ties share a place and the next place is skipped", () => {
  assert.deepEqual(table({ scores: { Ann: [3, 3], Bob: [2, 2], Cat: [2, 2], Dan: [4, 4] } }), [["Bob", 1, 4, null], ["Cat", 1, 4, null], ["Ann", 3, 6, null], ["Dan", 4, 8, null]]);
});
test("standings: mid-game, players are compared per hole played, and those yet to play come last", () => {
  assert.deepEqual(table({ scores: { New: [], Ann: [3], Bob: [2, 2] } }).map((l) => l[0]), ["Bob", "Ann", "New"]);
});
test("standings: with par on, by strokes against par, hole by hole", () => {
  assert.deepEqual(table({ scores: { Ann: [3, 3], Bob: [2, 4] }, settings: { parEnabled: true, parOverrides: { 1: 4 } }, handicaps: { Bob: 1 } }), [["Bob", 1, 4, -2], ["Ann", 2, 6, 0]]);
});
test("players: in the host's order, then anyone the order has missed, by name; removed ones gone", () => {
  const g = game({ scores: { Zed: [], Amy: [], Mum: [], Gone: [] }, order: ["Mum", "Mum", "Nobody"] });
  g.players.Gone.value = null;
  assert.deepEqual(rules.players(g).map((p) => p.id), ["Mum", "Amy", "Zed"]);
});

test("names stay as typed: no $ patterns, no halved emoji", () => {
  for (const name of ["Ca$$h", "$&", "$'", "{name}"]) assert.equal(rules.fmt("{name} wins!", name), `${name} wins!`);
  assert.equal(rules.cleanName("  Mary \n Ann  "), "Mary Ann");
  assert.equal(rules.cleanName("a".repeat(23) + "😀"), "a".repeat(23));
  assert.equal(rules.cleanName("   "), "");
  assert.equal(rules.initial("mum"), "M");
  assert.equal(rules.initial("🦄 Amy"), "🦄");
  assert.equal(rules.initial("👩‍👧 x"), "👩‍👧");
  assert.equal(rules.initial("élan"), "É");
  assert.equal(rules.initial(""), "?");
});

test("only a whole game is used, whatever storage or the network hands over", () => {
  assert.ok(rules.usable(a));
  for (const bad of [null, undefined, 5, "x", [], {}, { ...a, settings: undefined }, { ...a, order: { stamp, value: null } }, { ...a, players: null }, { ...a, strokes: undefined }]) assert.ok(!rules.usable(bad), JSON.stringify(bad)?.slice(0, 40));
});
