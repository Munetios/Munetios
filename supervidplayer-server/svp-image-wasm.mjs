// SuperVidPlayer image codec for Cloudflare Workers (no sharp there): jSquash's WebAssembly builds of MozJPEG, libwebp,
// the Squoosh PNG codec and the Squoosh resizer (Apache-2.0), plus a small first-frame GIF decoder. Installed with
// svp-image.js useImageCodec; does what sharp does there: check the real format, rotate upright (EXIF), crop, fit
// inside the size without enlarging, and encode again so only pixels are kept.
//   createWasmImageCodec({ jpegDec, jpegEnc, png, webpDec, webpEnc, resize })  each a compiled WebAssembly.Module
import decodeJpeg, { init as initJpegDec } from '@jsquash/jpeg/decode.js';
import encodeJpeg, { init as initJpegEnc } from '@jsquash/jpeg/encode.js';
import decodePng, { init as initPng } from '@jsquash/png/decode.js';
import decodeWebp, { init as initWebpDec } from '@jsquash/webp/decode.js';
import encodeWebp, { init as initWebpEnc } from '@jsquash/webp/encode.js';
import resize, { initResize } from '@jsquash/resize';

const fail = () => { throw new Error('invalid_image'); };

// The format the bytes really are, and the size their header claims (checked before decoding, so a tiny file
// that claims to be enormous is refused instead of exhausting memory)
export function probe(bytes) {
  const b = bytes, u16be = i => (b[i] << 8) | b[i + 1], u16le = i => b[i] | (b[i + 1] << 8), u32be = i => ((b[i] << 24) >>> 0) + ((b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]);
  const ascii = (i, n) => String.fromCharCode(...b.subarray(i, i + n));
  if (b.length > 24 && b[0] === 0x89 && ascii(1, 3) === 'PNG') return { format: 'png', width: u32be(16), height: u32be(20) };
  if (b.length > 10 && ascii(0, 4) === 'GIF8') return { format: 'gif', width: u16le(6), height: u16le(8) };
  if (b.length > 30 && ascii(0, 4) === 'RIFF' && ascii(8, 4) === 'WEBP') {
    const kind = ascii(12, 4);
    if (kind === 'VP8 ') return { format: 'webp', width: u16le(26) & 0x3fff, height: u16le(28) & 0x3fff };
    if (kind === 'VP8L') { const v = b[21] | (b[22] << 8) | (b[23] << 16) | (b[24] << 24); return { format: 'webp', width: (v & 0x3fff) + 1, height: ((v >>> 14) & 0x3fff) + 1 }; }
    if (kind === 'VP8X') return { format: 'webp', width: 1 + (b[24] | (b[25] << 8) | (b[26] << 16)), height: 1 + (b[27] | (b[28] << 8) | (b[29] << 16)) };
    fail();
  }
  if (b.length > 4 && b[0] === 0xff && b[1] === 0xd8) {
    let i = 2, orientation = 1;
    while (i + 9 < b.length) {
      if (b[i] !== 0xff) fail();
      const marker = b[i + 1], length = u16be(i + 2);
      if (marker === 0xe1 && ascii(i + 4, 4) === 'Exif') orientation = exifOrientation(b.subarray(i + 10, i + 2 + length));
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) return { format: 'jpeg', height: u16be(i + 5), width: u16be(i + 7), orientation };
      i += 2 + length;
    }
  }
  fail();
}
function exifOrientation(t) {
  if (t.length < 8) return 1;
  const le = t[0] === 0x49, u16 = i => le ? t[i] | (t[i + 1] << 8) : (t[i] << 8) | t[i + 1];
  const u32 = i => le ? (t[i] | (t[i + 1] << 8) | (t[i + 2] << 16)) + t[i + 3] * 16777216 : t[i] * 16777216 + ((t[i + 1] << 16) | (t[i + 2] << 8) | t[i + 3]);
  const ifd = u32(4);
  if (ifd + 2 > t.length) return 1;
  for (let n = 0, count = u16(ifd); n < count; n++) {
    const entry = ifd + 2 + n * 12;
    if (entry + 12 > t.length) break;
    if (u16(entry) === 0x0112) { const value = u16(entry + 8); return value >= 1 && value <= 8 ? value : 1; }
  }
  return 1;
}

