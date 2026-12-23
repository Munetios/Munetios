'use strict';
const assert = require('node:assert/strict');
const sharp = require('sharp');
(async () => {
  for (const format of ['jpeg', 'png', 'webp', 'gif']) {
    for (const [width, height] of [[640, 360], [2560, 1440]]) {
      const input = await sharp({ create: { width, height, channels: 4, background: { r: 100, g: 30, b: 180, alpha: 0.7 } } })[format]().toBuffer();
      const response = await fetch('http://127.0.0.1:8796', { method: 'POST', body: input });
      const output = Buffer.from(await response.arrayBuffer());
      assert.equal(response.status, 200, `${format} ${width}: ${output.toString()}`);
      const info = await sharp(output).metadata();
      assert.equal(info.format, 'jpeg');
      assert.equal(info.width, Math.min(width, 1920));
      assert.equal(info.height, Math.min(height, 1080));
      console.log(`PASS real Worker thumbnail codec: ${format} ${width}x${height}`);
    }
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
