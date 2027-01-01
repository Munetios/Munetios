/*!
 * New SuperVidPlayer when the browser blocks site data. Reading localStorage or sessionStorage throws there, so this page gets
 * ones that only remember: everything works until the page closes or reloads, and nothing is kept in the browser.
 * Before every other script of the page that reads them.
 *
 *   SVPStorage.blocked        whether site data is blocked
 *   SVPStorage.say(key)       the string to show where `key` says something is saved in this browser
 *   "svp-not-saved" (document)  once, when someone first makes something that won't be kept
 */
(() => {
  "use strict";
  const works = (name) => {
    try {
      const store = window[name];
      if (!store) return false; // null in some web views
      const key = "svp-storage-check";
      if (!store.length) { store.setItem(key, "1"); store.removeItem(key); } // full of other things still counts as working
      return true;
    } catch { return false; }
  };
  const MADE = /^svp-(?:guest-(?:clips|follows|game-follows|playlists)$|blocked-accounts$|moments:)|^supervidplayer-custom-feeds$/; // not what's noted by itself, such as history
  let told = false;
  class Remembered {
    #values = new Map();
    get length() { return this.#values.size; }
    key(index) { return [...this.#values.keys()][index] ?? null; }
    getItem(key) { return this.#values.get(String(key)) ?? null; }
    setItem(key, value) {
      this.#values.set(String(key), String(value));
      if (told || !MADE.test(key)) return;
      told = true;
      document.dispatchEvent(new Event("svp-not-saved"));
    }
    removeItem(key) { this.#values.delete(String(key)); }
    clear() { this.#values.clear(); }
  }
  let blocked = false;
  for (const name of ["localStorage", "sessionStorage"]) {
    if (works(name)) continue;
    if (name === "localStorage") blocked = true;
    try { Object.defineProperty(window, name, { configurable: true, enumerable: true, value: new Remembered() }); } catch { /* every reader also handles blocked storage */ }
  }
  // A chosen language needs the page to load again, so the address brings it along (SVPLanguages.choose)
  const language = blocked && new URLSearchParams(location.search).get("lang");
  if (language) try { localStorage.setItem("mx-locale", language); } catch { /* the browser's language */ }
  window.SVPStorage = Object.freeze({ blocked, say: (key) => (blocked ? "svpNoSaveNote" : key) });
})();
