'use strict';
// 360° and VR videos. A video's layout is { projection: 360 | 180, stereo: 'mono' | 'top-bottom' | 'side-by-side' },
// or null for a flat video. It's found in the upload's metadata (Spherical Video V2 / Google spherical metadata and
// Stereo 3D side data, read by ffprobe) and the creator can set it in Studio (Details › 360° and VR). The player
// (svp-vr.js in the client) draws such a video on a sphere you can look around in, or in a VR headset (WebXR).
// Encoding drops the metadata from the renditions, so the layout lives on the video record.

const choices = {
  flat: null,
  360: { projection: 360, stereo: 'mono' },
  '360-tb': { projection: 360, stereo: 'top-bottom' },
  '360-sbs': { projection: 360, stereo: 'side-by-side' },
  180: { projection: 180, stereo: 'mono' },
  '180-sbs': { projection: 180, stereo: 'side-by-side' },
  '180-tb': { projection: 180, stereo: 'top-bottom' },
};
const choiceOf = layout => layout ? Object.keys(choices).find(key => choices[key] && choices[key].projection === layout.projection && choices[key].stereo === layout.stereo) || '360' : 'flat';

// ffprobe stream side data -> layout, or null when the file says nothing about it
function detect(stream) {
  const sides = Array.isArray(stream?.side_data_list) ? stream.side_data_list : [];
  const spherical = sides.find(item => /spherical/i.test(String(item.side_data_type || '')) || item.projection !== undefined);
  if (!spherical || !/equirectangular/i.test(String(spherical.projection || ''))) return null;
  // Bounds are 0.32 fixed point fractions cropped from each side; about half cropped left + right is VR180
  const cropped = (Number(spherical.bound_left) || 0) + (Number(spherical.bound_right) || 0);
  const projection = cropped / 2 ** 32 > 0.4 ? 180 : 360;
  const stereoSide = sides.find(item => /stereo/i.test(String(item.side_data_type || '')) && item.type !== undefined);
  const type = String(stereoSide?.type || '').toLowerCase();
  const stereo = /top|bottom/.test(type) ? 'top-bottom' : /side/.test(type) ? 'side-by-side' : 'mono';
  return { projection, stereo };
}

// The creator's choice from Studio: 'auto' goes back to what the file said
function choose(document, choice) {
  if (choice === 'auto') { delete document.vrChoice; document.vr = document.vrDetected || null; return true; }
  if (!Object.prototype.hasOwnProperty.call(choices, choice)) return false;
  document.vrChoice = choice;
  document.vr = choices[choice] ? { ...choices[choice] } : null;
  return true;
}

module.exports = { detect, choose, choices, choiceOf };
