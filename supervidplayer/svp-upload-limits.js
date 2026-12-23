/*!
 * SuperVidPlayer upload limit, shared by the server (require) and both upload screens (window.SVPUploadLimits).
 *   MAX_BYTES  10 GB per video file (10 × 1024³ bytes: a file Windows shows as 10 GB fits). Any length is fine
 *              as long as the file fits.
 * The browser checks before uploading; the server always checks too.
 */
(function (root) {
  "use strict";
  const MAX_BYTES = 10 * 1024 * 1024 * 1024;
  const tooLarge = (bytes) => Number(bytes) > MAX_BYTES;
  // null when the file is within the limit, otherwise "too_large"
  const check = async (file) => tooLarge(file?.size) ? "too_large" : null;
  const api = Object.freeze({ MAX_BYTES, tooLarge, check });
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.SVPUploadLimits = api;
})(typeof window === "undefined" ? globalThis : window);
