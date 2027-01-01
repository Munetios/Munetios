# New SuperVidPlayer

The player at [supervidplayer.net](https://supervidplayer.net). It has no build step: `index.html` is the page, `components/` has its parts, and `studio-app/` is SuperVidPlayer Studio. `munetios-ui/` is the version of Munetios UI v4 it uses.

After changing a file here, run `npm run sync:supervidplayer-new:pages`. It copies `index.html` to every page's folder and lists the files for offline use.

`developer-beta/svp-addresses.mjs` decides which addresses open this player and which open Classic (`supervidplayer/`).

## Not included here

The code for SafeVideo, moderation and copyright checks runs in production but isn't published, so it can't be studied to get around it. Where a public file used to contain part of it, a comment says so. Studio doesn't open without these files:

- `supervidplayer-new/studio-app/checks.js`
- `supervidplayer-new/studio-app/copyright.js`
- `supervidplayer-new/studio-app/moderation.js`
- `supervidplayer-new/studio-app/safevideo.js`
- `supervidplayer-new/studio-app/process-worker.js`

The server code for its newest features isn't in this repository yet, and **SuperVidPlayer is never deployed from here**.
