# SuperVidPlayer server

The API behind [supervidplayer.net](https://supervidplayer.net). It runs on Cloudflare (a Worker, a SQLite Durable Object and R2); see `developer-beta/d1/supervidplayer-storage.mjs`.

## Not included here

The code for SafeVideo, moderation and copyright checks runs in production but isn't published, so it can't be studied to get around it. Where a public file used to contain part of it, a comment says so.

The server doesn't start without these files. That's on purpose: a copy without its safety checks shouldn't go online. **Never deploy SuperVidPlayer from this repository.**

- `supervidplayer-server/channel-moderation.js`
- `supervidplayer-server/supervidplayer-safety.js`
- `supervidplayer-server/svp-safevideo.js`
- `supervidplayer-server/svp-content-safety.js`
- `supervidplayer-server/svp-caption-safety.js`
- `supervidplayer-server/svp-content-checks.js`
- `supervidplayer-server/svp-copyright-library.js`
- `supervidplayer-server/svp-copyright-match.js`
- `supervidplayer-server/svp-guidelines.js`
- `supervidplayer-server/svp-standing.js`
- `supervidplayer-server/svp-visual-review.js`
- `supervidplayer-server/svp-edge-jobs.js`
- `supervidplayer-server/community-frame-checks.test.cjs`
- `supervidplayer-server/content-checks.test.js`
- `supervidplayer-server/copyright-match.test.js`
- `supervidplayer-server/visual-review.test.cjs`
- `supervidplayer-server/strict-draft.test.cjs`
- `supervidplayer-server/webfilter-policy.test.cjs`
- `supervidplayer-server/video-system.test.js`
- `supervidplayer-server/channel-system.test.js`
- `supervidplayer-server/job-recovery.test.cjs`
- `supervidplayer/studio/studio-checks.js`
- `supervidplayer/studio/studio-copyright.js`
- `supervidplayer/studio/studio-moderation.js`
- `supervidplayer/studio/studio-safevideo.js`
- `supervidplayer/studio/components/copyright-link.html`
- `supervidplayer/svp-fingerprint.js`
- `supervidplayer/svp-process-worker.js`
- `supervidplayer/svp-upload-checks-i18n.js`
- `supervidplayer/svp-copyright-library-i18n.js`
- `scripts/test-supervidplayer-upload-checks.cjs`
- `scripts/sync-supervidplayer-upload-checks-i18n.cjs`
- `scripts/test-supervidplayer-processor.cjs`
- `scripts/test-supervidplayer-webfilter-production.cjs`
- `supervidplayer/vendor/chromaprint/`

Uploaded media, databases, signing keys, game artwork and the built APK are left out too.
