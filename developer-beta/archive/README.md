# Munetios archive

Run `node local.mjs` from this directory with Node 22.15 or newer. Open [Search](http://127.0.0.1:8794/munetios-search/v/2026-03-20/). Set ARCHIVE_PORT to use another port.

The standalone Worker configuration is `../archive.wrangler.toml`. Keep it separate from the live app Worker. Only activate the Search shortcut after the archive hostname is serving the Worker.

## URLs

- `/munetios-search/v/latest/` redirects to the latest indexed Search day. Ordinary Search without a version still opens live Search.
- `/munetios-search/versions.json` lists commit IDs and timestamps, including merged branches.
- `/munetios-search/v/2026-03-20/apps/` opens the archived launcher.
- `/munetios-search/v/a7c0473/` selects an unambiguous commit prefix of at least seven characters.
- `/munetios-api/v/2026-03-20/beautiful-css/beautiful.css` serves the API stylesheet with the March 20 stylistic set correction.
- `/munetios-search/v/2026-12-12/manage-data` manages only this archive version's local data. JSON exports are available on Manage Data.
- `/munetios-search/v/2026-12-12/doodles` serves the historical gallery. Flat pages support both clean and .html paths.
- `/munetios-ai/v/2026-12-12/` serves the archived AI interface without model requests.
- `/munetios-accounts/v/2026-12-12/` uses only the dedicated Munetios/Accounts repository, even after the suite migration. No live login or account operations are available.
- `/munetios-omniwrite/v/2026-12-12/` loads the Cloudflare app source.
- `/munetios-calendar?v=2026-11-19` redirects to a dated Pages build.

Dates use the last first-parent commit by the end of the requested New York day. Exact hashes select the corresponding tree. Other repositories use the selected day. The November 20, 2026 cutover applies to apps with a Cloudflare directory in registry.mjs. Search and API have separate repositories. An absent file returns 404. The suite catalog lists repository commits, including commits that may predate an app or touch unrelated files.

The archive reconstructs public frontend files from immutable GitHub paths on demand. It requires network access. It does not recover private files, database records, or actual historical deployment times. Use sample data only. Browser storage prefixes separate versions for ordinary use. They are not a security boundary between scripts on the same origin. Production account and sync endpoints are unavailable. The default third-party shortcut PNGs in icons.json are fixed copies from Google's favicon service. No visitor request is sent to that service. Munetios and Maps icons come from their dated repositories. External shortcuts are inert in archive mode. Google Fonts and approved external CDN packages still depend on third-party availability.

## Refresh and check

Run `node build.mjs` to refresh history.json using Git. The bare clone cache defaults to the operating system temporary directory under munetios-history. Set ARCHIVE_GIT_DIR to override it. Review the generated catalog before releasing a new build.

Run `node --test archive.test.mjs` and `npx wrangler deploy --dry-run --config ../archive.wrangler.toml`. For browser checks run `node preview.mjs` with Chrome and Playwright installed. PLAYWRIGHT_PATH can point to an existing Playwright package. ARCHIVE_MODULE accepts a file URL for testing a Wrangler bundle.
