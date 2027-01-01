/*!
 * New SuperVidPlayer appearance: the accent color, the Custom theme's colors, less transparency and motion, calmer colors,
 * and how the sidebar is arranged. The Settings page changes them; SVPSettings keeps them.
 * index.html loads this right after svp-settings.js, so the colors used last time are there from the start.
 */
(() => {
  "use strict";
  const settings = window.SVPSettings;
  const root = document.documentElement;
  const ACCENT = "svp-accent"; // the accent used last, until the account's settings are known
  const isColor = (value) => /^#[0-9a-f]{6}$/i.test(value || "");

  /* ------------------------------------------------------------- the accent color */
  // Every tint the page uses is made from one color. Shades move toward black or white only as far as text on them
  // (or in them) needs to stay readable, in light and dark.
  const accentTokens = ["--mu-accent", "--mx-grad", "--mx-grad-glow", "--mx-grad-soft", "--mx-on-grad", "--mx-purple", "--mx-pink", "--mx-primary", "--mx-on-primary", "--mx-primary-glow",
    "--mx-tonal", "--mx-tonal-hover", "--mx-on-tonal", "--mx-glow", "--mu-current-bg", "--mu-current-text", "--mu-current-border", "--svp-accent-strong"];
  const rgbOf = hex => [1, 3, 5].map(at => parseInt(hex.slice(at, at + 2), 16));
  const hexOf = rgb => "#" + rgb.map(value => Math.round(Math.min(255, Math.max(0, value))).toString(16).padStart(2, "0")).join("");
  const mix = (rgb, other, share) => rgb.map((value, at) => value + (other[at] - value) * share);
  const luminance = rgb => rgb.map(value => (value /= 255) <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4).reduce((sum, value, at) => sum + value * [.2126, .7152, .0722][at], 0);
  const contrast = (one, two) => { const [low, high] = [luminance(one), luminance(two)].sort((a, b) => a - b); return (high + .05) / (low + .05); };
  // The closest shade toward `end` that reaches `ratio` against `other`
  function readable(rgb, end, other, ratio) {
    let share = 0;
    while (share < 1 && contrast(mix(rgb, end, share), other) < ratio) share += .02;
    return mix(rgb, end, Math.min(1, share));
  }
  function turn([r, g, b], degrees) {
    const max = Math.max(r, g, b), min = Math.min(r, g, b), range = max - min;
    if (!range) return [r, g, b];
    const hue = ((max === r ? (g - b) / range : max === g ? (b - r) / range + 2 : (r - g) / range + 4) * 60 + degrees + 720) % 360;
    const part = at => { const k = (at + hue / 60) % 6; return max - range * Math.max(0, Math.min(k, 4 - k, 1)); };
    return [part(5), part(3), part(1)];
  }
  function accentValues(hex, light, background) {
    const color = rgbOf(hex), white = [255, 255, 255], black = [0, 0, 0];
    const strong = rgb => readable(rgb, black, white, 4.6);
    const text = readable(color, light ? black : white, background, 4.6);
    const alpha = (rgb, share) => "rgba(" + rgb.map(Math.round).join(", ") + ", " + share + ")";
    const sides = [turn(color, -24), color, turn(color, 28)], base = strong(color);
    const primary = light ? base : readable(color, white, [18, 6, 31], 10);
    return ["" + hexOf(text), "linear-gradient(135deg, " + sides.map(side => hexOf(strong(side))).join(", ") + ")", "linear-gradient(135deg, " + sides.map(hexOf).join(", ") + ")",
      "linear-gradient(135deg, " + alpha(sides[0], .3) + ", " + alpha(sides[2], .3) + ")", "#ffffff", hexOf(sides[0]), hexOf(sides[2]),
      hexOf(primary), light ? "#ffffff" : hexOf(readable(mix(color, black, .7), black, primary, 7)), "0 10px 28px " + alpha(primary, light ? .26 : .2),
      alpha(color, light ? .13 : .22), alpha(color, light ? .2 : .32), light ? hexOf(readable(color, black, white, 7)) : hexOf(mix(color, white, .86)), "0 10px 30px " + alpha(base, light ? .24 : .36),
      alpha(color, light ? .13 : .26), light ? hexOf(readable(color, black, white, 6)) : "#ffffff", alpha(mix(color, white, light ? 0 : .5), light ? .26 : .34), hexOf(base)];
  }

  function lastAccent() { try { return localStorage.getItem(ACCENT); } catch { return ""; } }
  function keepAccent(value) {
    try { if (value) localStorage.setItem(ACCENT, value); else localStorage.removeItem(ACCENT); } catch { /* storage is blocked */ }
  }
  let drawn = "";
  function paint() {
    const { theme, appearance, wellbeing } = settings.get();
    const known = settings.known();
    const light = root.getAttribute("data-mu-theme") === "light";
    const custom = theme === "custom";
    let { accent } = appearance;
    if (!known && !accent) accent = isColor(lastAccent()) ? lastAccent() : "";
    if (known) keepAccent(accent);
    root.toggleAttribute("data-svp-custom-theme", custom);
    root.toggleAttribute("data-svp-reduce-transparency", appearance.reduceTransparency);
    root.toggleAttribute("data-svp-reduce-motion", appearance.reduceMotion);
    root.toggleAttribute("data-svp-grayscale", wellbeing.grayscale);
    root.toggleAttribute("data-svp-reduce-stimulation", wellbeing.reduceStimulation);
    root.dataset.svpSidebar = appearance.sidebarPosition;
    const now = JSON.stringify([accent, light, custom && appearance.background, custom && appearance.textColor, Boolean(document.body)]);
    if (now === drawn) return;
    drawn = now;
    const behind = custom ? rgbOf(appearance.background) : light ? [251, 240, 248] : [42, 11, 61];
    const tints = accent && accentValues(accent, light, behind);
    for (const surface of [root, document.body]) {
      if (!surface) continue;
      const set = (token, value) => { if (value) surface.style.setProperty(token, value); else surface.style.removeProperty(token); };
      accentTokens.forEach((token, at) => set(token, tints && tints[at]));
      set("--mu-bg", custom && appearance.background);
      set("--mu-text", custom && appearance.textColor);
      set("--mu-text-muted", custom && `color-mix(in srgb, ${appearance.textColor} 76%, transparent)`);
    }
  }

  /* ------------------------------------------------------------- the sidebar */
  // The items that can move, in the current SuperVidPlayer's names. Each group keeps its place.
  const GROUPS = [
    ["home", "shorts", "trending", "followers"],
    ["channel", "history", "playlists", "watch-later", "downloads", "clips", "liked"],
    ["music", "gaming", "live", "podcasts", "learning", "news"],
    ["report-history"],
  ];
  /** The groups in the order someone chose. */
  function sidebarGroups() {
    const { sidebarOrder } = settings.get().appearance;
    return GROUPS.map((group) => [...new Set([...sidebarOrder.filter((id) => group.includes(id)), ...group])]);
  }
  function arrange() {
    const sidebar = document.querySelector("#svpNewSidebar");
    if (!sidebar) return;
    const { hiddenSidebar } = settings.get().appearance;
    for (const node of sidebar.querySelectorAll("[data-svp-side]")) node.hidden = hiddenSidebar.includes(node.dataset.svpSide);
    if (root.hasAttribute("data-svp-test-mix")) return; // svp-test-mix.js has its own order
    for (const ids of sidebarGroups()) {
      const nodes = [...sidebar.querySelectorAll("[data-svp-side]")].filter((node) => ids.includes(node.dataset.svpSide));
      const sorted = [...nodes].sort((a, b) => ids.indexOf(a.dataset.svpSide) - ids.indexOf(b.dataset.svpSide));
      if (nodes.every((node, at) => node === sorted[at])) continue;
      const places = nodes.map((node) => { const place = document.createComment(""); node.replaceWith(place); return place; });
      places.forEach((place, at) => place.replaceWith(sorted[at]));
    }
  }

  const apply = () => { paint(); arrange(); };
  apply();
  settings.ready.then(apply);
  document.addEventListener("svp-settings-change", apply);
  document.addEventListener("svp-component-ready", arrange);
  document.addEventListener("DOMContentLoaded", apply);
  new MutationObserver(paint).observe(root, { attributes: true, attributeFilter: ["data-mu-theme"] });
  window.SVPAppearance = Object.freeze({ sidebarGroups });
})();
