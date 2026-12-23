(() => {
  "use strict";
  window.SVPProgress = Object.freeze({
    set() {},
    begin: () => () => {},
    track: work => work(),
  });
})();
