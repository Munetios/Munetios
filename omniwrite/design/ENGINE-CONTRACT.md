# OmniWrite Design: engine contract

Three parts, plain browser scripts (no build step, no dependencies, no network requests):

| File | Global | Owner |
| --- | --- | --- |
| `design-2d.js` | `window.OmniDesign2D` | 2D engine |
| `design-3d.js` | `window.OmniDesign3D` | 3D engine |
| `design.js`, `design.css`, HTML in `../index.html` | `window.OmniDesign` | Shell: toolbar, panels, pages, storage, undo, dialogs, i18n |

Each engine is an IIFE. The pure parts (geometry, model, exporters) must also load in Node:
end the file with `if (typeof module === 'object' && module.exports) module.exports = API;` and touch
`document`/`window` only inside functions that need them.

## Data

All data is plain JSON (it is encrypted, synced, and used for undo).

    page   = { id, name, kind: '2d' | '3d', objects: [object...], ...engine page fields }
    2D page fields: width, height (px), background (hex | 'transparent' | gradient object), 
    3D page fields: plate: { w, d, h } in millimeters, background (hex | 'auto'), camera (optional, not undoable)
    object = { id, type, name?, locked?, hidden?, ...engine fields }

Array order is z-order (last is on top). Groups are objects with `type: 'group', children: [...]`.
Large data (image data URLs, imported meshes) never goes into objects. Call `ctx.addAsset(string) -> assetId`,
store the id on the object, read with `ctx.asset(id)`. Functions that work without a stage take `assets` (id -> string).
Engines must tolerate missing or malformed fields: `normalizePage(page)` returns a safe page and drops unusable objects,
escaping/validating every value that ends up in SVG markup (data may come from imported files: treat it as untrusted).

## Engine API (both engines export the same names)

    API = {
      STRINGS,            // { design_xxx: 'English text' }: every UI string the engine needs. American English, sentence case.
                          // Prefix: design_. The 2D and 3D engines share these keys (same text): design_width 'Width',
                          // design_height 'Height', design_depth 'Depth', design_rotation 'Rotation', design_color 'Color',
                          // design_opacity 'Opacity', design_position 'Position', design_size 'Size', design_shape 'Shape',
                          // design_text 'Text', design_background 'Background', design_page 'Page', design_group 'Group',
                          // design_heart 'Heart', design_star 'Star', design_gear 'Gear', design_image 'Image'.
                          // Translated into 40+ languages, so keep strings few and short; reuse one key for one word.
      INSERTS,            // [{ id, icon, labelKey, group }]: icon = Material Symbols Rounded name; group = a labelKey for the menu heading.
                          // Needs no user input: insert(id) works straight away with good defaults.
      TEMPLATES,          // [{ id, icon, titleKey, build(t) -> page fields (no id) }]: build must be deterministic and look finished.
      EXPORTS,            // [{ id, label, ext, mime, raster: bool }]   label is the format name, e.g. 'SVG'
      createPage(opts) -> page,
      normalizePage(page) -> page,
      exportPage(page, { format, scale, transparent, assets, title, ids? }) -> Promise<Blob>,   // ids: only these objects
      thumbnail(page, assets, maxWidth, maxHeight) -> Promise<HTMLCanvasElement>,               // must not disturb a live stage
      layerName(object, t) -> string,
      createStage(host, ctx) -> stage
    }

    ctx = {
      t(key, vars) -> string, locale() -> 'en-US',
      asset(id) -> string | undefined, addAsset(string) -> id,
      readOnly() -> boolean,           // when true: view, pan, zoom, and select only
      commit(),                        // call once after each finished change (end of drag, insert, property set). The shell records undo and saves.
      selectionChanged(), viewChanged(), toolChanged(tool),
      contextMenu(clientX, clientY),   // right click / long press, after updating the selection
      drawn?(),                        // after each redraw, so other people's selections and comment buttons stay on their objects
      toast(text, type)                // 'info' | 'success' | 'error'
    }

    stage = {
      setPage(page), render(), resize(), setActive(bool), destroy(),
      getSelection() -> ids, select(ids), selectAll(),
      isBusy() -> boolean,                      // a drag, press, or pinch is in progress: changes from other people wait
      boxOf(ids) -> { x, y, w, h } | null,      // where objects are on the canvas, in CSS pixels
      insert(insertId, props?) -> objectId,     // centered in the visible area, selected, commits
      addObjects(objects) -> ids,               // paste/import: new ids for everything, offset, selected, commits
      copySelection() -> objects (deep clones), deleteSelection(), duplicateSelection(),
      nudge(dx, dy, big),                       // arrow keys. 2D: px. 3D: mm on the plate (dy up on screen = +y)
      group(), ungroup(), canGroup(), canUngroup(),
      align(how), distribute(axis),             // 2D: 'left','center','right','top','middle','bottom'. 3D: x: left/center/right, y: front('bottom')/'middle'/back('top')
      order(how),                               // 'front','forward','backward','back' (3D may be a no-op)
      getProperties() -> [descriptor], setProperty(key, value, { live }),
                                                // live: true while dragging a slider (no commit); the final call has live: false and commits
      runAction(id),                            // engine-specific commands from ACTIONS
      actions() -> [{ id, icon, labelKey, disabled?, active? }],   // what applies to the current selection, for the context toolbar
      setTool(tool), getTool(), TOOLS,          // TOOLS: [{ id, icon, labelKey }]; always includes 'select' and 'pan'
      getZoom() -> 1 = 100%, setZoom(z), zoomFit(),
      isEditing() -> boolean, stopEditing(),    // inline text editing
      toggleBold()                              // 2D only: bold on or off for the selected words (Ctrl+B)
      layers() -> [{ id, name, icon, locked, hidden, depth }] top-most first
      setLayer(id, { name?, locked?, hidden? }), moveLayer(id, targetId, 'before' | 'after')
    }

    descriptor = { key, labelKey, section: labelKey, type, value, ...}
      value undefined = mixed. type:
        number   { min, max, step, unit }      stepper field
        range    { min, max, step, unit }      slider
        color    { allowNone }                 '#RRGGBB' | 'none'
        select   { options: [{ value, labelKey | label, font? }] }
        segmented{ options: [{ value, icon, labelKey }] }
        toggle   { }                           boolean
        text     { multiline }                 string
    With nothing selected getProperties() returns the page's own properties.

