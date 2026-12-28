/*
 * Runs the AI eraser model outside the page for Safari and every iPhone and iPad browser.
 * WebAssembly memory can grow but never shrink, so ai-eraser.js ends this worker after each erase
 * to give all of it back. Uses the WebAssembly-only runtime: no WebGPU.
 */
"use strict";
let session = null;

async function start({ base, model }) {
  importScripts(`${base}ort.wasm.min.js`);
  ort.env.wasm.wasmPaths = base;
  ort.env.wasm.numThreads = 1;
  session = await ort.InferenceSession.create(model, { executionProviders: ["wasm"] });
}

async function run({ image, mask, w, h }) {
  const result = await session.run({
    [session.inputNames[0]]: new ort.Tensor("uint8", image, [1, 3, h, w]),
    [session.inputNames[1]]: new ort.Tensor("uint8", mask, [1, 1, h, w]),
  });
  return new Uint8Array(result[session.outputNames[0]].data);
}

self.onmessage = async ({ data }) => {
  try {
    if (data.type === "start") { await start(data); self.postMessage({}); return; }
    const output = await run(data);
    self.postMessage({ output }, [output.buffer]);
  } catch (error) {
    self.postMessage({ error: String(error?.message || error) });
  }
};
