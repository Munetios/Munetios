((root, factory) => {
  const plan = factory();
  if (typeof module === 'object' && module.exports) module.exports = plan;
  else root.SVPProcessingPlan = plan;
})(typeof self === 'undefined' ? globalThis : self, () => {
  'use strict';
  const durations = Object.freeze({ 144: 6, 240: 5.5, 360: 5, 480: 5, 720: 4, 1080: 3, 1440: 2.5, 2160: 2 });
  const heights = Object.freeze(Object.keys(durations).map(Number));
  function qualities(sourceHeight) {
    const source = Number(sourceHeight);
    if (!(source > 0)) return [];
    const supported = heights.filter(height => height <= source);
    return supported.length ? supported : [Math.max(2, Math.floor(source / 2) * 2)];
  }
  const segmentSeconds = height => durations[Number(height)] || 6;
  return Object.freeze({ heights, durations, qualities, segmentSeconds, maxHeight: 2160 });
});
