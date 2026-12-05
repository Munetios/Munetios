// Applies Munetios Meet appearance and accessibility preferences as CSS variables and attributes.
// Liquid glass keeps its rules: backdrop blur 2px, glass alpha between 0.01 and 0.50.
const UI = window.MunetiosUI;

export function applyAppearance(p) {
  const root = document.documentElement;
  const a = p.appearance, x = p.accessibility;
  if (UI?.theme && UI.theme.get() !== a.theme) UI.theme.set(a.theme);
  if (a.accent && /^#[0-9a-f]{6}$/i.test(a.accent)) root.style.setProperty("--mu-accent", a.accent);
  else root.style.removeProperty("--mu-accent");
  // Glass intensity 0–100 maps to alpha 0.06–0.50; transparency lowers it toward 0.01.
  const glass = 0.06 + (Math.max(0, Math.min(100, a.glass)) / 100) * 0.44;
  const alpha = Math.max(0.01, Math.min(0.5, glass * (1.25 - Math.max(0, Math.min(100, a.transparency)) / 100)));
  root.style.setProperty("--meet-glass-alpha", alpha.toFixed(3));
  root.style.setProperty("--meet-font-size", Math.max(18, Math.min(24, Number(a.fontSize) || 18)) + "px");
  root.style.setProperty("--meet-tile-min", 220 + Math.round((Math.max(0, Math.min(100, a.tileSize)) / 100) * 260) + "px");
  root.dataset.meetDensity = a.density === "spacious" ? "spacious" : "comfortable";
  root.dataset.meetBackground = a.background || "aurora";
  root.dataset.meetControls = a.controlBar === "top" ? "top" : "bottom";
  const reduce = a.reducedMotion === "on" || (a.reducedMotion === "system" && matchMedia("(prefers-reduced-motion: reduce)").matches);
  root.dataset.meetMotion = reduce ? "reduced" : "full";
  root.dataset.meetContrast = x.highContrast ? "high" : "normal";
  root.style.setProperty("--meet-caption-size", Math.max(18, Math.min(48, Number(x.captionSize) || 24)) + "px");
  root.dataset.meetCaptionBg = x.captionBackground;
  root.dataset.meetCaptionPos = x.captionPosition === "top" ? "top" : "bottom";
}
