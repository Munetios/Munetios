import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import sharp from 'sharp';
import { createWasmImageCodec } from './svp-image-wasm.mjs';
import images from './svp-image.js';

const paths = {
  jpegDec: '@jsquash/jpeg/codec/dec/mozjpeg_dec.wasm',
  jpegEnc: '@jsquash/jpeg/codec/enc/mozjpeg_enc.wasm',
  png: '@jsquash/png/codec/pkg/squoosh_png_bg.wasm',
  webpDec: '@jsquash/webp/codec/dec/webp_dec.wasm',
  webpEnc: '@jsquash/webp/codec/enc/webp_enc.wasm',
  resize: '@jsquash/resize/lib/resize/pkg/squoosh_resize_bg.wasm',
};
const modules = Object.fromEntries(await Promise.all(Object.entries(paths).map(async ([name, file]) => [name, await WebAssembly.compile(await readFile(new URL('../node_modules/' + file, import.meta.url)))])));
images.useImageCodec(createWasmImageCodec(modules));

for (const format of ['jpeg', 'png', 'webp', 'gif']) {
  for (const [width, height] of [[640, 360], [2560, 1440]]) {
    test(`Worker thumbnail codec accepts ${width}x${height} ${format}`, async () => {
      const input = await sharp({ create: { width, height, channels: 4, background: { r: 100, g: 30, b: 180, alpha: 0.7 } } })[format]().toBuffer();
      const result = await images.normalize(input, { width: 1920, height: 1080, output: 'jpeg', quality: 88, maxPixels: 40000000 });
      const metadata = await sharp(result).metadata();
      assert.equal(metadata.format, 'jpeg');
      assert.equal(metadata.width, Math.min(width, 1920));
      assert.equal(metadata.height, Math.min(height, 1080));
    });
  }
}

test('Worker codec extracts a bounded storyboard tile and rejects out-of-bounds regions', async () => {
  const bytes = await sharp({ create: { width: 1600, height: 900, channels: 3, background: '#a020d0' } }).jpeg().toBuffer();
  const output = await images.normalize(bytes, { region: { left: 160, top: 90, width: 160, height: 90 }, width: 640, height: 640, output: 'jpeg' });
  const info = await sharp(output).metadata();
  assert.equal(info.width, 160);
  assert.equal(info.height, 90);
  await assert.rejects(images.normalize(bytes, { region: { left: -1, top: 0, width: 160, height: 90 }, width: 640, height: 640 }), /invalid_crop/);
});
