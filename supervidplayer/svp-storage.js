(() => {
  "use strict";

  function storage(area) {
    const temporary = new Map();

    function write(key, value) {
      try {
        if (value === null) window[area].removeItem(key);
        else window[area].setItem(key, value);
        temporary.delete(key);
      } catch {
        temporary.set(key, value);
      }
    }

    return Object.freeze({
      getItem(key) {
        if (temporary.has(key)) return temporary.get(key);
        try { return window[area].getItem(key); }
        catch { return null; }
      },
      setItem: (key, value) => write(key, String(value)),
      removeItem: key => write(key, null),
    });
  }

  window.SVPStorage = Object.freeze({
    local: storage("localStorage"),
    session: storage("sessionStorage"),
  });
})();
