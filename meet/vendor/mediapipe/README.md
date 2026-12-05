# MediaPipe Tasks Vision (vendored)

Used by Munetios Meet for on-device background blur and background replacement. Nothing is sent off the device.

- `vision_bundle.mjs`, `wasm/*`: `@mediapipe/tasks-vision` 0.10.35 from npm, Apache License 2.0, Copyright Google LLC.
- `selfie_segmenter.tflite`: MediaPipe Selfie Segmenter (float16), Apache License 2.0, Copyright Google LLC.

Loaded only when someone turns on a background effect. Source maps are removed.
