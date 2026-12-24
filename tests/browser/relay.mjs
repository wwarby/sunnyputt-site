// The relay the scorer tests play against, in two forms with one interface:
//   StubRelay  a stand-in that lives in the test, so the suite needs nothing but this repo;
//   RealRelay  the real one, run locally from the app repo when RELAY_DIR is set.
// Run the suite both ways after changing the scorer, which also proves the stand-in is faithful.
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { expect } from "@playwright/test";
import { RELAY_PORT } from "./playwright.config.mjs";

const { merge, permitted } = createRequire(import.meta.url)("../../assets/js/play.js");
const fixture = JSON.parse(readFileSync(new URL("../fixtures/merge.json", import.meta.url), "utf8")).a;
export const RELAY = "https://sunnyputt-relay.wwarby.com";
export const HOST_KEY = "host-key-for-the-e2e-tests";
export const DAD = "00000000-0000-0000-0000-000000000001";
export const MUM = "00000000-0000-0000-0000-000000000002";
const ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
export const newCode = () => Array.from({ length: 6 }, () => ALPHABET[Math.floor(Math.random() * ALPHABET.length)]).join("");
const CORS = { "access-control-allow-origin": "https://sunnyputt.wwarby.com", "access-control-allow-headers": "content-type, x-sunny-key", "access-control-allow-methods": "GET, POST, OPTIONS" };

class Relay {
  /** Shares a game, as the host's phone does. `edit` changes the starting document; no key means an open game. */
  async host(edit = (d) => d, key = HOST_KEY) {
    const code = newCode();
    const doc = edit(structuredClone({ ...fixture, code, id: randomUUID() }));
    const made = await this.request("PUT", `/v1/games/${code}`, key, doc);
    expect(made.status, "game created").toBe(201);
    return code;
  }
  async doc(code) { return (await this.request("GET", `/v1/games/${code}`)).json; }
  async stroke(code, player, hole = 2) { return (await this.doc(code)).strokes[`${player}#${hole}`]?.value; }
  async room(code) { return (await this.request("GET", `/v1/games/${code}/room`, HOST_KEY)).json; }
  async picked(code, player) { return (await this.room(code)).people.some((p) => p.player === player); }
  async release(code, player) { expect((await this.request("POST", `/v1/games/${code}/room`, HOST_KEY, { type: "release", player })).status).toBe(200); }

  /** A phone with the app: it talks to the relay over the same socket the apps use. */
  async phone(code, key = HOST_KEY) {
    let doc;
    const wire = await this.open(code, (raw) => { const m = JSON.parse(raw); if (m.type === "doc") doc = m.doc; });
    wire.send(JSON.stringify({ type: "hello", key }));
    await expect.poll(() => !!doc).toBe(true);
    return {
      get doc() { return doc; },
      set(path, value) {
        const next = structuredClone(doc), [field, entry] = path.split(".");
        const before = entry ? next[field][entry] : next[field];
        const register = { value, stamp: { time: Math.max(Date.now(), (before?.stamp.time ?? 0) + 1), device: "phone" } };
        if (entry) next[field][entry] = register; else next[field] = register;
        doc = next;
        wire.send(JSON.stringify({ type: "doc", doc: next }));
      },
      close: () => wire.close(),
    };
  }

  /** Puts the relay behind a browser's own address for it, with a signal that can be lost. */
  async serve(context) {
    const signal = { lost: false, slow: 0, wires: new Set(), requests: 0, sockets: 0 };
    await context.route(`${RELAY}/v1/games/**`, async (route) => {
      signal.requests++;
      if (signal.lost) return route.abort("internetdisconnected");
      if (signal.hang) return;
      const request = route.request(), url = new URL(request.url());
      const answer = signal.answer ?? await this.request(request.method(), url.pathname, request.headers()["x-sunny-key"], request.postDataJSON());
      return route.fulfill({ status: answer.status, headers: { ...CORS, "content-type": "application/json" }, body: answer.raw ?? JSON.stringify(answer.json) });
    });
    await context.routeWebSocket(`${RELAY.replace("http", "ws")}/v1/games/**`, async (ws) => {
      signal.sockets++;
      if (signal.lost) await new Promise(() => {}); // with no signal a connection hangs rather than failing
      const waiting = []; let wire;
      const entry = { drop: () => { wire?.close(); return ws.close({ code: 1001 }); } };
      ws.onMessage((raw) => { if (wire) wire.send(raw); else waiting.push(raw); });
      ws.onClose((code) => { signal.wires.delete(entry); wire?.close(); return ws.close({ code: code === 1005 ? undefined : code }).catch(() => {}); });
      signal.wires.add(entry);
      try {
        wire = await this.open(new URL(ws.url()).pathname.split("/")[3], (raw) => ws.send(raw), (code) => { signal.wires.delete(entry); ws.close({ code }).catch(() => {}); });
        waiting.splice(0).forEach((raw) => wire.send(raw));
      } catch { await ws.close({ code: 4404 }).catch(() => {}); }
    });
    return signal;
  }
}

/** Follows relay/PROTOCOL.md in the app repo, as far as a browser can see. */
export class StubRelay extends Relay {
  games = new Map();

