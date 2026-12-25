/*
 * Munetios Drive file types, shared by the browser (window.MunetiosDriveTypes) and the server (require).
 * Decides each file's category, icon, preview kind, and which types are safe to show inline.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.MunetiosDriveTypes = api;
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  const EXT = {
    // documents
    mwrite: ["application/vnd.munetios.mwrite+json", "document"], doc: ["application/msword", "document"],
    docx: ["application/vnd.openxmlformats-officedocument.wordprocessingml.document", "document"],
    odt: ["application/vnd.oasis.opendocument.text", "document"], rtf: ["application/rtf", "document"],
    pdf: ["application/pdf", "pdf"],
    txt: ["text/plain", "text"], md: ["text/markdown", "text"], markdown: ["text/markdown", "text"], log: ["text/plain", "text"],
    // spreadsheets and presentations
    mdesign: ["application/vnd.munetios.mdesign+json", "document"], obj: ["model/obj", "other"], stl: ["model/stl", "other"],
    msheet: ["application/vnd.munetios.msheet+json", "spreadsheet"], xls: ["application/vnd.ms-excel", "spreadsheet"],
    xlsx: ["application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "spreadsheet"],
    ods: ["application/vnd.oasis.opendocument.spreadsheet", "spreadsheet"], csv: ["text/csv", "spreadsheet"], tsv: ["text/tab-separated-values", "spreadsheet"],
    ppt: ["application/vnd.ms-powerpoint", "presentation"], pptx: ["application/vnd.openxmlformats-officedocument.presentationml.presentation", "presentation"],
    odp: ["application/vnd.oasis.opendocument.presentation", "presentation"], key: ["application/vnd.apple.keynote", "presentation"],
    // images
    png: ["image/png", "image"], jpg: ["image/jpeg", "image"], jpeg: ["image/jpeg", "image"], gif: ["image/gif", "image"], webp: ["image/webp", "image"],
    avif: ["image/avif", "image"], svg: ["image/svg+xml", "image"], bmp: ["image/bmp", "image"], ico: ["image/x-icon", "image"], heic: ["image/heic", "image"], tif: ["image/tiff", "image"], tiff: ["image/tiff", "image"],
    // video and audio
    mp4: ["video/mp4", "video"], m4v: ["video/mp4", "video"], webm: ["video/webm", "video"], mov: ["video/quicktime", "video"], ogv: ["video/ogg", "video"], mkv: ["video/x-matroska", "video"], avi: ["video/x-msvideo", "video"],
    mp3: ["audio/mpeg", "audio"], wav: ["audio/wav", "audio"], ogg: ["audio/ogg", "audio"], oga: ["audio/ogg", "audio"], opus: ["audio/ogg", "audio"], m4a: ["audio/mp4", "audio"], aac: ["audio/aac", "audio"], flac: ["audio/flac", "audio"],
    // archives
    zip: ["application/zip", "archive"], rar: ["application/vnd.rar", "archive"], "7z": ["application/x-7z-compressed", "archive"], tar: ["application/x-tar", "archive"], gz: ["application/gzip", "archive"], tgz: ["application/gzip", "archive"], bz2: ["application/x-bzip2", "archive"], xz: ["application/x-xz", "archive"],
    // fonts
    ttf: ["font/ttf", "other"], otf: ["font/otf", "other"], woff: ["font/woff", "other"], woff2: ["font/woff2", "other"],
    // code
    json: ["application/json", "code"], xml: ["application/xml", "code"], html: ["text/html", "code"], htm: ["text/html", "code"], css: ["text/css", "code"],
    js: ["text/javascript", "code"], mjs: ["text/javascript", "code"], cjs: ["text/javascript", "code"], ts: ["text/plain", "code"], tsx: ["text/plain", "code"], jsx: ["text/plain", "code"],
    py: ["text/x-python", "code"], rb: ["text/plain", "code"], java: ["text/plain", "code"], c: ["text/plain", "code"], h: ["text/plain", "code"], cpp: ["text/plain", "code"], cs: ["text/plain", "code"],
    go: ["text/plain", "code"], rs: ["text/plain", "code"], php: ["text/plain", "code"], sh: ["text/plain", "code"], ps1: ["text/plain", "code"], sql: ["text/plain", "code"], yml: ["text/yaml", "code"], yaml: ["text/yaml", "code"],
    toml: ["text/plain", "code"], ini: ["text/plain", "code"], swift: ["text/plain", "code"], kt: ["text/plain", "code"], vue: ["text/plain", "code"], svelte: ["text/plain", "code"],
  };

  const CATEGORIES = ["folder", "document", "spreadsheet", "presentation", "pdf", "image", "video", "audio", "archive", "code", "text", "other"];
  // Storage page groups: documents, images, videos, audio, archives, other.
  const STORAGE_GROUP = { document: "documents", spreadsheet: "documents", presentation: "documents", pdf: "documents", text: "documents", code: "documents", image: "images", video: "videos", audio: "audio", archive: "archives", other: "other" };
  const ICONS = {
    folder: "folder", document: "description", spreadsheet: "table_chart", presentation: "slideshow", pdf: "picture_as_pdf", image: "image",
    video: "movie", audio: "music_note", archive: "folder_zip", code: "code", text: "article", other: "draft", shortcut: "shortcut", locked: "lock",
  };

  // Designs and 3D models have their own icon inside their category.
  const iconOf = (name, category) => ({ mdesign: "design_services", obj: "deployed_code", stl: "deployed_code" })[extOf(name)] || ICONS[category] || "draft";

  function extOf(name) {
    const match = /\.([A-Za-z0-9]{1,16})$/.exec(String(name || ""));
    return match ? match[1].toLowerCase() : "";
  }

  function categoryOf(name, mime) {
    const ext = extOf(name);
    if (EXT[ext]) return EXT[ext][1];
    const type = String(mime || "").toLowerCase();
    if (type.startsWith("image/")) return "image";
    if (type.startsWith("video/")) return "video";
    if (type.startsWith("audio/")) return "audio";
    if (type === "application/pdf") return "pdf";
    if (type.startsWith("text/")) return "text";
    return "other";
  }

  function mimeOf(name, given) {
    const ext = extOf(name);
    if (EXT[ext]) return EXT[ext][0];
    const type = String(given || "").toLowerCase().trim();
    return /^[a-z0-9][a-z0-9!#$&^_.+-]{0,63}\/[a-z0-9][a-z0-9!#$&^_.+-]{0,90}$/.test(type) ? type : "application/octet-stream";
  }

  // Types that may be sent with their real Content-Type for inline viewing. Anything that can run script
  // (HTML, SVG, XML, JavaScript) is always sent as text/plain or as a download, never rendered by the browser.
  const INLINE_SAFE = new Set(["image/png", "image/jpeg", "image/gif", "image/webp", "image/avif", "image/bmp", "image/x-icon",
    "video/mp4", "video/webm", "video/ogg", "video/quicktime", "audio/mpeg", "audio/wav", "audio/ogg", "audio/mp4", "audio/aac", "audio/flac", "application/pdf"]);

  function previewKind(name, mime) {
    const ext = extOf(name);
    const category = categoryOf(name, mime);
    if (ext === "svg") return "svg";
    if (["png", "jpg", "jpeg", "gif", "webp", "avif", "bmp", "ico"].includes(ext) || (category === "image" && INLINE_SAFE.has(mime))) return "image";
    if (category === "video") return "video";
    if (category === "audio") return "audio";
    if (ext === "pdf") return "pdf";
    if (ext === "md" || ext === "markdown") return "markdown";
    if (ext === "csv" || ext === "tsv") return "table";
    if (ext === "html" || ext === "htm") return "html";
    if (["ttf", "otf", "woff", "woff2"].includes(ext) || /^font\/(ttf|otf|woff2?)$/.test(mime)) return "font";
    if (ext === "docx" || ext === "odt") return "document";
    if (ext === "xlsx" || ext === "ods") return "spreadsheet";
    if (ext === "pptx" || ext === "odp") return "presentation";
    if (ext === "mwrite") return "mwrite";
    if (ext === "msheet") return "msheet";
    if (ext === "mdesign") return "mdesign";
    if (ext === "obj" || ext === "stl") return "model";
    if (ext === "zip") return "zip";
    if (category === "code") return "code";
    if (category === "text") return "text";
    return "none";
  }

  // Names: 1-255 characters, no slashes, no control characters, not "." or "..".
  function cleanName(value) {
    if (typeof value !== "string") return null;
    const name = value.normalize("NFC").replace(/[\x00-\x1f\x7f]/g, "").trim();
    if (!name || name === "." || name === ".." || /[\\/]/.test(name) || [...name].length > 255) return null;
    return name;
  }

  return { EXT, CATEGORIES, STORAGE_GROUP, ICONS, iconOf, INLINE_SAFE, extOf, categoryOf, mimeOf, previewKind, cleanName };
});