// GIF: the first frame, composited on a transparent canvas (what sharp keeps from an animated GIF)
export function decodeGif(b) {
  let i = 6;
  const width = b[i] | (b[i + 1] << 8), height = b[i + 2] | (b[i + 3] << 8), flags = b[i + 4];
  i += 7;
  let global = null, transparent = -1;
  if (flags & 0x80) { const size = 3 * (1 << ((flags & 7) + 1)); global = b.subarray(i, i + size); i += size; }
  const skipBlocks = () => { while (i < b.length && b[i]) i += b[i] + 1; i++; };
  while (i < b.length) {
    const kind = b[i++];
    if (kind === 0x21) {
      const label = b[i++];
      if (label === 0xf9 && b[i] >= 4) { if (b[i + 1] & 1) transparent = b[i + 4]; }
      skipBlocks();
    } else if (kind === 0x2c) {
      const left = b[i] | (b[i + 1] << 8), top = b[i + 2] | (b[i + 3] << 8), w = b[i + 4] | (b[i + 5] << 8), h = b[i + 6] | (b[i + 7] << 8), f = b[i + 8];
      i += 9;
      let palette = global;
      if (f & 0x80) { const size = 3 * (1 << ((f & 7) + 1)); palette = b.subarray(i, i + size); i += size; }
      if (!palette) fail();
      const minCode = b[i++];
      if (minCode < 2 || minCode > 11) fail();
      const chunks = [];
      while (i < b.length && b[i]) { chunks.push(b.subarray(i + 1, i + 1 + b[i])); i += b[i] + 1; }
      const data = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
      chunks.reduce((at, c) => (data.set(c, at), at + c.length), 0);
      const indexes = lzw(data, minCode, w * h);
      const rgba = new Uint8ClampedArray(width * height * 4);
      const interlaced = Boolean(f & 0x40), rows = [];
      if (interlaced) for (const [start, step] of [[0, 8], [4, 8], [2, 4], [1, 2]]) for (let r = start; r < h; r += step) rows.push(r);
      for (let n = 0; n < w * h; n++) {
        const code = indexes[n];
        if (code === transparent || code * 3 + 2 >= palette.length) continue;
        const row = interlaced ? rows[Math.floor(n / w)] : Math.floor(n / w), x = left + (n % w), y = top + row;
        if (x >= width || y >= height) continue;
        const o = (y * width + x) * 4;
        rgba[o] = palette[code * 3]; rgba[o + 1] = palette[code * 3 + 1]; rgba[o + 2] = palette[code * 3 + 2]; rgba[o + 3] = 255;
      }
      return { data: rgba, width, height };
    } else if (kind === 0x3b) break;
    else fail();
  }
  fail();
}
function lzw(data, minCode, pixels) {
  const clear = 1 << minCode, end = clear + 1, out = new Uint8Array(pixels);
  const prefix = new Int16Array(4096), suffix = new Uint8Array(4096), firsts = new Uint8Array(4096), stack = new Uint8Array(4097);
  for (let c = 0; c < clear; c++) { suffix[c] = c; firsts[c] = c; prefix[c] = -1; }
  let size = minCode + 1, next = end + 1, previous = -1, bits = 0, buffer = 0, written = 0;
  for (let p = 0; p < data.length && written < pixels;) {
    while (bits < size && p < data.length) { buffer |= data[p++] << bits; bits += 8; }
    if (bits < size) break;
    const code = buffer & ((1 << size) - 1);
    buffer >>>= size; bits -= size;
    if (code === clear) { size = minCode + 1; next = end + 1; previous = -1; continue; }
    if (code === end) break;
    if (previous === -1) { out[written++] = suffix[code]; previous = code; continue; }
    let current = code, top = 0;
    if (code >= next) { stack[top++] = firsts[previous]; current = previous; }
    while (current >= clear) { stack[top++] = suffix[current]; current = prefix[current]; }
    stack[top++] = suffix[current];
    while (top && written < pixels) out[written++] = stack[--top];
    // New entry: the previous string plus the first byte of this one
    if (next < 4096) {
      prefix[next] = previous; suffix[next] = code < next ? firsts[code] : firsts[previous]; firsts[next] = firsts[previous];
      next++;
      if (next === 1 << size && size < 12) size++;
    }
    previous = code;
  }
  return out;
}

const image = (data, width, height) => ({ data, width, height, colorSpace: 'srgb' });
function extract({ data, width }, box) {
  const out = new Uint8ClampedArray(box.width * box.height * 4);
  for (let row = 0; row < box.height; row++) {
    const from = ((box.top + row) * width + box.left) * 4;
    out.set(data.subarray(from, from + box.width * 4), row * box.width * 4);
  }
  return image(out, box.width, box.height);
}

export function createWasmImageCodec(modules) {
  let ready = null;
  const start = () => ready ||= Promise.all([
    initJpegDec(modules.jpegDec), initJpegEnc(modules.jpegEnc), initPng(modules.png),
    initWebpDec(modules.webpDec), initWebpEnc(modules.webpEnc), initResize(modules.resize),
  ]);
  return {
    async normalize(bytes, { declared, crop, region, ratio, width, height, output, quality, maxPixels, cropBox, regionBox }) {
      await start();
      const view = new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      const info = probe(view);
      if (!info.width || !info.height || info.width * info.height > maxPixels || (declared && declared !== info.format)) fail();
      const buffer = view.slice().buffer;
      let picture;
      if (info.format === 'gif') picture = decodeGif(view);
      else if (info.format === 'png') picture = await decodePng(buffer);
      else if (info.format === 'webp') picture = await decodeWebp(buffer);
      else {
        // A cut-off JPEG still decodes (grey below the cut): sharp refuses it, so the end marker must be there
        let end = false;
        for (let i = view.length - 2; i > 2 && !end; i--) end = view[i] === 0xff && view[i + 1] === 0xd9;
        if (!end) fail();
        // jSquash's preserveOrientation: true turns the picture upright from its EXIF orientation (as sharp's rotate())
        picture = await decodeJpeg(buffer, { preserveOrientation: true });
      }
      if (!picture?.width || !picture?.height) fail();
      picture = image(new Uint8ClampedArray(picture.data.buffer, picture.data.byteOffset, picture.width * picture.height * 4), picture.width, picture.height);
      if (crop != null) picture = extract(picture, cropBox(picture.width, picture.height, crop, ratio));
      if (region != null) picture = extract(picture, regionBox(picture.width, picture.height, region));
      const scale = Math.min(1, width / picture.width, height / picture.height);
      if (scale < 1) {
        picture = await resize(picture, { width: Math.max(1, Math.round(picture.width * scale)), height: Math.max(1, Math.round(picture.height * scale)), method: 'lanczos3' });
      }
      const encoded = output === 'jpeg' ? await encodeJpeg(picture, { quality }) : await encodeWebp(picture, { quality });
      return Buffer.from(encoded);
    },
  };
}