  async request(method, path, key, body) {
    const [, , , code, room] = path.split("/"), game = this.games.get(code);
    if (method === "PUT") {
      if (game) return { status: 409, json: {} };
      this.games.set(code, { doc: body, host: key ?? null, claims: {}, wires: new Set() });
      return { status: 201, json: body };
    }
    if (!game) return { status: 404, json: { error: "not found" } };
    if (!room) return { status: 200, json: game.doc };
    if (method === "POST") {
      const outcome = this.command(game, body, key);
      if (outcome !== "ok") return { status: 409, json: { error: outcome } };
    }
    return { status: 200, json: this.roomAs(game, key) };
  }

  expire(code) {
    const game = this.games.get(code);
    this.games.delete(code);
    game.wires.forEach((w) => w.closed(4404));
  }

  async open(code, heard, closed = () => {}) {
    const game = this.games.get(code);
    if (!game) throw new Error("404");
    const wire = { key: null, heard, closed };
    game.wires.add(wire);
    heard(JSON.stringify({ type: "doc", doc: game.doc }));
    return {
      send: (raw) => { if (game.wires.has(wire)) this.message(game, wire, JSON.parse(raw)); },
      close: () => { if (game.wires.delete(wire)) this.announce(game); },
    };
  }

  message(game, wire, m) {
    if (m.type === "hello") { wire.key = m.key; return this.announce(game); }
    if (m.type === "doc") {
      if (m.doc.id !== game.doc.id) return;
      const role = this.role(game, wire.key), before = JSON.stringify(game.doc);
      const next = merge(game.doc, permitted(m.doc, game.doc, role, this.pick(game, wire.key)));
      const refused = JSON.stringify(merge(game.doc, m.doc)) !== JSON.stringify(next);
      const missing = Object.values(next.players).map((r) => r.value).filter((p) => p && !next.order.value.includes(p.id)).map((p) => p.id);
      if (role === "viewer" && missing.length) next.order = { value: [...next.order.value, ...missing], stamp: { time: Math.max(Date.now(), next.order.stamp.time + 1), device: "relay" } };
      game.doc = next;
      wire.heard(JSON.stringify({ type: "doc", doc: next, ...(refused ? { replace: true } : {}) }));
      if (JSON.stringify(next) !== before) for (const w of game.wires) if (w !== wire) w.heard(JSON.stringify({ type: "doc", doc: next }));
      return;
    }
    const outcome = this.command(game, m, wire.key);
    if (outcome !== "ok") wire.heard(JSON.stringify({ type: "refused", request: m.type, reason: outcome }));
  }

  command(game, m, key) {
    if (!key) return "noKey";
    if (m.type === "claim") {
      if (!game.doc.players[m.player]?.value) return "noPlayer";
      if (game.claims[m.player] && game.claims[m.player] !== key) return "taken";
      delete game.claims[this.pick(game, key)];
      game.claims[m.player] = key;
    } else {
      const player = m.player ?? this.pick(game, key);
      if (!game.claims[player] || (game.claims[player] !== key && key !== game.host)) return "notAllowed";
      delete game.claims[player];
    }
    this.announce(game);
    return "ok";
  }

  pick(game, key) { return Object.keys(game.claims).find((p) => key && game.claims[p] === key) ?? null; }
  role(game, key) {
    if (game.host === null) return "cohost";
    if (key === game.host) return "host";
    return game.doc.coHosts?.value ? "cohost" : this.pick(game, key) ? "player" : "viewer";
  }
  roomAs(game, key) {
    const online = [...game.wires].map((w) => w.key), keys = new Set([game.host, ...Object.values(game.claims), ...online].filter(Boolean));
    const people = [...keys].map((k) => ({ role: this.role(game, k), player: this.pick(game, k), online: online.includes(k), ...(k === key ? { you: true } : {}) }));
    online.filter((k) => !k).forEach(() => people.push({ role: this.role(game, null), player: null, online: true }));
    return { type: "room", you: { role: this.role(game, key), player: this.pick(game, key) }, coHosts: game.host === null || !!game.doc.coHosts?.value, people };
  }
  announce(game) { for (const w of game.wires) w.heard(JSON.stringify(this.roomAs(game, w.key))); }
}

export class RealRelay extends Relay {
  base = `http://127.0.0.1:${RELAY_PORT}`;
  async request(method, path, key, body) {
    const r = await fetch(this.base + path, { method, body: body ? JSON.stringify(body) : undefined, headers: { "content-type": "application/json", ...(key ? { "x-sunny-key": key } : {}) } });
    return { status: r.status, json: await r.json() };
  }
  open(code, heard, closed = () => {}) {
    const ws = new WebSocket(`${this.base.replace("http", "ws")}/v1/games/${code}/ws`);
    return new Promise((resolve, reject) => {
      ws.onmessage = (e) => heard(String(e.data));
      ws.onclose = (e) => closed(e.code >= 4000 ? e.code : 1001);
      ws.onerror = () => reject(new Error("the relay refused the socket"));
      ws.onopen = () => resolve({ send: (raw) => ws.send(raw), close: () => { ws.onclose = null; ws.close(); } });
    });
  }
}
