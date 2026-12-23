# OmniWrite Editor Engine

The engine behind Munetios Office documents. Plain JavaScript, HTML, and CSS: no framework, no editor library, no build step, and no network requests of its own.

- [How it works](#how-it-works)
- [Files](#files)
- [Use it on a page](#use-it-on-a-page)
- [API](#api)
- [Events](#events)
- [Plugins](#plugins)
- [Page setup](#page-setup)
- [How OmniWrite uses it](#how-omniwrite-uses-it)
- [Tests](#tests)
- [Turn it off](#turn-it-off)

What has and has not been tested is in [COMPATIBILITY.md](COMPATIBILITY.md).

## How it works

The model is the authority, and the page is a view of it.

1. A document is a tree: `doc` > `section` (one per OmniWrite page section) > blocks. Every node has a stable ID. Text is stored as runs with marks.
2. Every change is a **transaction** made of two reversible steps, `set` and `splice`. Undo replays the inverse steps and restores the selection.
3. Commands, Enter, Backspace, paste, and tables change the model first, and the view redraws only the nodes that changed.
4. Plain typing and input methods (IME) inside a line are left to the browser and read back into the model. The engine never redraws a line during composition.
5. A `MutationObserver` reads any other page change into a transaction, so OmniWrite code that edits the page directly still works and can be undone.
6. Saving writes the same HTML format OmniWrite always stored. There is no new document format and no migration.

`document.execCommand` is not used for editing. `bridge.js` replaces it so that older OmniWrite code asking for `bold` or `insertHTML` reaches the engine.

## Files

Load them in this order.

| File | Does |
| --- | --- |
| `schema.js` | Node types, attributes, validation, HTML output |
| `model.js` | Document model, transactions, history |
| `editing.js` | Splitting, joining, deleting, lists, block types |
| `formatting-marks.js` | Bold, fonts, sizes, colors, links |
| `tables.js` | Table grid, rows, columns, merging, cell paste |
| `pagination.js` | Pure function that chooses page breaks |
| `parser.js` | HTML to model, and sanitizing |
| `view.js` | Drawing the model, reading the page, positions |
| `commands.js` | Named commands |
| `input.js` | Keyboard, IME, clipboard, drag and drop, find |
| `layout.js` | Sheets, page gaps, repeated table headers |
| `engine.js` | `Editor`, events, plugins |
| `formats.js` | Text, Markdown, and DOCX export |
| `docx-import.js` | DOCX import |
| `bridge.js` | OmniWrite only: connects toolbar, menus, saving, collaboration |
| `block-tools.js` | OmniWrite only: the handle that moves a table and the column color and border color buttons |
| `engine.css` | Pages, selected cells, engine dialogs |

## Use it on a page

```html
<link rel="stylesheet" href="engine/engine.css">
<div id="paper" contenteditable="true"><p>Hello</p></div>
<!-- schema.js through engine.js, in the order above -->
<script>
  const editor = new OmniEngine.Editor({ hosts: [document.getElementById('paper')] });
  editor.on('change', () => save(editor.html()));
  editor.exec('bold');
</script>
```

Several `hosts` make one document with several sections. For a formatting button, call `event.preventDefault()` on `mousedown` so the selection stays in the document.

## API

| Call | Result |
| --- | --- |
| `editor.exec(name, ...values)` | Runs a command |
| `editor.can(name)` | Whether the command can run now |
| `editor.state()` | Formatting at the selection (`null` means mixed) |
| `editor.html()`, `editor.text()`, `editor.toJSON()` | The document |
| `editor.validate()` | A list of problems; empty when the model is valid |
| `editor.transact(change => {...}, options)` | A custom change, undone as one step |
| `editor.select({ anchor, head })` | Moves the selection; positions are `{ id, offset }` |
| `editor.undo()`, `editor.redo()` | History |
| `editor.remote(() => {...})` | A change from someone else, left out of the undo history |
| `editor.search` | `find`, `step`, `replace`, `replaceAll`, `clear` |
| `editor.layout.configure(settings, { header, footer })` | Page setup |
| `editor.destroy()` | Detaches; the page keeps its content |

Commands, by group:

- **Text:** `bold`, `italic`, `underline`, `strike`, `superscript`, `subscript`, `fontFamily`, `fontSize` (a number is points), `color`, `highlight`, `letterSpacing`, `clearFormatting`, `changeCase`, `copyFormat`, `pasteFormat`, `link`, `unlink`
- **Paragraphs:** `block`, `alignLeft`, `alignCenter`, `alignRight`, `justify`, `lineHeight`, `spaceBefore`, `spaceAfter`, `firstLineIndent`, `indent`, `outdent`, `direction`, `keepWithNext`, `keepLinesTogether`, `bulletList`, `numberedList`, `checklist`, `quote`, `codeBlock`
- **Insert and delete:** `insertText`, `insertHTML`, `insertParagraph`, `insertLineBreak`, `insertBlock`, `insertInline`, `divider`, `pageBreak`, `deleteBackward`, `deleteForward`, `deleteSelection`, `selectAll`
- **Tables:** `insertTable`, `rowAbove`, `rowBelow`, `columnBefore`, `columnAfter`, `deleteRows`, `deleteColumns`, `deleteTable`, `mergeCells`, `splitCell`, `cellStyle`, `columnWidth`, `rowHeight`
- **Pictures and players:** `resizeObject`, `layoutObject`, `altText`, `captionObject`, `deleteObject`

## Events

`editor.on(name, listener)` returns a function that removes the listener.

| Event | When |
| --- | --- |
| `change` | The document changed: `{ origin, kind, changed, structure }`. `origin` is `user`, `page`, `history`, or `remote` |
| `selectionchange` | The selection moved |
| `formatchange` | Toolbar state may differ |
| `historychange` | Undo or redo became available or unavailable |
| `layoutchange` | The page count changed: `{ pages, mode }` |
| `objectsrendered` | Pictures or players were drawn and may need their stored files |
| `error` | An edit was refused; the document is unchanged |

`savestatus` is reserved for the host. The engine does not store anything, and OmniWrite does not send this event yet.

## Plugins

```js
const remove = editor.use({
  name: 'signature',
  commands: { signature: { run: editor => editor.exec('insertHTML', '<p>Regards</p>') } },
  keys: { 'mod+shift+s': 'signature' },
  init(api) {},
  destroy() {}
});
```

`transform(transaction)` may add steps to every edit. Plugins are how collaboration, suggestions, math, or AI tools can be added; the engine ships none of them.

## Page setup

```js
{ mode: 'pageless' | 'paginated', size: 'letter' | 'legal' | 'tabloid' | 'executive' | 'a3' | 'a4' | 'a5' | 'b5' | { width, height },
  orientation: 'portrait' | 'landscape', margins: { top, right, bottom, left }, pageNumbers: true, columns: 1 }
```

Lengths are CSS pixels (96 to an inch). `columns` applies to pageless documents. OmniWrite has no page setup control, so its documents stay pageless. Page gaps are drawn next to the content and never enter the stored document.

## How OmniWrite uses it

`bridge.js` provides `window.OmniEngineHost`. Each OmniWrite handler asks it first and runs the earlier code when it answers `false` or `null`:

```js
if (window.OmniEngineHost?.run('lineHeight', 1.5)) return;
// earlier code
```

Before managing a document, the bridge compares the page's text with the text the engine read. If they differ, the document stays with the earlier editor and a console warning explains why. If the model fails validation while saving, the page itself is saved instead.

When you add something to OmniWrite:

- Insert elements with `placeNodeAtSelectionOrEnd` or `insertMediaNode`. Both already use the engine.
- Save with `saveEditorSurfaceContent(editor)`. Do not write `editorArea.innerHTML` to `doc.content`; that drops every page after the first.
- Read text with `OmniEngineHost.text(editor)`.
- Mark temporary elements inside the page with `data-omni-decoration`.
- Add new files here to `omniwrite/sw.js` and raise its cache version.

## Tests

```
npm run test:engine
npm run test:engine:browser
```

The browser suites need Playwright. Set `ENGINE_PLAYWRIGHT_MODULE` to its path if it is not installed in the project, and `ENGINE_BROWSER` to `chrome` (default), `chromium`, `webkit`, or `firefox`.

## Turn it off

Remove the `engine/bridge.js` script tag from `omniwrite/index.html`. OmniWrite then uses its earlier editor. Stored documents need no conversion in either direction.
