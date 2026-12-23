// Munetios Help Center: Munetios Office (documents and Sheets).
window.MunetiosHelp.add("omniwrite", [
  { s: "omniwrite-get-started", t: "Get started with Munetios Office", p: true, k: "documents spreadsheets home workspace templates",
    d: "Documents and spreadsheets in one encrypted workspace.",
    b: `## The home screen
The home screen greets you by name and shows counts of documents, pinned files, spreadsheets, and folders, plus Recent Documents and Spreadsheets.
## The sidebar
- Templates: ready-made layouts for documents and spreadsheets.
- Images: your local image library.
- Tasks and Quick Notes: capture ideas and insert them later.
- Shared: files people shared with you.
- Pinned files, Folders, Files, and Trash.
Each workspace (Personal, School, Work, and any you create) has its own files.`,
    r: ["omniwrite-format", "omniwrite-sheets", "accounts-workspaces"] },
  { s: "omniwrite-format", t: "Format text in a document", p: true, k: "styles headings font size bold italic lists alignment",
    d: "Styles, fonts, lists, alignment, and colors.",
    b: `## Text styles
Normal Text, Title, Subtitle, Heading 1–6, Paragraph, Caption, Quote, Inline Code, and Emphasis.
## Fonts and formatting
Font sizes from 6 pt to 200 pt and more than 60 font families, with Munetios UI v4 Font as the default. Add a custom font if you need one. Bold, italic, underline, strikethrough, superscript, subscript, highlight, text and background color, uppercase, lowercase, and clear formatting are in the toolbar.
## Paragraphs
Bulleted, numbered, and checkbox lists, indent, alignment, line spacing, columns, and document background color.`,
    r: ["omniwrite-insert", "omniwrite-defaults"] },
  { s: "omniwrite-insert", t: "Insert tables, charts, images, and more", k: "insert table chart image video music callout code block table of contents watermark",
    d: "Everything you can add to a document.",
    b: `## Insert
Links, images, icons (Material Symbols), horizontal lines, videos (with captions you type or import as WebVTT or SRT), music, dropdowns, callouts, quotes, code blocks, inline code, tables, charts, watermarks, a table of contents, page breaks, and new pages.
## Charts
Charts update live from their data, and you can insert charts from Sheets.`,
    r: ["omniwrite-format", "omniwrite-sheets-charts"] },
  { s: "omniwrite-writing-tools", t: "Voice typing, handwriting, and spellcheck", k: "voice typing handwriting spellcheck dictionary emoji virtual keyboard find replace",
    d: "Writing tools that help you type, check, and find text.",
    b: `## Writing tools
- Voice typing: press Ctrl + D.
- A virtual keyboard and an emoji picker.
- Handwriting input.
- Find and replace with match case.
- English spellcheck and a dictionary.
- The command palette finds any action.`,
    r: ["omniwrite-read-aloud", "accessibility-keyboard"] },
  { s: "omniwrite-read-aloud", t: "Reading Mode, Preview, Split Screen, and read aloud", k: "reading mode preview split screen read aloud voice",
    d: "Read, preview, compare, and listen to documents.",
    b: `## Read and compare
Use Reading Mode or Preview to read without editing tools. Split Screen shows two files side by side.
## Read aloud
Read aloud plays the document with play, pause, and stop controls, your choice of voice, and speed.`,
    r: ["omniwrite-writing-tools", "accessibility-read-aloud"] },
  { s: "omniwrite-share", t: "Share a document or spreadsheet", p: true, k: "share collaborate editor suggester viewer anyone with the link restricted",
    d: "Invite people as Editor, Suggester, or Viewer, or share with a link.",
    b: `## Roles
- Editor: edit the file directly.
- Suggester: propose changes the owner can accept or reject.
- Viewer: read the file.
## General access
- Restricted: only people you add by email.
- Anyone with the link: anyone with the link, signed in or not, with the link's role.
## Share
Open Share, add people by their Munetios account email, pick a role, and choose general access. Only the owner can add people, change roles, change general access, or stop sharing.
> Locked files can't be shared. Sharing needs a Munetios account.`,
    r: ["omniwrite-collaborate", "omniwrite-lock", "privacy-sharing"] },
  { s: "omniwrite-collaborate", t: "Edit together in real time", k: "real time collaboration presence cursors comments suggestions",
    d: "Presence, live cursors, suggestions, and comments while content stays encrypted.",
    b: `## Live editing
You see who's in the file, their cursors, their suggestions, and their comments. Edits made at the same time are merged in the browser: documents by block and then by character, spreadsheets by cell.
## Comments and suggestions
Comments on shared files are encrypted with the link key, including where they're anchored. Replies are grouped into threads you can resolve. Each person can have one open suggestion per file.`,
    r: ["omniwrite-share"], q: [["Does removing someone delete what they saw?", "No. Access changes can't undo earlier access or copies someone already made."]] },
  { s: "omniwrite-lock", t: "Lock a document with end-to-end encryption", k: "lock end-to-end encryption e2ee private",
    d: "Sync a file's content with end-to-end encryption.",
    b: `## Lock a file
Use Lock on a document or spreadsheet to sync its content with end-to-end encryption. While a file is locked, only its owner can reach it, and it can't be shared or edited with others.
## Copies in Drive
Copies previously saved to Drive are separate files with their own encryption settings.`,
    r: ["omniwrite-share", "privacy-encryption"] },
  { s: "omniwrite-versions", t: "Version history and recovery", k: "version history restore earlier recovery can't open",
    d: "Go back to an earlier version or recover a file that won't open.",
    b: `## Version history
Open Version History to go back to an earlier version of a file.
## If a document won't open
Munetios Office offers recovery choices, such as restoring the last version that opened.`,
    r: ["omniwrite-save-status", "troubleshooting-documents"] },
  { s: "omniwrite-save-status", t: "Saving status and sync", k: "save status saving encryption sync local only",
    d: "See whether a file is saved, synced, and how it's encrypted.",
    b: `## Saving status
The top bar shows the file's save status. Open Saving Status to see its encryption.
## Sync or keep local
Sync a local document to your account, or keep it local only. You can also pin a file, see Document info, and download it.`,
    r: ["omniwrite-versions", "accounts-sync"] },
  { s: "omniwrite-drive", t: "Open Drive files in OmniWrite", k: "drive open omniwrite mwrite docx",
    d: "Edit documents stored in Munetios Drive.",
    b: `## Open from Drive
In Drive, choose Open with > Munetios OmniWrite for documents (.mwrite, .docx, .txt, .md, .pdf), or Munetios Sheets for spreadsheets (.msheet, .xlsx, .csv, .tsv). OmniWrite saves your changes back to Drive.
## Classroom assignments
When you open a document from a Munetios Classroom assignment, a Turn in button appears at the bottom right. See [Turn in work from OmniWrite](#/a/classroom-turn-in-omniwrite).`,
    r: ["drive-preview", "classroom-turn-in-omniwrite"] },
  { s: "omniwrite-sheets", t: "Get started with Munetios Sheets", p: true, k: "sheets spreadsheet formulas cells rows",
    d: "Spreadsheets with formulas, live charts, and encrypted storage.",
    b: `## Create a spreadsheet
Choose New Spreadsheet in Munetios Office, or open one from Files. Spreadsheets live in your Munetios Office workspace next to your documents.
## Work with cells
The name box shows the selected cell (for example A1), and the formula bar edits its value or formula. Add 100 more rows at a time, add sheets, and resize columns and rows.
## Toolbar
Number formats, text formatting, fill color, borders, merge cells, alignment, text wrapping, charts, functions, data tools, undo, redo, find and replace, and zoom.`,
    r: ["omniwrite-sheets-charts", "omniwrite-sheets-saving"] },
  { s: "omniwrite-sheets-charts", t: "Add a chart in Sheets", k: "chart column line pie scatter",
    d: "Turn a range into a live chart.",
    b: `## Create a chart
1. Select a range.
2. Choose Insert > Charts and pick column, line, pie, or scatter.
Charts update live as the data changes, and you can insert them into OmniWrite documents.`,
    r: ["omniwrite-sheets", "omniwrite-insert"] },
  { s: "omniwrite-sheets-saving", t: "How Sheets saves your work", k: "autosave indexeddb pending changes",
    d: "Autosave, editing keys, and what happens while a save is pending.",
    b: `## Autosave
Sheets autosaves encrypted snapshots in your browser, including drafts in a cell or the formula bar. Enter commits an edit, and Escape restores the original value.
## Reliable saving
Saves run in order, failed saves are kept and retried, and success shows only after the save is committed. While a save is pending, the browser warns you before you leave the page.`,
    r: ["omniwrite-sheets"] },
  { s: "omniwrite-import", t: "Import files and spreadsheets", k: "import docx spreadsheet open file",
    d: "Bring existing documents and spreadsheets into Munetios Office.",
    b: `## Import
Use Import Spreadsheet in Munetios Office to bring in an existing spreadsheet, or import documents from a file or from Munetios Drive.`,
    r: ["omniwrite-sheets", "omniwrite-drive"] },
  { s: "omniwrite-defaults", t: "Themes, default font, and language", k: "settings theme default font formatting language mobile",
    d: "Set your theme, default formatting, and interface language.",
    b: `## Settings
- Themes: System, Light, Dark, and Custom.
- Default font and formatting apply to new text. Existing formatting is kept.
- Interface language: any of the 17 Munetios languages.
## On phones
Munetios Office has a mobile layout with a formatting tools sheet and a writing tools sheet.`,
    r: ["omniwrite-format", "accessibility-language"] },
]);
