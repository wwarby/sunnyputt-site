// William's rule: text on the light (turf) green is always black, never white or cream.
// greenTextProblems(page) walks every visible text in the page, finds what it sits on
// (background colour or the first colour of a gradient, up through its ancestors) and
// reports text on a light green that isn't near-black. Used by scripts/test-play.mjs.
export async function greenTextProblems(page) {
  return page.evaluate(() => {
    const parse = (s) => { const m = s.match(/rgba?\(([^)]+)\)/); if (!m) return null; const [r, g, b, a = 1] = m[1].split(/[ ,/]+/).filter(Boolean).map(Number); return { r, g, b, a }; };
    const lum = ({ r, g, b }) => [r, g, b].map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }).reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i], 0);
    const hsl = ({ r, g, b }) => {
      r /= 255; g /= 255; b /= 255;
      const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2, d = max - min;
      if (!d) return { h: 0, s: 0, l };
      const s = d / (1 - Math.abs(2 * l - 1));
      const h = max === r ? 60 * (((g - b) / d) % 6) : max === g ? 60 * ((b - r) / d + 2) : 60 * ((r - g) / d + 4);
      return { h: (h + 360) % 360, s, l };
    };
    // Turf and its lighter tints: green hue, clearly saturated, not the near-black turf ink.
    const isLightGreen = (c) => { const { h, s, l } = hsl(c); return h >= 90 && h <= 170 && s >= 0.3 && l >= 0.3; };
    const backdrop = (el) => {
      for (let e = el; e; e = e.parentElement) {
        const cs = getComputedStyle(e);
        const bg = parse(cs.backgroundColor);
        if (bg && bg.a > 0.5) return bg;
        // A gradient (the turf art): its colours, after any transparent stripes.
        const stops = [...cs.backgroundImage.matchAll(/rgba?\([^)]+\)/g)].map((m) => parse(m[0])).filter((c) => c.a > 0.5);
        if (stops.length) return stops[0];
      }
      return { r: 255, g: 255, b: 255, a: 1 };
    };
    const out = [];
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const el = n.parentElement;
      if (!n.textContent.trim() || !el || !el.checkVisibility?.({ visibilityProperty: true, opacityProperty: true })) continue;
      const cs = getComputedStyle(el);
      if (cs.color === "rgba(0, 0, 0, 0)" || cs.backgroundClip === "text") continue;
      const bg = backdrop(el);
      if (!isLightGreen(bg)) continue;
      const fg = parse(cs.color);
      if (lum(fg) > 0.035) out.push(`"${n.textContent.trim().slice(0, 40)}" (${cs.color} on rgb(${bg.r}, ${bg.g}, ${bg.b}), <${el.tagName.toLowerCase()} class="${el.className}">)`);
    }
    return out;
  });
}
