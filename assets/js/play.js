/* Sunny Putt in the browser: the scorer friends use when they open an invite link on a
   phone without the app (Android, or an iPhone before the App Clip loads). They tap
   "Play in your browser", pick their name or add themselves, and score live.

   It speaks the same protocol as the apps (see relay/src/index.ts in the app repo):
   the game is a document of last-writer-wins registers; we merge every copy we see
   and send ours back over a WebSocket. Writes are stamped so they beat what they
   replace even when this phone's clock is behind. The game is kept in
   localStorage so a reload or a dead spot on the course loses nothing. */
(function () {
  'use strict';
  var COLOURS = ['#FF4F8B', '#FF7A2F', '#FFC83D', '#3BA7FF', '#A27BFF', '#16C2B0'];
  var MAX_STROKES = 99, MAX_PLAYERS = 6, MAX_NAME = 24;
  var doc = null;
  // The pure parts, for the unit tests (tests/unit/rules.test.mjs). Browsers have no `module`.
  if (typeof module === 'object' && module.exports) {
    module.exports = {
      codeFrom: codeFrom, merge: merge, permitted: permitted, counted: counted, usable: usable, initial: initial, cleanName: cleanName, fmt: fmt,
      standings: function (d) { doc = d; return standings(); }, players: function (d) { doc = d; return players(); }
    };
    return;
  }

  var page = document.querySelector('[data-join]');
  var root = document.querySelector('[data-play]');
  if (!page || !root) return;

  var RELAY = root.getAttribute('data-relay').replace(/\/$/, '');
  var text = JSON.parse(document.getElementById('play-text').textContent);
  var joinText = JSON.parse(document.getElementById('play-join-text').textContent);
  var demo = JSON.parse(document.getElementById('play-demo-text').textContent);
  var reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var $ = function (s) { return page.querySelector(s); };
  var apps = $('[data-apps]');

  var code = codeFrom(new URLSearchParams(location.search).get('c'));
  if (!code) { screen('nocode'); return; }
  // Tidy the address bar, so a reload or a re-share carries just the code.
  if (new URLSearchParams(location.search).get('c') !== code && history.replaceState) {
    var tidy = new URLSearchParams(location.search); tidy.set('c', code);
    history.replaceState(history.state, '', location.pathname + '?' + tidy.toString() + location.hash);
  }

  // The code is for typing into the app: shown small, and a tap copies it.
  var copyBtn = $('[data-copy]');
  $('[data-code]').textContent = code.slice(0, 3) + ' ' + code.slice(3);
  copyBtn.hidden = false;
  copyBtn.addEventListener('click', function () {
    var done = function () {
      var c = $('[data-copied]'); c.textContent = joinText.copied; copyBtn.classList.add('is-copied');
      clearTimeout(done.t); done.t = setTimeout(function () { c.textContent = ''; copyBtn.classList.remove('is-copied'); }, 1800);
    };
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(code).then(done, fallback);
    else fallback();
    function fallback() {
      var ta = document.createElement('textarea'); ta.value = code; ta.setAttribute('readonly', ''); ta.style.position = 'fixed'; ta.style.opacity = '0';
      document.body.appendChild(ta); ta.select();
      try { document.execCommand('copy'); done(); } catch (e) { /* nothing to do */ }
      ta.remove();
    }
  });

  // Storage that may be refused (cookies blocked, private mode) or full: the game still
  // plays, it just isn't kept for next time.
  var store = {
    get: function (k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
    set: function (k, v) { try { localStorage.setItem(k, v); } catch (e) { /* not kept */ } },
    remove: function (k) { try { localStorage.removeItem(k); } catch (e) { /* wasn't kept */ } }
  };
  // A stable id for this browser, used to break ties between writes.
  var device = store.get('sunnyputt.device');
  if (!device) {
    device = 'web-' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
    store.set('sunnyputt.device', device);
  }
  var storeKey = 'sunnyputt.game.' + code;
  // Who this browser plays as: a player id, WATCH for "just keeping score", or nothing yet.
  var meKey = storeKey + '.me', ackKey = storeKey + '.acked', WATCH = '-';
  // This browser's secret key: who it is in every game, so the player it picked stays
  // its own after a reload or a dead spot (relay/PROTOCOL.md in the app repo).
  var KEY_RE = /^[A-Za-z0-9_-]{16,128}$/, key = store.get('sunnyputt.key');
  if (!key || !KEY_RE.test(key)) {
    var kb = new Uint8Array(24); (window.crypto || window.msCrypto).getRandomValues(kb);
    key = btoa(String.fromCharCode.apply(null, kb)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    store.set('sunnyputt.key', key);
  }
  var me = store.get(meKey);
  // The pick the relay last confirmed for this browser. A different pick made offline is
  // claimed on reconnect; the confirmed one is not, so a pick the host freed meanwhile stays free.
  var acked = store.get(ackKey);

  /* ---- Words ---- */
  // Joined, not replace()d, so a name like "Ca$$h" or "$&" stays as it was typed.
  function fmt(s, name) { return String(s).split('{name}').join(name); }
  // The first whole character of a name, for its badge: an emoji is more than one unit.
  function initial(name) {
    var s = String(name || '').trim(), first;
    try { first = new Intl.Segmenter().segment(s)[Symbol.iterator]().next().value; first = first && first.segment; }
    catch (e) { first = Array.from(s)[0]; }
    return (first || '?').toUpperCase();
  }
  // Tidied and no longer than the apps allow, never cutting an emoji in half.
  function cleanName(raw) {
    return String(raw).replace(/\s+/g, ' ').trim().slice(0, MAX_NAME).replace(/[\uD800-\uDBFF]$/, '').trim();
  }

  /* ---- The document: merge rules identical to GolfKit and the relay ---- */
  // The join code from the link's c= value. Some apps glue the share message onto the
  // link ("?c=E9ABPC Join our mini golf game…"), so take the first code-shaped word
  // rather than the whole value. Case, spaces and dashes don't matter ("k7p-qr2").
  function codeFrom(raw) {
    var C = '[23456789ABCDEFGHJKMNPQRSTUVWXYZ]', six = new RegExp('^' + C + '{6}$'), three = new RegExp('^' + C + '{3}$');
    var s = String(raw || '').toUpperCase(), whole = s.replace(/[\s-]/g, '');
    if (six.test(whole)) return whole;
    var words = s.split(/[^0-9A-Z]+/).filter(Boolean);
    for (var i = 0; i < words.length; i++) {
      if (six.test(words[i])) return words[i];
      if (three.test(words[i]) && three.test(words[i + 1] || '')) return words[i] + words[i + 1];
    }
    // Glued on with nothing between ("E9ABPCJoin…"): a code-shaped start is the best guess.
    var head = (words[0] || '').slice(0, 6);
    return six.test(head) ? head : null;
  }
  // A whole game, not something half-written or left by another version.
  function usable(d) {
    if (!d || typeof d !== 'object' || typeof d.id !== 'string') return false;
    var whole = ['name', 'settings', 'order', 'currentHole', 'finishedAt'].every(function (f) { return d[f] && typeof d[f] === 'object' && d[f].stamp; });
    return whole && !!d.settings.value && Array.isArray(d.order.value) && !!d.players && typeof d.players === 'object' && !!d.strokes && typeof d.strokes === 'object';
  }
  function newer(a, b) { return a.time !== b.time ? a.time > b.time : a.device > b.device; }
  function mergeReg(a, b) { if (!a) return b; if (!b) return a; return newer(b.stamp, a.stamp) ? b : a; }
  function mergeMap(a, b) {
    var out = {}, k;
    for (k in a) out[k] = a[k];
    for (k in b) out[k] = mergeReg(out[k], b[k]);
    return out;
  }
  function merge(a, b) {
    if (!a) return b; if (!b) return a;
    if (a.id !== b.id) return a;
    var out = {}, k;
    for (k in a) out[k] = a[k];
    out.createdAt = Math.min(a.createdAt, b.createdAt);
    out.format = Math.max(a.format, b.format);
    var codes = [a.code, b.code].filter(function (c) { return typeof c === 'string'; }).sort();
    if (codes.length) out.code = codes[0];
    ['name', 'settings', 'order', 'currentHole', 'finishedAt'].forEach(function (f) { out[f] = mergeReg(a[f], b[f]); });
    ['players', 'strokes'].forEach(function (f) { out[f] = mergeMap(a[f] || {}, b[f] || {}); });
    var co = mergeReg(a.coHosts, b.coHosts); if (co) out.coHosts = co; else delete out.coHosts;
    return out;
  }
  /* ---- Who may change what: the relay's rules (relay/src/access.ts) ---- */
  // The part of `mine` this browser may write, laid over `base`: what the relay would keep.
  function permitted(mine, base, role, player) {
    if (role === 'host') return mine;
    var out = {}, k, f;
    for (k in mine) out[k] = mine[k];
    ['name', 'settings', 'order', 'currentHole', 'finishedAt', 'coHosts'].forEach(function (f) {
      if (role === 'cohost' && f !== 'coHosts') return;
      if (base[f]) out[f] = base[f]; else delete out[f];
    });
    var canAdd = role === 'viewer' && Object.keys(base.players).filter(function (id) { return base.players[id].value; }).length < MAX_PLAYERS;
    out.players = {}; out.strokes = {};
    for (k in mine.players) {
      var v = mine.players[k].value;
      if (role === 'cohost') out.players[k] = mine.players[k];
      else if (canAdd && !base.players[k] && v && v.id === k && String(v.name || '').trim()) { out.players[k] = mine.players[k]; canAdd = false; }
    }
    for (k in mine.strokes) {
      if (role === 'cohost' || (role === 'player' && player && k.indexOf(player + '#') === 0)) out.strokes[k] = mine.strokes[k];
    }
    return out;
  }

  function stampAfter(prev) {
    return { time: Math.max(Date.now(), prev ? prev.time + 1 : 0), device: device };
  }

  /* ---- Reading the game, the same arithmetic as GolfKit's Scoring ---- */
  function settings() {
    var s = doc.settings.value;
    return { holes: s.holeCount, cap: s.strokeCap == null ? null : s.strokeCap, parOn: !!s.parEnabled, par: s.defaultPar, overrides: s.parOverrides || {} };
  }
  function parFor(h) { var s = settings(); return s.parOn ? (s.overrides[String(h)] || s.par) : null; }
  function counted(raw, cap, handicap) { return Math.max(1, (cap == null ? raw : Math.min(raw, cap)) - Math.max(0, handicap || 0)); }
  function players() {
    var live = {}, out = [], seen = {}, k;
    for (k in doc.players) { var p = doc.players[k].value; if (p) live[p.id] = p; }
    doc.order.value.forEach(function (id) { if (live[id] && !seen[id]) { out.push(live[id]); seen[id] = 1; } });
    Object.keys(live).map(function (id) { return live[id]; })
      .sort(function (a, b) { return a.name < b.name ? -1 : a.name > b.name ? 1 : (a.id < b.id ? -1 : 1); })
      .forEach(function (p) { if (!seen[p.id]) out.push(p); });
    return out;
  }
  function cellKey(id, hole) { return id + '#' + hole; }
  function strokes(id, hole) { var r = doc.strokes[cellKey(id, hole)]; return r ? r.value : null; }
  function standings() {
    var s = settings(), list = players();
    var lines = list.map(function (p, i) {
      var total = 0, played = 0, par = 0;
      for (var h = 1; h <= s.holes; h++) {
        var raw = strokes(p.id, h);
        if (raw == null) continue;
        total += counted(raw, s.cap, p.handicap); played++; par += parFor(h) || 0;
      }
      var toPar = s.parOn ? total - par : null;
      var key = played === 0 ? Infinity : (s.parOn ? toPar : total / played);
      return { p: p, i: i, total: total, played: played, toPar: toPar, key: key };
    });
    lines.sort(function (a, b) { return a.key !== b.key ? a.key - b.key : a.i - b.i; });
    lines.forEach(function (l, k) { l.pos = k > 0 && l.key === lines[k - 1].key ? lines[k - 1].pos : k + 1; });
    return lines;
  }
  // "2 under par" reads more easily than "−2".
  function vsPar(n) { return n === 0 ? demo.score_even : (n > 0 ? demo.score_over : demo.score_under).replace('{n}', Math.abs(n)); }
  // Two label/value lines under the name: Total 4, Par 2 under (no par line when the game has no par).
  function stats(el, total, toPar, hasPar) {
    el.innerHTML = '';
    var rows = [[demo.score_total, total]];
    if (hasPar) rows.push([demo.par, toPar == null ? null : vsPar(toPar), toPar]);
    rows.forEach(function (row) {
      var k = document.createElement('span'), v = document.createElement('span');
      k.className = 'prow__k'; k.textContent = row[0];
      v.className = 'prow__v'; v.textContent = row[1] == null ? '–' : row[1];
      if (row[2] != null) v.classList.add(row[2] < 0 ? 'is-under' : row[2] > 0 ? 'is-over' : 'is-even');
      el.appendChild(k); el.appendChild(v);
    });
  }

  /* ---- State, storage and the relay connection ---- */
  var hole = 1, gone = false, socket = null, retry = 0, retryTimer = 0, dirty = false;
  // Who's here, from the relay: {you: {role, player}, coHosts, people: [{role, player, online, you}]}.
  var room = null, pendingClaim = null, takenName = null;
  function coHostsOn() { return room ? !!room.coHosts : !!(doc && doc.coHosts && doc.coHosts.value); }
  function myPlayer() { return me && me !== WATCH ? me : null; }
  // What this browser may do: everything as a co-host, otherwise only its own player's strokes.
  function role() {
    if (room) return room.you.role;
    return coHostsOn() ? 'cohost' : myPlayer() ? 'player' : 'viewer';
  }
  function canScore(id) {
    var r = role();
    return r === 'host' || r === 'cohost' || (r === 'player' && id === myPlayer());
  }
  function takenBy() {
    var t = {};
    (room ? room.people : []).forEach(function (p) { if (p.player && !p.you) t[p.player] = 1; });
    return t;
  }
  try { doc = JSON.parse(store.get(storeKey)); } catch (e) { doc = null; }
  if (!usable(doc)) doc = null;
  // The hole this browser was on, so a reload or a locked phone comes back to it.
  var holeKey = storeKey + '.hole', savedHole = parseInt(store.get(holeKey), 10);
  if (doc && savedHole > 0) hole = savedHole;

  function save() { store.set(storeKey, JSON.stringify(doc)); }

  function status(kind) {
    var el = $('[data-play-status]');
    el.textContent = kind === 'live' ? text.live : kind === 'offline' ? text.offline : '';
    el.className = 'play__status' + (kind ? ' is-' + kind : '');
  }
  // One panel at a time. The scene's heading and the app download stay up while
  // the friend decides; once they are playing, the scorer gets the room.
  var current = null;
  // Anonymous usage counts (window.usage, the analytics script): each step of the
  // join funnel once per page view, never names, codes or scores.
  // (screen() can run before this line does, so the set is made on first use.)
  var seenScreens;
  function screen(name) {
    seenScreens = seenScreens || {};
    if (!seenScreens[name]) { seenScreens[name] = 1; if (window.usage) window.usage.track('scorer_screen', { screen: name }); }
    current = name;
    ['nocode', 'start', 'loading', 'error', 'who', 'scorer', 'results'].forEach(function (n) {
      var el = page.querySelector('[data-screen="' + n + '"]'); if (el) el.hidden = n !== name;
    });
    apps.hidden = !(name === 'nocode' || name === 'start' || name === 'error');
    page.classList.toggle('is-playing', name === 'scorer' || name === 'results');
  }
  function fail(kind) {
    if (window.usage) window.usage.track('scorer_error', { kind: kind === 'notfound' ? 'not_found' : 'failed' });
    $('[data-error]').textContent = kind === 'notfound' ? text.not_found : text.failed;
    screen('error');
  }

  // The game's name, holes and players under the heading, so the invite says whose game it is.
  function describe(d) {
    if (!usable(d)) return;
    var names = [], k;
    for (k in d.players) if (d.players[k].value) names.push(d.players[k].value.name);
    var game = $('[data-invite-game]'), meta = $('[data-invite-meta]');
    game.textContent = (d.name && d.name.value) || '';
    game.hidden = !game.textContent;
    var bits = [joinText.holes.replace('{n}', d.settings.value.holeCount)];
    if (names.length) bits.push(joinText.with_players.split('{names}').join(listOf(names)));
    meta.textContent = bits.join(' · ');
    meta.hidden = false;
  }
  function listOf(names) {
    try { return new Intl.ListFormat(document.documentElement.lang || 'en', { type: 'conjunction' }).format(names); }
    catch (e) { return names.join(', '); }
  }

  // The relay's copy, or null when it has no such game. A weak signal can leave a request
  // hanging for minutes, so it's given up on: sooner when we have our own copy to show.
  function download() {
    var stop = window.AbortController ? new AbortController() : null;
    var timer = setTimeout(function () { if (stop) stop.abort(); }, doc ? 6000 : 15000);
    var done = function () { clearTimeout(timer); };
    var got = fetch(RELAY + '/v1/games/' + code, { cache: 'no-store', signal: stop ? stop.signal : undefined }).then(function (r) {
      if (r.status === 404) return null;
      if (!r.ok) throw 'failed';
      return r.json().then(function (d) { if (!usable(d)) throw 'failed'; return d; });
    });
    got.then(done, done);
    return got;
  }
  function start() {
    screen('loading');
    download().then(function (remote) {
      if (!remote && !doc) throw 'notfound';
      // The code now belongs to another game: ours has long been cleared.
      if (remote && doc && remote.id !== doc.id) { doc = null; savedHole = 0; forget(); setAcked(null); }
      var first = !doc;
      doc = merge(doc, remote);
      if (first || !(savedHole > 0)) hole = Math.min(doc.currentHole.value || 1, settings().holes);
      describe(doc);
      // Cleared from the relay: our own copy of the scores is all that's left, with nothing to sync to.
      if (!remote) { gone = true; status(''); results(); return; }
      save(); connect();
      show();
    }).catch(function (e) {
      if (doc && e !== 'notfound') { status('offline'); show(); retryLater(); return; }
      fail(e === 'notfound' ? 'notfound' : 'failed');
    });
  }
  // Where a friend with the game in hand belongs: the results once the host finishes,
  // "who are you?" until they have picked, otherwise the scorer.
  function show() {
    if (doc.finishedAt.value != null) return results();
    if (!me || (me !== WATCH && !playerById(me))) return who();
    render();
  }
  function playerById(id) { var r = doc.players[id]; return r && r.value; }

  /* ---- Who are you? ---- */
  function who() {
    screen('who');
    var list = players(), ul = $('[data-pick]'), taken = takenBy(), co = coHostsOn();
    $('[data-who-note]').textContent = takenName ? fmt(text.pick_taken, takenName) : co ? text.who_note : text.who_note_own;
    $('[data-watch]').textContent = co ? text.watch : text.watch_only;
    // Redrawn only when something in it changed, so news arriving mid-tap doesn't swallow the tap.
    var now = JSON.stringify([list, taken, me]);
    if (now !== who.shown) { who.shown = now; ul.innerHTML = ''; list.forEach(pick); }
    function pick(p) {
      var li = document.createElement('li'), b = document.createElement('button');
      b.type = 'button'; b.className = 'play__pick-btn';
      b.style.setProperty('--c', COLOURS[p.colorIndex % 6]);
      b.appendChild(badge(p));
      var nm = document.createElement('span'); nm.className = 'play__pick-name'; nm.textContent = p.name; b.appendChild(nm);
      if (p.id === me) b.setAttribute('aria-current', 'true');
      // Someone else's phone is scoring this player.
      if (taken[p.id]) {
        b.disabled = true; b.classList.add('is-taken');
        var tg = document.createElement('small'); tg.textContent = text.taken; b.appendChild(tg);
      }
      b.addEventListener('click', function () { choose(p.id); });
      li.appendChild(b); ul.appendChild(li);
    }
    var full = list.length >= MAX_PLAYERS;
    $('[data-add-form]').hidden = full;
    $('[data-full]').hidden = !full;
  }
  function choose(id) {
    var before = myPlayer();
    me = id; takenName = null;
    store.set(meKey, id);
    if (id !== WATCH) claim(id);
    else { pendingClaim = null; if (before) command({ type: 'release' }); }
    render();
    window.scrollTo({ top: 0, behavior: reduced ? 'auto' : 'smooth' });
  }
  function newId() {
    if (window.crypto && crypto.randomUUID) return crypto.randomUUID().toUpperCase();
    var h = '', b = new Uint8Array(16);
    (window.crypto || window.msCrypto).getRandomValues(b);
    b[6] = (b[6] & 0x0f) | 0x40; b[8] = (b[8] & 0x3f) | 0x80;
    for (var i = 0; i < 16; i++) h += (b[i] + 0x100).toString(16).slice(1);
    return (h.slice(0, 8) + '-' + h.slice(8, 12) + '-' + h.slice(12, 16) + '-' + h.slice(16, 20) + '-' + h.slice(20)).toUpperCase();
  }
  // Adds this friend as a player, the way the apps do (GolfKit's upsertPlayer):
  // the first free colour, no handicap, appended to the order.
  function addPlayer(name) {
    var list = players();
    if (list.length >= MAX_PLAYERS) return who();
    var used = list.map(function (p) { return p.colorIndex; }), colour = 0;
    while (colour < MAX_PLAYERS - 1 && used.indexOf(colour) >= 0) colour++;
    var id = newId(), prev = doc.players[id];
    doc.players[id] = { value: { colorIndex: colour, handicap: 0, id: id, name: name }, stamp: stampAfter(prev && prev.stamp) };
    // Someone scoring themselves can't add a name, so free that pick first (the relay takes
    // a socket's messages in order); offline, the reconnect does it.
    if (role() === 'player') command({ type: 'release' });
    // A co-host puts them in the order; otherwise the relay does (it keeps the order the host's).
    if (role() === 'cohost' || role() === 'host') {
      var order = doc.order.value.filter(function (x) { return x !== id; }).concat([id]);
      doc.order = { value: order, stamp: stampAfter(doc.order.stamp) };
    }
    save(); send(); describe(doc);
    choose(id);
  }
  var same = $('[data-same]'), sameMatch = null;
  $('[data-add-form]').addEventListener('submit', function (e) {
    e.preventDefault();
    var input = $('[data-add-name]'), name = cleanName(input.value);
    if (!name) { input.focus(); return; }
    // "Mum" when Mum is already playing is nearly always Mum, so ask before adding a second one.
    sameMatch = players().filter(function (p) { return p.name.trim().toLocaleLowerCase() === name.toLocaleLowerCase(); })[0];
    if (sameMatch && same.showModal) {
      $('[data-same-title]').textContent = fmt(text.same_title, sameMatch.name);
      same.returnValue = '';
      same.showModal();
      return;
    }
    input.value = '';
    addPlayer(name);
  });
  if (same.showModal) same.addEventListener('close', function () {
    if (same.returnValue === 'yes' && sameMatch) { $('[data-add-name]').value = ''; choose(sameMatch.id); }
    else { var input = $('[data-add-name]'); input.focus(); input.select(); }
  });
  $('[data-watch]').addEventListener('click', function () { choose(WATCH); });
  $('[data-change]').addEventListener('click', function () { who(); window.scrollTo({ top: 0, behavior: reduced ? 'auto' : 'smooth' }); });

  function connect() {
    clearTimeout(retryTimer);
    if (socket || gone) return;
    var ws;
    try { ws = new WebSocket(RELAY.replace(/^http/, 'ws') + '/v1/games/' + code + '/ws'); } catch (e) { retryLater(); return; }
    socket = ws;
    ws.onopen = function () {
      retry = 0; status('live');
      // Who we are first, so the relay applies our changes with our rights, and our copy while
      // we still hold the pick it last confirmed (scores made for it offline land). If we changed
      // pick offline, free the old one and send the copy again (a player can't add a new name);
      // then the new pick. A pick the relay already has needs no claim.
      ws.send(JSON.stringify({ type: 'hello', key: key }));
      send();
      if (acked && myPlayer() !== acked) { command({ type: 'release' }); send(); }
      if (myPlayer() && myPlayer() !== acked) claim(myPlayer());
    };
    ws.onmessage = function (e) {
      var m; try { m = JSON.parse(e.data); } catch (x) { return; }
      if (!m) return;
      if (m.type === 'notFound') { gone = true; ws.close(); return; }
      if (m.type === 'room') return onRoom(m);
      if (m.type === 'refused') return onRefused(m);
      if (m.type !== 'doc' || !usable(m.doc) || (doc && m.doc.id !== doc.id)) return;
      var wasFinished = doc && doc.finishedAt.value != null;
      // The relay refused part of our copy: take its copy, plus only what we may change. While
      // a new pick is on its way, keep everything: the copy goes again once it lands.
      doc = m.replace && doc && !pendingClaim ? merge(m.doc, permitted(doc, m.doc, role(), myPlayer())) : merge(doc, m.doc);
      save(); describe(doc);
      if (!wasFinished && doc.finishedAt.value != null) results();
      else if (current === 'results') results();
      else if (current === 'who') who();
      else if (current === 'scorer') render();
    };
    ws.onclose = function (e) {
      socket = null;
      // 4404: the game was cleared while we were connected.
      if (gone || (e && e.code === 4404)) { gone = true; status(''); return; }
      status('offline'); retryLater();
    };
    ws.onerror = function () { try { ws.close(); } catch (x) { /* already closed */ } };
  }
  function redraw() {
    if (current === 'who') who();
    else if (current === 'scorer') render();
  }
  function onRoom(m) {
    room = m;
    setAcked(m.you.player || null);
    // Our pick has landed: send our copy again, as scores made before it were refused.
    if (pendingClaim && m.you.player === pendingClaim) { pendingClaim = null; send(); }
    // Our pick has gone (the host let someone else score them, or they left the game): ask again.
    if (!pendingClaim && myPlayer() && m.you.player !== myPlayer()) {
      forget();
      if (current !== 'results') return who();
    }
    redraw();
  }
  function onRefused(m) {
    if (m.request !== 'claim') return;
    var p = pendingClaim && playerById(pendingClaim);
    pendingClaim = null;
    // Our copy was kept whole while the pick was on its way: send it again, so the relay's
    // answer trims what we may not change after all.
    send();
    takenName = m.reason === 'taken' && p ? p.name : null;
    forget();
    if (current !== 'results') who();
  }
  function setAcked(id) {
    acked = id;
    if (id) store.set(ackKey, id); else store.remove(ackKey);
  }
  function forget() {
    me = null;
    store.remove(meKey);
  }
  function command(m) {
    if (socket && socket.readyState === 1) socket.send(JSON.stringify(m));
  }
  // Picks a player. Sent again on every reconnect, so an offline pick still lands.
  function claim(id) {
    pendingClaim = id;
    command({ type: 'claim', player: id });
  }
  function retryLater() {
    clearTimeout(retryTimer);
    retryTimer = setTimeout(connect, Math.min(30000, 1000 * Math.pow(2, retry++)));
  }
  function send() {
    if (!socket || socket.readyState !== 1 || !doc) { dirty = true; return; }
    socket.send(JSON.stringify({ type: 'doc', doc: doc }));
    dirty = false;
  }
  // Back from a dead spot or a locked screen: don't sit out the backoff, and drop an
  // attempt that started while offline, which can hang instead of failing.
  function reconnectNow() {
    if (!doc || gone) return;
    retry = 0;
    if (socket && socket.readyState === 1) return;
    if (socket) {
      var stale = socket; socket = null;
      stale.onopen = stale.onmessage = stale.onclose = stale.onerror = null;
      try { stale.close(); } catch (e) { /* never opened */ }
    }
    connect();
  }
  window.addEventListener('online', reconnectNow);
  document.addEventListener('visibilitychange', function () { if (!document.hidden) reconnectNow(); });

  /* ---- Writing ---- */
  function setStrokes(id, h, value) {
    var key = cellKey(id, h), prev = doc.strokes[key];
    doc.strokes[key] = { value: value, stamp: stampAfter(prev && prev.stamp) };
    save(); send();
  }
  function change(id, delta) {
    if (!canScore(id)) return;
    var s = settings(), raw = strokes(id, hole), next;
    if (delta > 0) next = Math.min((raw || 0) + 1, s.cap == null ? MAX_STROKES : s.cap);
    else next = raw != null && raw > 1 ? raw - 1 : null;
    setStrokes(id, hole, next);
    render();
  }

  /* ---- Drawing ---- */
  function badge(p) {
    var b = document.createElement('span');
    b.className = 'prow__badge'; b.setAttribute('aria-hidden', 'true');
    paint(b, p);
    return b;
  }
  function paint(b, p) {
    b.style.setProperty('--c', COLOURS[p.colorIndex % 6]); b.style.background = COLOURS[p.colorIndex % 6];
    b.textContent = initial(p.name);
  }
  // Each player's row is made once and then kept up to date, never rebuilt: a friend's score
  // arriving mid-tap must not swallow the tap, nor a keyboard lose its place.
  var rows = {};
  function rowFor(id) {
    if (rows[id]) return rows[id];
    var li = document.createElement('li');
    li.className = 'prow';
    li.innerHTML = '<div class="prow__who"><span class="prow__badge" aria-hidden="true"></span><div><span class="prow__name"></span><span class="prow__you" hidden></span><span class="prow__total"></span></div></div>' +
      '<div class="prow__step"><button class="prow__btn" type="button" data-minus>−</button>' +
      '<span class="prow__score" aria-live="polite"></span>' +
      '<button class="prow__btn prow__btn--plus" type="button" data-plus>+</button></div>';
    li.querySelector('.prow__you').textContent = text.you;
    li.querySelector('[data-minus]').addEventListener('click', function () { change(id, -1); });
    li.querySelector('[data-plus]').addEventListener('click', function () { change(id, +1); });
    return (rows[id] = li);
  }
  // Puts exactly these rows in the list, in this order, moving only what's out of place.
  function arrange(ul, lis) {
    lis.forEach(function (li, i) { if (ul.children[i] !== li) ul.insertBefore(li, ul.children[i] || null); });
    while (ul.children.length > lis.length) ul.removeChild(ul.lastChild);
  }

  function render() {
    if (!doc) return;
    screen('scorer');
    var s = settings(), list = players(), lines = standings();
    hole = Math.max(1, Math.min(hole, s.holes));
    $('[data-game-name]').textContent = doc.name.value || '';
    $('[data-hole]').textContent = hole;
    $('[data-holes]').textContent = s.holes;
    var par = parFor(hole), parEl = $('[data-par-wrap]');
    parEl.hidden = par == null; $('[data-par]').textContent = par || '';
    $('[data-prev]').disabled = hole === 1;
    $('[data-next]').disabled = hole === s.holes;

    var dots = $('[data-dots]'); dots.innerHTML = '';
    if (s.holes <= 18) {
      for (var h = 1; h <= s.holes; h++) {
        var d = document.createElement('i');
        if (list.length && list.every(function (p) { return strokes(p.id, h) != null; })) d.className = 'is-done';
        if (h === hole) d.className = 'is-here';
        dots.appendChild(d);
      }
    }

    var byId = {}; lines.forEach(function (l) { byId[l.p.id] = l; });
    arrange($('[data-players]'), list.map(function (p) {
      var raw = strokes(p.id, hole), line = byId[p.id], li = rowFor(p.id);
      li.style.setProperty('--c', COLOURS[p.colorIndex % 6]);
      paint(li.querySelector('.prow__badge'), p);
      li.querySelector('.prow__name').textContent = p.name;
      li.classList.toggle('is-me', p.id === me);
      li.querySelector('.prow__you').hidden = p.id !== me;
      var played = line && line.played;
      stats(li.querySelector('.prow__total'), played ? line.total : null, played ? line.toPar : null, lines.some(function (l) { return l.toPar != null; }) || parFor(hole) != null);
      var sc = li.querySelector('.prow__score');
      sc.textContent = raw == null ? '–' : (s.cap != null && raw >= s.cap ? s.cap + '+' : raw);
      sc.classList.toggle('is-empty', raw == null);
      var minus = li.querySelector('[data-minus]'), plus = li.querySelector('[data-plus]');
      minus.setAttribute('aria-label', fmt(demo.fewer, p.name));
      plus.setAttribute('aria-label', fmt(demo.more, p.name));
      // Friends keeping their own score see everyone's but change only their own.
      var editable = canScore(p.id);
      li.classList.toggle('is-locked', !editable);
      minus.disabled = !editable || raw == null;
      plus.disabled = !editable || (raw != null && raw >= (s.cap == null ? MAX_STROKES : s.cap));
      return li;
    }));

    var mine = me && me !== WATCH ? playerById(me) : null;
    $('[data-me]').textContent = mine ? fmt(text.playing_as, mine.name) : coHostsOn() ? text.watching : text.watching_only;
    people(list);

    var leaders = lines.filter(function (l) { return l.pos === 1 && l.played; });
    $('[data-leader]').textContent = !leaders.length ? '' : leaders.length > 1 ? demo.tie : fmt(demo.leader, leaders[0].p.name);
  }

  // Who's here: the host, co-hosts and who's keeping their own score, with an online dot.
  function people(list) {
    var box = $('[data-people]'), byId = {};
    list.forEach(function (p) { byId[p.id] = p; });
    var shown = room ? room.people.filter(function (x) { return x.online || x.player || x.role === 'host'; }) : [];
    box.hidden = shown.length < 2;
    var ul = box.querySelector('ul'); ul.innerHTML = '';
    var label = { host: text.role_host, cohost: text.role_cohost, player: text.role_own, viewer: text.watching_only };
    shown.forEach(function (x) {
      var p = x.player && byId[x.player], li = document.createElement('li');
      li.className = 'people__chip' + (x.online ? ' is-online' : '');
      if (p) li.appendChild(badge(p));
      var dot = document.createElement('i'); dot.className = 'people__dot'; dot.setAttribute('aria-hidden', 'true'); li.appendChild(dot);
      var st = document.createElement('span'); st.className = 'visually-hidden'; st.textContent = (x.online ? text.is_online : text.is_offline) + ': '; li.appendChild(st);
      var nm = document.createElement('b'); nm.textContent = p ? p.name : x.you ? text.you : label[x.role]; li.appendChild(nm);
      var what = [];
      if (p || x.you) what.push(label[x.role]);
      if (x.you && p) what.push(text.you);
      if (what.length) { var sm = document.createElement('small'); sm.textContent = what.join(' · '); li.appendChild(sm); }
      ul.appendChild(li);
    });
  }

  function results() {
    screen('results');
    var lines = standings(), leaders = lines.filter(function (l) { return l.pos === 1 && l.played; });
    var finished = doc.finishedAt.value != null;
    $('[data-winner]').textContent = !finished ? text.standings : leaders.length > 1 ? demo.tie_winner : leaders.length ? fmt(demo.winner, leaders[0].p.name) : text.standings;
    $('[data-finished]').hidden = !finished;
    $('[data-back]').hidden = finished;
    var table = $('[data-table]'); table.innerHTML = '';
    lines.forEach(function (l) {
      var li = document.createElement('li');
      li.innerHTML = '<span class="pos"></span><span class="nm"></span><b></b>';
      li.insertBefore(badge(l.p), li.querySelector('.nm'));
      li.querySelector('.pos').textContent = l.played ? l.pos : '–';
      li.querySelector('.nm').textContent = l.p.name;
      if (l.p.id === me) li.classList.add('is-me');
      li.querySelector('b').innerHTML = '<span></span><small><i></i> <em></em></small>';
      li.querySelector('b span').textContent = l.played ? l.total : '–';
      var showPar = l.played && l.toPar != null;
      li.querySelector('b small').hidden = !showPar;
      li.querySelector('b small i').textContent = demo.par;
      li.querySelector('b small em').textContent = showPar ? vsPar(l.toPar) : '';
      table.appendChild(li);
    });
    if (finished && !results.cheered) { results.cheered = true; confetti(140); }
  }

  function toast() {
    var t = $('[data-toast]');
    t.hidden = false; t.style.animation = 'none'; void t.offsetWidth; t.style.animation = '';
    confetti(40);
    clearTimeout(toast.timer);
    toast.timer = setTimeout(function () { t.hidden = true; }, 1600);
  }

  var canvas = $('[data-confetti]'), ctx = canvas.getContext('2d'), bits = [], raf = 0;
  function confetti(n) {
    if (reduced) return;
    var r = canvas.getBoundingClientRect(), dpr = window.devicePixelRatio || 1;
    canvas.width = r.width * dpr; canvas.height = r.height * dpr; ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    for (var k = 0; k < n; k++) bits.push({ x: r.width / 2 + (Math.random() - .5) * 60, y: r.height * .3, vx: (Math.random() - .5) * 9, vy: -Math.random() * 9 - 3, s: 5 + Math.random() * 6, a: Math.random() * 6, va: (Math.random() - .5) * .3, c: COLOURS[k % 6], life: 0 });
    if (!raf) raf = requestAnimationFrame(tick);
    function tick() {
      ctx.clearRect(0, 0, r.width, r.height);
      bits = bits.filter(function (b) { return b.y < r.height + 20 && b.life < 240; });
      bits.forEach(function (b) {
        b.vy += .22; b.vx *= .99; b.x += b.vx; b.y += b.vy; b.a += b.va; b.life++;
        ctx.save(); ctx.translate(b.x, b.y); ctx.rotate(b.a); ctx.fillStyle = b.c; ctx.fillRect(-b.s / 2, -b.s / 4, b.s, b.s / 2); ctx.restore();
      });
      raf = bits.length ? requestAnimationFrame(tick) : 0;
    }
  }

  // Celebrate a hole-in-one when the players move on from the hole, not while tapping +.
  function acedHere() { return players().some(function (p) { return strokes(p.id, hole) === 1; }); }
  function go(step) {
    var cheer = step > 0 && acedHere();
    hole += step; render();
    store.set(holeKey, String(hole));
    window.scrollTo({ top: Math.max(0, root.getBoundingClientRect().top + window.scrollY - 80), behavior: reduced ? 'auto' : 'smooth' });
    if (cheer) toast();
  }

  $('[data-start]').addEventListener('click', start);
  $('[data-retry]').addEventListener('click', start);
  $('[data-prev]').addEventListener('click', function () { go(-1); });
  $('[data-next]').addEventListener('click', function () { go(+1); });
  $('[data-show-results]').addEventListener('click', results);
  // Back from the standings: if the host freed our pick meanwhile, ask who we are again.
  $('[data-back]').addEventListener('click', function () { if (me == null) who(); else render(); });

  // Swipe between holes. Scrolling at a slant and pinching to zoom aren't swipes.
  var from = null, scorer = $('[data-screen="scorer"]');
  scorer.addEventListener('touchstart', function (e) { from = e.touches.length === 1 ? { x: e.touches[0].clientX, y: e.touches[0].clientY } : null; }, { passive: true });
  scorer.addEventListener('touchcancel', function () { from = null; });
  scorer.addEventListener('touchend', function (e) {
    if (!from) return;
    var dx = e.changedTouches[0].clientX - from.x, dy = e.changedTouches[0].clientY - from.y, s = settings(); from = null;
    if (Math.abs(dx) > 60 && Math.abs(dx) > 2 * Math.abs(dy)) { var step = (dx < 0 ? 1 : -1) * (document.dir === 'rtl' ? -1 : 1); if (hole + step >= 1 && hole + step <= s.holes) go(step); }
  });

  // Someone who already joined in this browser goes straight back to the game. Everyone
  // else sees the invite, with whose game it is filled in as soon as the relay answers,
  // or straight away that the game has gone.
  if (doc) start();
  else {
    screen('start');
    download().then(function (d) {
      if (d) describe(d);
      else if (current === 'start') fail('notfound');
    }).catch(function () { /* the button tries again */ });
  }
})();
