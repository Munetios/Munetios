'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const plan = require('../supervidplayer/svp-processing-plan');
test('quality order starts at 144p, never upscales and stops at 4K', () => {
  assert.deepEqual(plan.qualities(4320), [144, 240, 360, 480, 720, 1080, 1440, 2160]);
  assert.deepEqual(plan.qualities(1080), [144, 240, 360, 480, 720, 1080]);
  assert.deepEqual(plan.qualities(300), [144, 240]);
  assert.deepEqual(plan.qualities(100), [100]);
  assert.deepEqual(plan.qualities(0), []);
  assert.deepEqual(plan.heights.map(plan.segmentSeconds), [6, 5.5, 5, 5, 4, 3, 2.5, 2]);
});
