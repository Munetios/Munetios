/*!
 * SuperVidPlayer Short detection (svp-short-detect.js)
 *
 *   SVPShortDetect.isShort(video)                  // a video record: { durationSeconds | duration, width, height, kind }
 *   SVPShortDetect.isShort({ duration, width, height })
 *   SVPShortDetect.isShort(videoElement)           // an HTMLVideoElement after loadedmetadata
 *
 * A Short is under 300 seconds and vertical 9:16 (height / width ≥ 1.7, so small encoder padding still counts).
 * Records from older uploads without dimensions fall back to their kind ("short").
 * Safe to load more than once (the watch page and the Shorts page both load it).
 */
(function () {
  "use strict";
  if (window.SVPShortDetect) return;
  const MAX_SECONDS = 300;
  const MIN_RATIO = 1.7;  // 16 / 9 = 1.778
  const MAX_RATIO = 1.86; // taller than 9:16 plus tolerance isn't a 9:16 Short
  const number = value => { const n = Number(value); return Number.isFinite(n) && n > 0 ? n : 0; };

  function measure(value) {
    if (!value) return { duration: 0, width: 0, height: 0, kind: "" };
    if (typeof HTMLVideoElement !== "undefined" && value instanceof HTMLVideoElement) {
      return { duration: number(value.duration), width: number(value.videoWidth), height: number(value.videoHeight), kind: "" };
    }
    return {
      duration: number(value.durationSeconds ?? value.duration),
      width: number(value.width ?? value.videoWidth),
      height: number(value.height ?? value.videoHeight),
      kind: String(value.kind || ""),
    };
  }
  function isVertical(width, height) {
    if (!width || !height) return false;
    const ratio = height / width;
    return ratio >= MIN_RATIO && ratio <= MAX_RATIO;
  }
  function isShort(value) {
    const { duration, width, height, kind } = measure(value);
    if (!(duration > 0 && duration < MAX_SECONDS)) return false;
    if (width && height) return isVertical(width, height);
    return kind === "short";
  }
  // Uses the record first, then the real picture size once the media element knows it
  function isShortMedia(video, media) {
    if (isShort(video)) return true;
    if (!media || !media.videoWidth) return false;
    const record = measure(video);
    return isShort({ duration: record.duration || media.duration, width: media.videoWidth, height: media.videoHeight });
  }

  window.SVPShortDetect = Object.freeze({ isShort, isShortMedia, isVertical, MAX_SECONDS, MIN_RATIO });
})();
