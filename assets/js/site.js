/* Sunny Putt site.
   1. Page chrome: sticky nav, active section, scroll reveal, language menu.
   2. The playable scorer demo on the home page.
   3. The support form, which posts to the relay.
   4. Local App Store prices.
   (The join page is assets/js/play.js.) */
(function () {
  'use strict';
  var reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  /* 1. Chrome ------------------------------------------------------------ */
  /* On Android the one-button "Get Sunny Putt" links go to Google Play once the app is there
     (play_url in _config.yml). Until then the one in the bar offers the demo, and the others go. */
  if (/Android/i.test(navigator.userAgent)) {
    document.querySelectorAll('[data-play-url]').forEach(function (a) { a.href = a.getAttribute('data-play-url'); });
    document.querySelectorAll('[data-demo-url]').forEach(function (a) {
      a.href = a.getAttribute('data-demo-url');
      a.textContent = a.getAttribute('data-demo-text');
    });
    document.documentElement.classList.add('is-android'); // site.css hides what has data-no-android
  }

  var nav = document.querySelector('[data-nav]');
  if (nav) {
    var onScroll = function () { nav.classList.toggle('is-scrolled', window.scrollY > 8); };
    window.addEventListener('scroll', onScroll, { passive: true });
    onScroll();
    /* Some languages' words don't fit in the bar: drop the section links first, then the
       name beside the icon, then the language's name (the globe stays), and only then let
       the "Get Sunny Putt" button wrap. */
    var navInner = nav.querySelector('.nav__inner');
    var fit = function () {
      nav.classList.remove('is-short', 'is-tight', 'is-snug', 'is-tighter');
      ['is-short', 'is-tight', 'is-snug', 'is-tighter'].forEach(function (c) {
        if (navInner.scrollWidth > navInner.clientWidth) nav.classList.add(c);
      });
    };
    fit();
    window.addEventListener('resize', fit);
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(fit);
  }

  /* The privacy page's "Don't count my visits": the analytics script keeps the choice;
     this shows whichever of the two links applies now. */
  var optOut = document.querySelector('[data-analytics-opt-out]');
  var optIn = document.querySelector('[data-analytics-opt-in]');
  if (optOut && optIn) {
    var showChoice = function () {
      var out = !!(window.usage && window.usage.isOptedOut());
      optOut.hidden = out;
      optIn.hidden = !out;
    };
    window.addEventListener('load', showChoice);
    [optOut, optIn].forEach(function (el) {
      el.addEventListener('click', function () { setTimeout(showChoice, 0); });
    });
  }

  /* Dates (the privacy policy's "last updated") in the page's own language. */
  document.querySelectorAll('[data-local-date]').forEach(function (el) {
    try {
      var d = new Date(el.getAttribute('datetime') + 'T12:00:00Z');
      el.textContent = new Intl.DateTimeFormat(document.documentElement.lang, { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(d);
    } catch (e) { /* keep the ISO date */ }
  });

  document.querySelectorAll('[data-lang-menu]').forEach(function (menu) {
    menu.addEventListener('change', function () {
      var opt = menu.options[menu.selectedIndex];
      try { localStorage.setItem('lang', opt.getAttribute('data-code')); } catch (e) { /* private mode */ }
      window.location.href = menu.value + window.location.search + window.location.hash;
    });
    // Coming back with the Back button, the browser may leave the menu on the language
    // chosen last, which could then not be chosen again: show the page's own.
    window.addEventListener('pageshow', function () {
      for (var i = 0; i < menu.options.length; i++) if (menu.options[i].defaultSelected) menu.selectedIndex = i;
    });
  });

  if ('IntersectionObserver' in window && !reduced) {
    var revealables = document.querySelectorAll('.section__head, .step, .feature, .plan, .qa, .phone, .closing__inner');
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (e) { if (e.isIntersecting) { e.target.classList.add('is-in'); io.unobserve(e.target); } });
    }, { rootMargin: '0px 0px -8% 0px' });
    revealables.forEach(function (el, i) {
      el.classList.add('reveal');
      el.style.transitionDelay = (i % 3) * 70 + 'ms';
      io.observe(el);
    });

    var links = document.querySelectorAll('.nav__links a');
    if (links.length) {
      var spy = new IntersectionObserver(function (entries) {
        entries.forEach(function (e) {
          if (!e.isIntersecting) return;
          links.forEach(function (a) { a.classList.toggle('is-active', a.getAttribute('href') === '#' + e.target.id); });
        });
      }, { rootMargin: '-45% 0px -50% 0px' });
      links.forEach(function (a) { var s = document.querySelector(a.getAttribute('href')); if (s) spy.observe(s); });
    }
  }

  /* 2. Scorer demo ------------------------------------------------------- */
  var demo = document.querySelector('[data-demo]');
  if (demo) {
    scorer(demo);
    // Once per page view: someone tried the demo (anonymous count, analytics script).
    demo.addEventListener('click', function used() {
      demo.removeEventListener('click', used);
      if (window.usage) window.usage.track('demo_used');
    });
  }

  function scorer(root) {
    var text = JSON.parse(document.getElementById('demo-text').textContent);
    var HOLES = 6, PAR = 2, CAP = 9;
    var colours = ['var(--p0)', 'var(--p3)', 'var(--p4)'];
    var players = text.players.slice(0, 3).map(function (name, i) { return { name: name, colour: colours[i] }; });
    var $ = function (sel) { return root.querySelector(sel); };
    var list = $('[data-players]'), dots = $('[data-dots]');
    var state;

    function fmt(s, name) { return s.replace('{name}', name); }
    function reset() {
      state = { hole: 0, scores: players.map(function () { return new Array(HOLES).fill(null); }) };
      $('[data-done]').hidden = true;
      render();
    }
    function toPar(p) {
      var t = 0, n = 0;
      state.scores[p].forEach(function (s) { if (s != null) { t += Math.min(s, CAP) - PAR; n++; } });
      return { toPar: t, played: n, total: state.scores[p].reduce(function (a, s) { return a + (s == null ? 0 : Math.min(s, CAP)); }, 0) };
    }
    function standings() {
      var lines = players.map(function (pl, i) { var r = toPar(i); r.i = i; r.key = r.played ? r.toPar : Infinity; return r; });
      // Someone with no scores yet isn't level par: they come after everyone who has played.
      var ranked = lines.slice().sort(function (a, b) { return a.key === b.key ? a.i - b.i : a.key - b.key; });
      ranked.forEach(function (l, k) { l.pos = k > 0 && l.key === ranked[k - 1].key ? ranked[k - 1].pos : k + 1; });
      return ranked;
    }
    // "2 under par" reads more easily than "−2".
    function vsPar(n) { return n === 0 ? text.score_even : (n > 0 ? text.score_over : text.score_under).replace('{n}', Math.abs(n)); }
    // Two label/value lines under the name: Total 4, Par 2 under.
    function stats(el, total, toPar) {
      el.innerHTML = '';
      [[text.score_total, total], [text.par, toPar == null ? null : vsPar(toPar), toPar]].forEach(function (row) {
        var k = document.createElement('span'), v = document.createElement('span');
        k.className = 'prow__k'; k.textContent = row[0];
        v.className = 'prow__v'; v.textContent = row[1] == null ? '–' : row[1];
        if (row[2] != null) v.classList.add(row[2] < 0 ? 'is-under' : row[2] > 0 ? 'is-over' : 'is-even');
        el.appendChild(k); el.appendChild(v);
      });
    }

    // The rows are made once and kept, so the button just pressed keeps the keyboard's focus.
    function build() {
      list.innerHTML = '';
      players.forEach(function (pl, i) {
        var li = document.createElement('li');
        li.className = 'prow';
        li.style.setProperty('--c', pl.colour);
        li.innerHTML =
          '<div class="prow__who"><span class="prow__badge" aria-hidden="true"></span><div><span class="prow__name"></span><span class="prow__total"></span></div></div>' +
          '<div class="prow__step"><button class="prow__btn" type="button" data-minus>−</button>' +
          '<span class="prow__score" data-score></span>' +
          '<button class="prow__btn prow__btn--plus" type="button" data-plus>+</button></div>';
        li.querySelector('.prow__badge').textContent = pl.name.charAt(0);
        li.querySelector('.prow__name').textContent = pl.name;
        var minus = li.querySelector('[data-minus]'), plus = li.querySelector('[data-plus]');
        minus.setAttribute('aria-label', fmt(text.fewer, pl.name));
        plus.setAttribute('aria-label', fmt(text.more, pl.name));
        minus.addEventListener('click', function () { change(i, -1); });
        plus.addEventListener('click', function () { change(i, +1); });
        list.appendChild(li);
      });
    }
    function render() {
      $('[data-hole]').textContent = state.hole + 1;
      $('[data-holes]').textContent = HOLES;
      $('[data-par]').textContent = PAR;
      $('[data-prev]').disabled = state.hole === 0;
      $('[data-next]').disabled = state.hole === HOLES - 1;
      dots.innerHTML = '';
      for (var h = 0; h < HOLES; h++) {
        var d = document.createElement('i');
        var done = state.scores.every(function (s) { return s[h] != null; });
        if (done) d.className = 'is-done';
        if (h === state.hole) d.className = 'is-here';
        dots.appendChild(d);
      }
      players.forEach(function (pl, i) {
        var s = state.scores[i][state.hole], r = toPar(i), li = list.children[i];
        stats(li.querySelector('.prow__total'), r.played ? r.total : null, r.played ? r.toPar : null);
        var sc = li.querySelector('[data-score]');
        sc.textContent = s == null ? '–' : (s >= CAP ? CAP + '+' : s);
        sc.classList.toggle('is-empty', s == null);
        li.querySelector('[data-minus]').disabled = s == null;
        li.querySelector('[data-plus]').disabled = s != null && s >= CAP;
      });
      var ranked = standings(), anyPlayed = ranked.some(function (l) { return l.played; });
      var leaders = ranked.filter(function (l) { return l.pos === 1; });
      $('[data-leader]').textContent = !anyPlayed ? '' : leaders.length > 1 ? text.tie : fmt(text.leader, players[leaders[0].i].name);
      $('[data-go]').textContent = state.hole === HOLES - 1 ? text.finish : text.next;
    }

    function change(i, delta) {
      var s = state.scores[i][state.hole];
      var next = s == null ? (delta > 0 ? 1 : null) : s + delta;
      if (next != null && next < 1) next = null;
      if (next != null && next > CAP) next = CAP;
      state.scores[i][state.hole] = next;
      render();
      var el = list.children[i].querySelector('[data-score]');
      el.classList.remove('pop'); void el.offsetWidth; el.classList.add('pop');
    }
    function toast() {
      var t = $('[data-toast]');
      t.hidden = false; t.style.animation = 'none'; void t.offsetWidth; t.style.animation = '';
      confetti(40);
      clearTimeout(toast.timer);
      toast.timer = setTimeout(function () { t.hidden = true; }, 1600);
    }
    // Celebrate a hole-in-one when the players move on from the hole, not while tapping +.
    function acedHere() { return state.scores.some(function (s) { return s[state.hole] === 1; }); }
    function go(step) {
      var target = Math.max(0, Math.min(HOLES - 1, state.hole + step));
      var cheer = step > 0 && target !== state.hole && acedHere();
      state.hole = target;
      render();
      if (cheer) toast();
    }
    function finish() {
      var ranked = standings(), leaders = ranked.filter(function (l) { return l.pos === 1; });
      $('[data-winner]').textContent = leaders.length > 1 ? text.tie_winner : fmt(text.winner, players[leaders[0].i].name);
      var table = $('[data-table]');
      table.innerHTML = '';
      ranked.forEach(function (l) {
        var li = document.createElement('li');
        li.innerHTML = '<span class="pos"></span><span class="prow__badge"></span><span class="nm"></span><b></b>';
        li.querySelector('.pos').textContent = l.pos;
        var b = li.querySelector('.prow__badge');
        b.textContent = players[l.i].name.charAt(0); b.style.setProperty('--c', players[l.i].colour); b.style.background = players[l.i].colour;
        li.querySelector('.nm').textContent = players[l.i].name;
        li.querySelector('b').innerHTML = '<span></span><small><i></i> <em></em></small>';
        li.querySelector('b span').textContent = l.total;
        li.querySelector('b small i').textContent = text.par;
        li.querySelector('b small em').textContent = vsPar(l.toPar);
        table.appendChild(li);
      });
      $('[data-toast]').hidden = true;
      $('[data-done]').hidden = false;
      confetti(140);
    }

    $('[data-prev]').addEventListener('click', function () { go(-1); });
    $('[data-next]').addEventListener('click', function () { go(+1); });
    $('[data-go]').addEventListener('click', function () { state.hole === HOLES - 1 ? finish() : go(+1); });
    $('[data-again]').addEventListener('click', reset);

    // Swipe between holes, like the app.
    // Scrolling at a slant and pinching to zoom aren't swipes; right-to-left pages turn the other way.
    var from = null;
    root.addEventListener('touchstart', function (e) { from = e.touches.length === 1 ? { x: e.touches[0].clientX, y: e.touches[0].clientY } : null; }, { passive: true });
    root.addEventListener('touchcancel', function () { from = null; });
    root.addEventListener('touchend', function (e) {
      if (!from || !$('[data-done]').hidden) return;
      var dx = e.changedTouches[0].clientX - from.x, dy = e.changedTouches[0].clientY - from.y; from = null;
      if (Math.abs(dx) > 50 && Math.abs(dx) > 2 * Math.abs(dy)) go((dx < 0 ? 1 : -1) * (document.dir === 'rtl' ? -1 : 1));
    });

    // Confetti in the six player colours.
    var canvas = $('[data-confetti]'), ctx = canvas.getContext('2d'), bits = [], raf = 0;
    var palette = ['#FF4F8B', '#FF7A2F', '#FFC83D', '#3BA7FF', '#A27BFF', '#16C2B0'];
    function confetti(n) {
      if (reduced) return;
      var r = canvas.getBoundingClientRect(), dpr = window.devicePixelRatio || 1;
      canvas.width = r.width * dpr; canvas.height = r.height * dpr; ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      for (var k = 0; k < n; k++) bits.push({ x: r.width / 2 + (Math.random() - .5) * 60, y: r.height * .35, vx: (Math.random() - .5) * 9, vy: -Math.random() * 9 - 3, s: 5 + Math.random() * 6, a: Math.random() * 6, va: (Math.random() - .5) * .3, c: palette[k % 6], life: 0 });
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

    build();
    reset();
  }

  /* 3. Support form ------------------------------------------------------ */
  var form = document.querySelector('[data-support]');
  if (form) {
    var status = form.querySelector('[data-status]'), send = form.querySelector('[data-send]');
    var msg = function (k) { var t = form.querySelector('template[data-msg="' + k + '"]'); return t ? t.innerHTML : k; };
    var show = function (k, kind) { status.innerHTML = msg(k); status.className = 'form__status' + (kind ? ' is-' + kind : ''); };
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      var data = new FormData(form);
      var message = String(data.get('message') || '').trim(), email = String(data.get('email') || '').trim();
      if (message.length < 3) { show('too_short', 'error'); form.message.focus(); return; }
      if (email && !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]{2,}$/.test(email)) { show('bad_email', 'error'); form.email.focus(); return; }
      send.disabled = true; show('sending');
      // A request that hangs on a weak signal counts as failed, so the button comes back.
      var stop = window.AbortController ? new AbortController() : null;
      var timer = setTimeout(function () { if (stop) stop.abort(); }, 20000);
      fetch(form.action, {
        method: 'POST', signal: stop ? stop.signal : undefined, headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ kind: data.get('kind'), message: message, email: email, website: data.get('website') || '', source: 'website', locale: document.documentElement.lang, page: location.pathname, device: navigator.userAgent.slice(0, 40) })
      }).then(function (r) {
        if (!r.ok) throw new Error(r.status);
        form.reset(); show('sent', 'ok');
      }).catch(function () { show('failed', 'error'); })
        .then(function () { clearTimeout(timer); send.disabled = false; });
    });
  }

  /* 4. Local prices ------------------------------------------------------
     Every price on the page is a .js-price span holding the default ($0.99).
     Swap in the visitor's own App Store price, from _data/prices.json (written
     from App Store Connect), in their currency and the page's language.
     data-amount="0" spans show zero in that currency ("free"). */
  (function () {
    var spans = document.querySelectorAll('.js-price');
    var data = document.getElementById('store-prices');
    if (!spans.length || !data || !window.Intl || !Intl.NumberFormat) return;
    var table;
    try { table = JSON.parse(data.textContent); } catch (e) { return; }
    if (!table || !table.prices) return;

    // Time zones for visitors whose browser language has no region (e.g. "de").
    var ZONES = {
      'Europe/London': 'GB', 'Europe/Dublin': 'IE', 'Europe/Paris': 'FR', 'Europe/Berlin': 'DE', 'Europe/Madrid': 'ES',
      'Europe/Rome': 'IT', 'Europe/Amsterdam': 'NL', 'Europe/Brussels': 'BE', 'Europe/Vienna': 'AT', 'Europe/Zurich': 'CH',
      'Europe/Stockholm': 'SE', 'Europe/Oslo': 'NO', 'Europe/Copenhagen': 'DK', 'Europe/Helsinki': 'FI', 'Europe/Warsaw': 'PL',
      'Europe/Prague': 'CZ', 'Europe/Bratislava': 'SK', 'Europe/Budapest': 'HU', 'Europe/Bucharest': 'RO', 'Europe/Sofia': 'BG',
      'Europe/Athens': 'GR', 'Europe/Lisbon': 'PT', 'Europe/Istanbul': 'TR', 'Europe/Kyiv': 'UA', 'Europe/Kiev': 'UA',
      'Europe/Moscow': 'RU', 'Europe/Zagreb': 'HR', 'Europe/Belgrade': 'RS', 'Europe/Ljubljana': 'SI', 'Europe/Tallinn': 'EE',
      'Europe/Riga': 'LV', 'Europe/Vilnius': 'LT', 'Europe/Luxembourg': 'LU', 'Atlantic/Reykjavik': 'IS', 'Europe/Skopje': 'MK',
      'Asia/Tokyo': 'JP', 'Asia/Seoul': 'KR', 'Asia/Shanghai': 'CN', 'Asia/Hong_Kong': 'HK', 'Asia/Taipei': 'TW',
      'Asia/Singapore': 'SG', 'Asia/Kuala_Lumpur': 'MY', 'Asia/Bangkok': 'TH', 'Asia/Jakarta': 'ID', 'Asia/Manila': 'PH',
      'Asia/Ho_Chi_Minh': 'VN', 'Asia/Kolkata': 'IN', 'Asia/Calcutta': 'IN', 'Asia/Karachi': 'PK', 'Asia/Dhaka': 'BD',
      'Asia/Dubai': 'AE', 'Asia/Riyadh': 'SA', 'Asia/Jerusalem': 'IL', 'Asia/Tehran': 'IR', 'Asia/Almaty': 'KZ',
      'Africa/Cairo': 'EG', 'Africa/Johannesburg': 'ZA', 'Africa/Lagos': 'NG', 'Africa/Nairobi': 'KE', 'Africa/Casablanca': 'MA',
      'Australia/Sydney': 'AU', 'Australia/Melbourne': 'AU', 'Australia/Brisbane': 'AU', 'Australia/Perth': 'AU',
      'Australia/Adelaide': 'AU', 'Pacific/Auckland': 'NZ', 'America/Toronto': 'CA', 'America/Vancouver': 'CA',
      'America/Montreal': 'CA', 'America/Edmonton': 'CA', 'America/Mexico_City': 'MX', 'America/Sao_Paulo': 'BR',
      'America/Argentina/Buenos_Aires': 'AR', 'America/Buenos_Aires': 'AR', 'America/Santiago': 'CL', 'America/Bogota': 'CO',
      'America/Lima': 'PE', 'America/New_York': 'US', 'America/Chicago': 'US', 'America/Denver': 'US',
      'America/Los_Angeles': 'US', 'America/Phoenix': 'US', 'America/Anchorage': 'US', 'Pacific/Honolulu': 'US'
    };

    function country() {
      var langs = navigator.languages && navigator.languages.length ? navigator.languages : [navigator.language || ''];
      for (var i = 0; i < langs.length; i++) {
        var m = /^[a-z]{2,3}(?:-[A-Za-z]{4})?-([A-Z]{2})\b/i.exec(langs[i] || '');
        if (m) return m[1].toUpperCase();
      }
      try { return ZONES[Intl.DateTimeFormat().resolvedOptions().timeZone] || null; } catch (e) { return null; }
    }

    var c = country();
    var price = (c && table.prices[c]) || table['default'];
    if (!price || !price.currency) return;
    var locale = document.documentElement.lang || navigator.language || 'en';
    var fmt;
    try {
      fmt = new Intl.NumberFormat(locale, { style: 'currency', currency: price.currency });
    } catch (e) { return; }
    spans.forEach(function (el) {
      var zero = el.getAttribute('data-amount') === '0';
      var text = fmt.format(zero ? 0 : price.amount);
      // Whole amounts ("£0", "¥150") read better without ".00".
      if (zero || price.amount % 1 === 0) {
        try { text = new Intl.NumberFormat(locale, { style: 'currency', currency: price.currency, maximumFractionDigits: 0, minimumFractionDigits: 0 }).format(zero ? 0 : price.amount); } catch (e) { /* keep text */ }
      }
      el.textContent = text;
    });
  })();
})();
