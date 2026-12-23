# Compatibility report

December 23, 2026. "Tested" means an automated test ran and passed. Everything was run on Windows with a local copy; nothing here was tested on a published site.

## Browsers

| Browser | Status |
| --- | --- |
| Chrome (desktop) | Tested: 24 engine tests, 20 tests in the real OmniWrite page |
| WebKit (the engine Safari uses, Windows test build) | Tested: the same suites, except IME and storing picture files, which this build does not support |
| Phone-sized Chrome and WebKit with touch | Tested: typing, saving, and fit in emulation |
| Safari on a Mac, iPhone, or iPad | **Not tested** |
| Android phones and their keyboards | **Not tested** on a device |
| Firefox | **Not tested**; no Firefox was available |

## Existing documents

- The stored format is unchanged, so there is no migration to run or reverse.
- Older markup is kept: loose text, `<font>`, `<details>`, custom classes and data attributes, and frames from other sites.
- Code that could run is removed when a document opens: scripts, `on…` attributes, and `javascript:` links.
- Encryption, locking, cloud sync, and the IndexedDB stores were not changed.

## Implemented

| Area | Notes |
| --- | --- |
| Text and paragraph formatting | At a selection, at the cursor, and across paragraphs. Any size, including below 14 pt |
| Undo and redo | Grouped typing, selection restored, bounded by memory rather than a step count |
| Tables | Insert, type, Tab between cells (adds a row at the end), multi-cell selection, move by dragging or with the arrow keys, column color, border color |
| Columns | Any number side by side, each with its own color |
| Pictures | Resize, crop, align, delete, undo |
| Video | Files, Munetios Photos, YouTube, and SuperVidPlayer, which loads without a click |
| Clipboard | Rich and plain paste, sanitized |
| Export | DOCX, Markdown, text, HTML, MWRITE, and PDF through printing |
| Import | DOCX, Markdown, text, PDF, and MWRITE |
| Find and replace | Keeps formatting; Replace All is one undo step |

## In the engine, without an OmniWrite control

Pages (sizes, margins, numbers, breaks), table rows and columns, cell merging and splitting, text wrapping around pictures, alternative text, captions, and copying formatting. They are commands or settings covered by the engine tests; OmniWrite shows no button for them.

## Limits

| Not implemented | What happens now |
| --- | --- |
| RTF import and export | The file is refused; there is no RTF download |
| Columns together with separate pages | Columns apply to continuous documents only |
| Selecting across sections made with Add Page | Each section is selected separately, as before |
| Web Workers | Export runs on the main thread |
| Separate crash journal | Autosave, plus a save when the tab is hidden |
| Track changes, suggestions, math, drawing inside the engine | A plugin interface exists; no plugins ship |
| Players in DOCX and Markdown | SuperVidPlayer and YouTube become links; files saved in the document do not |

DOCX files were checked by importing them back into OmniWrite. They were **not opened in Microsoft Word**.

## Speed

Median times in milliseconds with 5,000 paragraphs, engine alone, on the development computer:

| Action | Chrome | WebKit |
| --- | --- | --- |
| Open | 25.6 | 16 |
| Type a letter | 1.4 | 1.9 |
| Press Enter | 2.2 | 5.2 |
| Bold everything | 289 | 171 |
| Undo | 2.1 | 4.5 |
| Lay out 386 pages | 27.5 | 22 |

In the full OmniWrite page (Chrome, 3,000 paragraphs), opening took 186 ms and inserting text, including preparing the save, took 4.8 ms.
