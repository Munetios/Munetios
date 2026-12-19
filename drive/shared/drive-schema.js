/*
 * Munetios Drive preferences schema, shared by the browser (window.MunetiosDriveSchema) and the server (require).
 * Appearance follows Munetios Mail's customization model (accent, palette, background, Liquid Glass, typography)
 * with Drive's own layout and behavior settings. Every value is typed and range-checked, unknown keys are dropped,
 * and nothing in it can carry CSS selectors, HTML, or script.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.MunetiosDriveSchema = api;
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  const FONT_CHOICES = ["Munetios UI v4 Font", "Google Sans Flex", "system-ui", "Georgia", "Arial", "Verdana", "Trebuchet MS", "Courier New", "serif", "sans-serif", "monospace"];
  const STYLISTIC_SETS = Array.from({ length: 20 }, (_, index) => "ss" + String(index + 1).padStart(2, "0"));
  const NAV_ITEMS = ["home", "myDrive", "computers", "sharedWithMe", "sharedByMe", "recent", "favorites", "locked", "offline", "trash", "storage"];
  const SHORTCUT_ACTIONS = ["selectAll", "copy", "cut", "paste", "trash", "rename", "search", "open", "preview", "undo", "newFolder", "upload", "back", "forward", "details", "star", "help"];
  const DEFAULT_SHORTCUTS = {
    selectAll: "Ctrl+A", copy: "Ctrl+C", cut: "Ctrl+X", paste: "Ctrl+V", trash: "Delete", rename: "F2", search: "/", open: "Enter", preview: "Space",
    undo: "Ctrl+Z", newFolder: "Shift+F", upload: "Shift+U", back: "[", forward: "]", details: "i", star: "s", help: "?",
  };
  const LOCALES = ["system", "en-US", "en-GB", "es-419", "es-ES", "es-US", "fr-FR", "fr-CA", "de", "it", "pt-BR", "pt-PT", "zh-CN", "zh-TW", "ko", "ar", "hi", "co"];
  const color = { type: "color" };

  const SCHEMA = {
    "appearance.mode": { type: "enum", values: ["system", "light", "dark"], default: "system" },
    "appearance.accent": { ...color, default: "#8f5cff" },
    "appearance.accent2": { ...color, default: "#e05cff" },
    "appearance.accentGradient": { type: "bool", default: false },
    "appearance.gradientAngle": { type: "number", min: 0, max: 360, step: 1, default: 135 },
    "appearance.customPalette": { type: "bool", default: false },
    "appearance.palette.background": { ...color, default: "#110736" },
    "appearance.palette.surface": { ...color, default: "#2e1060" },
    "appearance.palette.text": { ...color, default: "#f6f3ff" },
    "appearance.palette.muted": { ...color, default: "#b9b0d6" },
    "appearance.highContrast": { type: "bool", default: false },
    "appearance.background.type": { type: "enum", values: ["default", "color", "gradient", "image"], default: "default" },
    "appearance.background.color": { ...color, default: "#1b0d45" },
    "appearance.background.from": { ...color, default: "#2b1170" },
    "appearance.background.to": { ...color, default: "#0d0628" },
    "appearance.background.angle": { type: "number", min: 0, max: 360, step: 1, default: 160 },
    // An image file from this person's Drive.
    "appearance.background.image": { type: "driveFile", default: "" },
    "appearance.background.position": { type: "enum", values: ["center", "top", "bottom", "left", "right"], default: "center" },
    "appearance.background.size": { type: "enum", values: ["cover", "contain", "auto", "tile"], default: "cover" },
    "appearance.background.brightness": { type: "number", min: 0.3, max: 1.5, step: 0.05, default: 1 },
    "appearance.background.opacity": { type: "number", min: 0, max: 1, step: 0.05, default: 1 },
    // Liquid Glass: alpha 0.01-0.50, blur 0-2px, saturation (180% by default).
    "appearance.glass.alpha": { type: "number", min: 0.01, max: 0.5, step: 0.01, default: 0.42 },
    "appearance.glass.saturation": { type: "number", min: 100, max: 250, step: 5, default: 180 },
    "appearance.glass.brightness": { type: "number", min: 0.7, max: 1.3, step: 0.01, default: 1 },
    "appearance.glass.blur": { type: "number", min: 0, max: 2, step: 0.5, default: 2 },
    "appearance.border.color": { ...color, default: "#ffffff" },
    "appearance.border.opacity": { type: "number", min: 0, max: 0.6, step: 0.01, default: 0.12 },
    "appearance.shadow": { type: "number", min: 0, max: 2, step: 0.1, default: 1 },
    "appearance.radius": { type: "number", min: 0.4, max: 1.4, step: 0.05, default: 1 },
    "appearance.hover": { type: "enum", values: ["none", "subtle", "normal", "strong"], default: "normal" },
    "appearance.animationSpeed": { type: "number", min: 0, max: 2, step: 0.1, default: 1 },
    "appearance.folderColor": { ...color, default: "#8f5cff" },

    "typography.uiFont": { type: "font", default: "Munetios UI v4 Font" },
    "typography.size": { type: "number", min: 18, max: 28, step: 1, default: 18 },
    "typography.weight": { type: "number", min: 300, max: 400, step: 10, default: 400 },
    "typography.width": { type: "number", min: 75, max: 125, step: 1, default: 100 },
    "typography.roundness": { type: "number", min: 0, max: 100, step: 1, default: 0 },
    "typography.stylisticSets": { type: "list", of: STYLISTIC_SETS, default: [] },
    "typography.letterSpacing": { type: "number", min: -0.05, max: 0.2, step: 0.005, default: 0 },
    "typography.lineHeight": { type: "number", min: 1.1, max: 2.2, step: 0.05, default: 1.5 },

    "layout.sidebarWidth": { type: "number", min: 220, max: 440, step: 4, default: 288 },
    "layout.sidebarPosition": { type: "enum", values: ["start", "end"], default: "start" },
    "layout.sidebarCollapsed": { type: "bool", default: false },
    "layout.defaultView": { type: "enum", values: ["grid", "list", "compact"], default: "grid" },
    "layout.gridSize": { type: "number", min: 180, max: 340, step: 10, default: 230 },
    "layout.density": { type: "enum", values: ["comfortable", "spacious"], default: "comfortable" },
    "layout.foldersFirst": { type: "bool", default: true },
    "layout.showThumbnails": { type: "bool", default: true },
    "layout.showDetails": { type: "bool", default: false },
    "layout.showStorageMeter": { type: "bool", default: true },
    "layout.navHidden": { type: "list", of: NAV_ITEMS, default: [] },
    "layout.navOrder": { type: "order", of: NAV_ITEMS, default: NAV_ITEMS },
    "layout.iconSize": { type: "number", min: 20, max: 32, step: 1, default: 24 },

    "general.startPage": { type: "enum", values: ["home", "myDrive", "recent", "favorites"], default: "home" },
    "general.openFiles": { type: "enum", values: ["preview", "app"], default: "preview" },
    "general.confirmTrash": { type: "bool", default: false },
    "general.sort": { type: "enum", values: ["name", "size", "created", "modified", "owner", "type"], default: "name" },
    "general.sortDir": { type: "enum", values: ["asc", "desc"], default: "asc" },
    "uploads.concurrency": { type: "number", min: 1, max: 6, step: 1, default: 3 },
    "uploads.chunkSizeMB": { type: "enum", values: ["4", "8", "16"], default: "8" },
    "uploads.duplicates": { type: "enum", values: ["ask", "keepBoth", "replace", "skip"], default: "ask" },
    "uploads.detectDuplicates": { type: "bool", default: true },
    "uploads.thumbnails": { type: "bool", default: true },
    "uploads.preserveModified": { type: "bool", default: true },
    "sharing.defaultLinkRole": { type: "enum", values: ["viewer", "commenter"], default: "viewer" },
    "sharing.defaultLinkDays": { type: "number", min: 0, max: 365, step: 1, default: 0 },
    "sharing.defaultLinkDownload": { type: "bool", default: true },
    "sharing.notifyPeople": { type: "bool", default: true },
    "notifications.shares": { type: "bool", default: true },
    "notifications.comments": { type: "bool", default: true },
    "notifications.uploads": { type: "bool", default: true },
    "notifications.desktop": { type: "bool", default: false },
    "offline.enabled": { type: "bool", default: true },
    "offline.metadata": { type: "bool", default: true },
    "privacy.searchHistory": { type: "bool", default: true },
    "privacy.recordViews": { type: "bool", default: true },
    "privacy.lockTimeoutMinutes": { type: "number", min: 1, max: 240, step: 1, default: 15 },
    "accessibility.reduceMotion": { type: "enum", values: ["system", "on", "off"], default: "system" },
    "accessibility.underlineLinks": { type: "bool", default: false },
    "accessibility.focusRing": { type: "enum", values: ["keyboard", "always"], default: "keyboard" },
    "accessibility.announceProgress": { type: "bool", default: true },
    "language.locale": { type: "locale", default: "system" },
    "language.timeFormat": { type: "enum", values: ["auto", "12", "24"], default: "auto" },
    "shortcuts.enabled": { type: "bool", default: true },
    "shortcuts.map": { type: "shortcuts", default: DEFAULT_SHORTCUTS },
    "apps.omniwrite": { type: "bool", default: true },
    "apps.sheets": { type: "bool", default: true },
    "apps.supanotes": { type: "bool", default: true },
    "apps.photos": { type: "bool", default: true },
    "apps.mail": { type: "bool", default: true },
  };

  const HEX = /^#[0-9a-f]{6}$/i;
  const DRIVE_ID = /^[A-Za-z0-9_-]{22}$/;
  const FONT_NAME = /^[A-Za-z0-9 _-]{1,60}$/;
  const KEY_COMBO = /^(?:(?:Ctrl|Alt|Shift|Meta)\+)*(?:[a-z0-9]|F\d{1,2}|Enter|Escape|Delete|Backspace|Space|ArrowUp|ArrowDown|ArrowLeft|ArrowRight|[#/?,.;'[\]\\=-])$/i;

  function cleanValue(rule, value) {
    switch (rule.type) {
      case "bool": return typeof value === "boolean" ? value : undefined;
      case "number": {
        const number = Number(value);
        if (typeof value === "boolean" || value === null || value === "" || !Number.isFinite(number)) return undefined;
        return Math.min(rule.max, Math.max(rule.min, number));
      }
      case "enum": return rule.values.includes(value) ? value : undefined;
      case "color": return typeof value === "string" && HEX.test(value) ? value.toLowerCase() : undefined;
      case "driveFile": return value === "" || (typeof value === "string" && DRIVE_ID.test(value)) ? value : undefined;
      case "font":
        if (typeof value !== "string") return undefined;
        if (FONT_CHOICES.includes(value)) return value;
        if (value.startsWith("local:") && FONT_NAME.test(value.slice(6))) return value;
        return undefined;
      case "list": return Array.isArray(value) ? [...new Set(value.filter(item => rule.of.includes(item)))] : undefined;
      case "order": {
        if (!Array.isArray(value)) return undefined;
        const list = [...new Set(value.filter(item => rule.of.includes(item)))];
        return [...list, ...rule.of.filter(item => !list.includes(item))];
      }
      case "shortcuts": {
        if (!value || typeof value !== "object") return undefined;
        const out = {};
        for (const action of SHORTCUT_ACTIONS) {
          const combo = value[action];
          out[action] = typeof combo === "string" && (combo === "" || KEY_COMBO.test(combo)) ? combo : DEFAULT_SHORTCUTS[action];
        }
        return out;
      }
      case "locale": return LOCALES.includes(value) ? value : undefined;
      default: return undefined;
    }
  }

  const getPath = (object, path) => path.split(".").reduce((node, key) => (node == null ? undefined : node[key]), object);
  function setPath(object, path, value) {
    const keys = path.split(".");
    let node = object;
    for (const key of keys.slice(0, -1)) node = node[key] && typeof node[key] === "object" ? node[key] : (node[key] = {});
    node[keys[keys.length - 1]] = value;
    return object;
  }
  const clone = value => JSON.parse(JSON.stringify(value));

  function sanitize(input, prefixes) {
    const out = {};
    if (!input || typeof input !== "object") return out;
    for (const [path, rule] of Object.entries(SCHEMA)) {
      if (prefixes && !prefixes.some(prefix => path.startsWith(prefix))) continue;
      const value = cleanValue(rule, getPath(input, path));
      if (value !== undefined) setPath(out, path, value);
    }
    return out;
  }
  function defaults() {
    const out = {};
    for (const [path, rule] of Object.entries(SCHEMA)) setPath(out, path, clone(rule.default));
    return out;
  }
  function resolved(preferences) {
    const out = defaults();
    const clean = sanitize(preferences);
    for (const path of Object.keys(SCHEMA)) {
      const value = getPath(clean, path);
      if (value !== undefined) setPath(out, path, value);
    }
    return out;
  }
  // Themes carry only appearance, typography, and layout values.
  const THEME_PREFIXES = ["appearance.", "typography.", "layout."];

  return { SCHEMA, FONT_CHOICES, STYLISTIC_SETS, NAV_ITEMS, SHORTCUT_ACTIONS, DEFAULT_SHORTCUTS, LOCALES, THEME_PREFIXES, cleanValue, getPath, setPath, sanitize, defaults, resolved };
});
