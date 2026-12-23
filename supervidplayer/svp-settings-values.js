((root) => {
  "use strict";
  const fields = {
    alwaysCaptions: false, videoPreviews: true, reactionPercent: false, theme: "system",
    safeVideo: "moderate", safeComments: false, country: "auto", activeChannelId: null,
    // Caption appearance (viewer). Weight 380 is the default; reset always returns to it.
    captions: {
      font: "munetios", customFont: "", size: 100, weight: 380, letterSpacing: 0, lineHeight: 135,
      color: "#FFFFFF", opacity: 100, outline: false, outlineWidth: 2, outlineColor: "#000000", shadow: true, shadowIntensity: 60,
      appearance: "liquid", background: "#08060F", backgroundOpacity: 50, padding: 8, radius: 18,
      borderColor: "#FFFFFF", borderOpacity: 0, borderWidth: 0, backgroundWidth: "line",
      glassOpacity: 30, glassTint: "#1A1030", glassSaturation: 180, glassBrightness: 100, glassBlur: 2,
      offsetX: 0, offsetY: 0, safeMargin: 5, maxWidth: 80, placement: "bottom", override: false, preset: "default",
    },
    captionPresets: [],
    appearance: {
      background: "#110736", textColor: "#F6F3FF", sidebarPosition: "start",
      reduceTransparency: false, reduceMotion: false, sidebarOrder: [], hiddenSidebar: [],
    },
    notifications: { mentions: true, uploads: true, comments: true, replies: true, posts: true },
    privacy: { allowMentions: true, privateFollowers: false, hideTrending: false },
    // Wellbeing runs on this device: times are "HH:MM" in local time, durations are minutes (0 = off).
    wellbeing: {
      sleepTimer: 0, sleepEndOfVideo: false, breakReminder: 0, dailyLimit: 0, trackWatchTime: true,
      bedtime: false, bedtimeStart: "22:00", bedtimeEnd: "06:00",
      quietHours: false, quietStart: "22:00", quietEnd: "07:00",
      grayscale: false, reduceStimulation: false,
    },
    advanced: { debugVideo: false, syncDuration: false },
  };
  const groups = ["appearance", "notifications", "privacy", "wellbeing", "advanced", "captions"];
  const captionRanges = {
    size: [50, 300], weight: [100, 1000], letterSpacing: [-5, 20], lineHeight: [100, 250], opacity: [0, 100], outlineWidth: [0, 8],
    shadowIntensity: [0, 100], backgroundOpacity: [0, 100], padding: [0, 40], radius: [0, 40], borderOpacity: [0, 100], borderWidth: [0, 8],
    glassOpacity: [1, 50], glassSaturation: [100, 200], glassBrightness: [50, 150], glassBlur: [0, 2],
    offsetX: [-40, 40], offsetY: [-40, 40], safeMargin: [0, 20], maxWidth: [30, 100],
  };
  const captionChoices = {
    font: ["munetios", "system", "sans", "serif", "mono", "rounded", "casual", "accessible", "custom"],
    appearance: ["none", "transparent", "solid", "liquid", "frosted"], backgroundWidth: ["line", "container"],
    placement: ["bottom", "middle", "top"],
    preset: ["default", "classic", "contrast", "transparent", "liquid", "frosted", "large", "minimal", "custom"],
  };
  // Settings that were removed (Italic captions): saved copies are ignored and dropped on the next merge
  const retired = { captions: ["italic"] };
  function validCaptions(value) {
    for (const [name, item] of Object.entries(value)) {
      if (retired.captions.includes(name)) continue;
      if (!Object.hasOwn(fields.captions, name)) return false;
      if (captionRanges[name] && !(typeof item === "number" && item >= captionRanges[name][0] && item <= captionRanges[name][1])) return false;
      if (captionChoices[name] && !captionChoices[name].includes(item)) return false;
      if (/Color$|^color$|^background$|^glassTint$/.test(name) && !color(item)) return false;
      if (typeof fields.captions[name] === "boolean" && typeof item !== "boolean") return false;
      if (name === "customFont" && !(typeof item === "string" && /^[\p{L}\p{N} ._-]{0,80}$/u.test(item))) return false;
    }
    return true;
  }
  const intervals = [0, 15, 30, 45, 60, 90];
  const dailyLimits = [0, 15, 30, 45, 60, 90, 120, 180, 240, 300];
  const clockTime = value => typeof value === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
  function validWellbeing(name, item) {
    if (!Object.hasOwn(fields.wellbeing, name)) return true;
    if (typeof fields.wellbeing[name] === "boolean") return typeof item === "boolean";
    if (name === "dailyLimit") return dailyLimits.includes(item);
    if (typeof fields.wellbeing[name] === "string") return clockTime(item);
    return intervals.includes(item);
  }
  const sidebarIds = ["home", "shorts", "trending", "followers", "channel", "history", "playlists", "clips", "downloads",
    "watch-later", "liked", "music", "gaming", "live", "podcasts", "learning", "news", "report-history"];
  const object = value => value && typeof value === "object" && !Array.isArray(value);
  const color = value => typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value);

  function merge(prior = {}, patch = {}) {
    const result = { ...fields, ...prior, ...patch };
    for (const group of groups) {
      result[group] = { ...fields[group], ...(object(prior[group]) ? prior[group] : {}), ...(object(patch[group]) ? patch[group] : {}) };
      for (const name of retired[group] || []) delete result[group][name];
    }
    return result;
  }

  function valid(patch) {
    for (const [key, value] of Object.entries(patch)) {
      if (Object.hasOwn(fields, key) && typeof fields[key] === "boolean" && typeof value !== "boolean") return false;
      if (groups.includes(key)) {
        if (!object(value)) return false;
        for (const [name, item] of Object.entries(value)) {
          if (typeof fields[key][name] === "boolean" && typeof item !== "boolean") return false;
          if (key === "wellbeing" && !validWellbeing(name, item)) return false;
          if (key === "captions" && !validCaptions({ [name]: item })) return false;
          if (key !== "appearance") continue;
          if (["background", "textColor"].includes(name) && !color(item)) return false;
          if (name === "sidebarPosition" && !["start", "end"].includes(item)) return false;
          if (["sidebarOrder", "hiddenSidebar"].includes(name) &&
              (!Array.isArray(item) || new Set(item).size !== item.length || item.some(id => !sidebarIds.includes(id)))) return false;
        }
      }
    }
    if (patch.captionPresets !== undefined) {
      if (!Array.isArray(patch.captionPresets) || patch.captionPresets.some(preset => !object(preset) || typeof preset.id !== "string" || preset.id.length > 80 ||
        typeof preset.name !== "string" || !preset.name.trim() || preset.name.length > 60 || !object(preset.style) || !validCaptions(preset.style))) return false;
    }
    return true;
  }

  const values = { fields, groups, merge, valid, intervals, dailyLimits, clockTime, sidebarIds, color, captionRanges, captionChoices, validCaptions };
  if (typeof module === "object" && module.exports) module.exports = values;
  else root.SVPSettingsValues = values;
})(globalThis);