The shell owns keyboard shortcuts and calls stage methods; engines handle pointer, wheel, touch, and the keys of
their own inline text editor (stopPropagation there). Engines draw everything inside `host` (position: relative, sized by the
shell, `overflow: hidden`) and add no global CSS; inject one `<style>` scoped under `.omni-design-2d` / `.omni-design-3d` inside the host.

`setPage` receives the live page object: mutate it in place. After undo the shell calls setPage with a new object and
`select()` with ids that still exist.

## Rules
- Any text or control an engine draws: 18px minimum, weight 400 (never bold), 'Munetios UI v4 Font', sans-serif,
  colors from the v4 tokens (`--mu-accent`, `--mu-text`, `--mu-glass`, `--mu-border`), blur never above 2px, glass alpha 0.01-0.50. No browser-native controls.
- Selection handles look 14px or more and have a 44px touch target with a coarse pointer.
- Works in light and dark mode (`body.omni-light-mode`), with mouse, touch (pinch zoom, two-finger pan), and pen. Respects devicePixelRatio changes.
- No artificial limits on how many objects, pages, or templates there can be.
- Listeners on window/document are removed by destroy() and idle when setActive(false). No continuous animation loop: render on demand.

## Live collaboration and Drive

`design.js` exposes `OmniDesign.collab` (used by `../collab.js`) and `driveTitle`/`exportDriveDesign` (used by `../drive-bridge.js`).

- Shared and saved content is `{ title, pages, assets }` as of the last `commit()`. The camera and the open page are personal and never shared.
- `design-merge.js` combines concurrent edits by page, object, and property. A page keeps its object identity when a change arrives; only its contents are replaced.
- Undo takes back only this person's steps. Changes from other people sit between the steps in the history as `{ from, to }`.
- Large assets are uploaded once and shared as `omni-shared:<asset>` references, kept in `design.collab.assets`. Until an asset is downloaded, `ctx.asset(id)` is `undefined`.
