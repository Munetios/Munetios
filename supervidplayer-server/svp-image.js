'use strict';
// Image re-encoding for avatars, banners and custom thumbnails: only real pixels are stored, so anything embedded in
// the upload (metadata, payloads after the image data) is dropped. On a server this uses sharp; SuperVidPlayer on
// Cloudflare (no native modules) injects a WebAssembly codec with useImageCodec (svp-image-wasm.mjs).
//
//   normalize(bytes, { declared, crop, ratio, width, height, output: 'webp' | 'jpeg', quality, maxPixels })
//     declared  the format the upload claims (png, jpeg, webp or gif): it must be what the bytes really are
//     crop      { x, y, zoom } in 0..1 / 1..4, cutting a ratio-shaped window (1 = square, 5 = banner) after rotation
//   → Buffer in the output format, never larger than width × height (fit inside, no enlargement)
let codec = null;
function useImageCodec(implementation) { codec = implementation; }

// The crop window, in pixels of the upright image
function cropBox(w, h, crop, ratio) {
  const { x, y, zoom } = crop;
  if (![x, y, zoom].every(Number.isFinite) || x < 0 || x > 1 || y < 0 || y > 1 || zoom < 1 || zoom > 4) throw new Error('invalid_crop');
  const cw = Math.max(1, Math.floor(Math.min(w, h * ratio) / zoom));
  const ch = Math.max(1, Math.min(h, Math.floor(cw / ratio)));
  return { left: Math.round((w - cw) * x), top: Math.round((h - ch) * y), width: cw, height: ch };
}

function regionBox(w, h, region) {
  const { left, top, width, height } = region;
  if (![left, top, width, height].every(Number.isSafeInteger) || left < 0 || top < 0 || width < 1 || height < 1 || left + width > w || top + height > h) throw new Error('invalid_crop');
  return { left, top, width, height };
}

async function normalize(bytes, { declared, crop = null, region = null, ratio = 1, width, height, output = 'webp', quality = 85, maxPixels = 32000000 }) {
  if (codec) return codec.normalize(bytes, { declared, crop, region, ratio, width, height, output, quality, maxPixels, cropBox, regionBox });
  const decoder = require('sharp')(bytes, { limitInputPixels: maxPixels, failOn: 'warning' });
  const { width: w0, height: h0, orientation, format } = await decoder.metadata();
  if (!w0 || !h0 || (declared && declared !== format)) throw new Error('invalid_image');
  const rotated = decoder.rotate();
  if (crop != null) {
    const swapped = orientation >= 5 && orientation <= 8;
    rotated.extract(cropBox(swapped ? h0 : w0, swapped ? w0 : h0, crop, ratio));
  }
  if (region != null) {
    const swapped = orientation >= 5 && orientation <= 8;
    rotated.extract(regionBox(swapped ? h0 : w0, swapped ? w0 : h0, region));
  }
  const resized = rotated.resize({ width, height, fit: 'inside', withoutEnlargement: true });
  return output === 'jpeg' ? resized.jpeg({ quality }).toBuffer() : resized.webp({ quality }).toBuffer();
}

module.exports = { normalize, useImageCodec, cropBox, regionBox };
