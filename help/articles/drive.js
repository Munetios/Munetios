// Munetios Help Center: Munetios Drive.
window.MunetiosHelp.add("drive", [
  { s: "drive-get-started", t: "Get started with Munetios Drive", p: true, k: "drive storage files folders 50 gb guest",
    d: "Store files in 50 GB of private cloud storage, or try Drive as a guest.",
    b: `## With a Munetios account
Every account gets 50 GB of private storage. Your files, folders, and settings belong to the signed-in account, and switching accounts switches Drive too.
## As a guest
Without signing in, you can keep up to 2 GB of files in your browser on this device. Guest files stay on the device and can't be shared. Signing in switches to your account's storage; guest files stay in the guest workspace.
## Find your way around
Home, My Drive, Computers, Shared with me, Shared by me, Recent, Favorites, Locked files, Offline, Trash, and Storage are in the sidebar.`,
    r: ["drive-upload", "drive-share-people", "drive-storage"] },
  { s: "drive-upload", t: "Upload files and folders", p: true, k: "upload drag drop resume large files",
    d: "Add files by dragging them in or with New, and resume interrupted uploads.",
    b: `## Upload
1. Choose New, then upload files or a folder, or drop files and folders onto Drive.
2. Watch progress in the upload tray.
## Large files and interruptions
Uploads are sent in chunks. If an upload is interrupted, Drive asks which chunks arrived and continues from there. Uploads that stay idle for 7 days are cancelled and their reserved storage is released.`,
    r: ["drive-storage", "drive-folders", "troubleshooting-uploads"] },
  { s: "drive-folders", t: "Create and organize folders", k: "folder move copy rename shortcut color",
    d: "Make folders, move and copy items, and add shortcuts.",
    b: `## Organize
- Choose New > Folder to create a folder. Folders can have a color.
- Rename, Move to, Copy to, Make a copy, or Add shortcut from an item's menu.
- Drag items into folders.
- Add files and folders to Favorites to find them fast.`,
    r: ["drive-search", "drive-trash"] },
  { s: "drive-share-people", t: "Share files with people", p: true, k: "share viewer commenter editor permissions access",
    d: "Give Munetios accounts Viewer, Commenter, or Editor access.",
    b: `## Share
1. Select a file or folder and choose Share.
2. Enter the person's Munetios account email.
3. Choose Viewer, Commenter, or Editor, then share.
Folder permissions apply to everything inside. Owning a folder lets you edit what others add to it.
## Change or remove access
Open Manage access to change a role or remove someone. People can also remove themselves from items shared with them.
> Locked files can't be shared.`,
    r: ["drive-share-link", "drive-transfer-ownership", "drive-locked"] },
  { s: "drive-share-link", t: "Share with a link", k: "public link password expiry download off",
    d: "Create a link with an optional password, expiry date, and download restriction.",
    b: `## Create a link
1. Choose Share, then create a link.
2. Optionally set a password, an expiry date, or turn off downloads.
3. Copy the link and send it.
## Good to know
- Links use long random tokens, and you can turn a link off at any time.
- Password attempts are rate limited.
- With downloads off, the file can't be downloaded, but anyone who can view a preview could still capture what they see.`,
    r: ["drive-share-people", "privacy-sharing"] },
  { s: "drive-transfer-ownership", t: "Transfer ownership of a file", k: "owner transfer ownership",
    d: "Make someone else the owner.",
    b: `## Transfer
Only the owner can transfer ownership, and only to someone who already has direct Editor access. The file's storage moves to the new owner's quota.`,
    r: ["drive-share-people"] },
  { s: "drive-locked", t: "Use Locked files (end-to-end encrypted)", p: true, k: "locked files vault passphrase end-to-end encryption e2ee",
    d: "Encrypt files in your browser so the server can't read them.",
    b: `## How Locked files work
Locked files are encrypted in your browser before upload, with a key protected by your vault passphrase. The server stores only ciphertext and can't read them. Names, sizes, and dates stay visible so files can be listed.
## Upload a locked file
Choose New, then the locked upload option under More options, and set or enter your vault passphrase.
> Locked files can't be shared. Don't forget your vault passphrase.`,
    r: ["drive-encryption", "privacy-encryption"] },
  { s: "drive-encryption", t: "How Drive protects your files", k: "encryption at rest aes server managed security",
    d: "Encryption at rest, Locked files, and what the server can read.",
    b: `## Regular files
Regular files are encrypted at rest with a separate AES-256-GCM key for each file. Munetios servers decrypt them only to answer authorized download or preview requests. Account permissions and link settings decide who can read them.
## Locked files
Locked files are end-to-end encrypted. The server can't read them.
## Search
Drive matches your search in the browser, against names and supported file contents.`,
    r: ["drive-locked", "privacy-encryption"] },
  { s: "drive-search", t: "Search Drive", k: "search find files content",
    d: "Find files by name and by text inside supported files.",
    b: `## Search
Type in Search in Drive at the top. Drive matches text in names and in supported text, Munetios Office, and Office file contents. Use Advanced search for more options.`,
    r: ["drive-folders"] },
  { s: "drive-versions", t: "Restore an earlier version", k: "versions history restore previous",
    d: "See a file's versions and bring back an older one.",
    b: `## Versions
Open a file's menu and choose its versions. You can restore an earlier version, or delete versions you don't need.
> Every version you keep counts toward your storage.`,
    r: ["drive-storage", "drive-trash"] },
  { s: "drive-trash", t: "Delete and restore files", k: "trash delete restore recover 30 days",
    d: "Items in Trash are deleted forever after 30 days.",
    b: `## Trash
Deleted items move to Trash. Restore them from Trash, or delete them forever. Items in Trash are deleted forever after 30 days, and they use storage until then.
## Empty Trash
Choose Empty Trash to delete everything in it now.`,
    r: ["drive-storage", "drive-versions"] },
  { s: "drive-storage", t: "Check and free up Drive storage", p: true, k: "storage quota 50 gb full space",
    d: "See what uses your 50 GB and make room.",
    b: `## What counts
Every file, every version you keep, items in Trash, and copies count toward your 50 GB.
## Free up space
1. Open Storage in the sidebar.
2. Find large files and delete what you don't need.
3. Empty Trash and remove old versions.`,
    r: ["drive-trash", "drive-versions", "troubleshooting-storage"] },
  { s: "drive-offline", t: "Make files available offline", k: "offline available offline device",
    d: "Keep files on this device to open them without a connection.",
    b: `## Offline files
Right-click a file and choose Available offline. It appears in Offline in the sidebar and opens without a connection.`,
    r: ["troubleshooting-offline"] },
  { s: "drive-preview", t: "Preview and open files", k: "preview open with omniwrite video captions pdf",
    d: "Preview files in Drive or open them in Munetios apps.",
    b: `## Preview
Select a file and choose Preview. Videos play in Drive's player with captions from a matching .vtt or .srt file that has the same base name.
## Open with
Documents (.mwrite, .docx, .txt, .md, .pdf) can open in OmniWrite, and spreadsheets (.msheet, .xlsx, .csv, .tsv) in Sheets. Choose Open with to pick the app.`,
    r: ["omniwrite-drive", "drive-share-people"] },
  { s: "drive-comments-activity", t: "Comments and activity", k: "comments activity history",
    d: "Discuss a file and see what changed.",
    b: `## Comments
People with Commenter or Editor access can comment on a file from its details.
## Activity
A file's activity shows recent changes such as uploads, renames, and sharing.`,
    r: ["drive-share-people"] },
  { s: "drive-download", t: "Download files and folders", k: "download zip",
    d: "Download one file or several as a ZIP.",
    b: `## Download
Choose Download from an item's menu. Select several items, or a folder, to download them as a ZIP.`,
    r: ["drive-share-link"] },
]);
