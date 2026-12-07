// Munetios Classroom ↔ other Munetios apps. Everything runs as the signed-in person through each app's own API,
// so each app keeps enforcing its own permissions:
//   Drive: pick, upload, create class folders, share with class members (with Drive's end-to-end encryption grants)
//   OmniWrite: create documents, edit them inside Classroom, give each student a copy
//   Calendar: hand off the Classroom calendar feed   Meet: create a meeting   Mail: open a prefilled draft   WebFilter: class website rules
import { request, ApiError, api } from "./api.js";
import { t, formatDate, formatNumber } from "./i18n.js";
import { esc, icon, el, dialog, toast, loading, empty, errorText, busy } from "./ui.js";
import { NATIVE, openDocumentDialog } from "./omniframe.js";

const Links = window.MunetiosAppLinks;
const DRIVE = "/api/drive/v1";
const CHUNK = 4 * 1024 * 1024;

/* ------------------------------------------------------------ Drive */
let driveRoot = null;
async function driveBootstrap() {
  if (!driveRoot) driveRoot = (await request("GET", DRIVE + "/bootstrap")).rootId;
  return driveRoot;
}
export const driveFileUrl = id => Links.url("drive", "#/file/" + encodeURIComponent(id));
export const driveFolderUrl = id => Links.url("drive", "#/folder/" + encodeURIComponent(id));
export const omniwriteUrl = (id, extra = "") => Links.url("omniwrite", "?drive=" + encodeURIComponent(id) + extra);
export const isDocument = item => /\.(mwrite|msheet|docx)$/i.test(item.name || "") || /^(document|spreadsheet)$/.test(item.category || "");
// Files Classroom shows itself: OmniWrite documents and workbooks (edited in an OmniWrite frame, or read-only), PDFs, images, and text.
export const opensInClassroom = item => item.type === "drive" && (NATIVE.test(item.name || "") || /\.(pdf|png|jpe?g|gif|webp|avif|txt|md|csv)$/i.test(item.name || "") || /^(image\/(png|jpeg|gif|webp|avif)|application\/pdf|text\/plain)$/.test(item.mime || ""));

// Where an attachment opens. Inside a class, documents open in Classroom's own document page; everything else opens in its app.
export function attachmentHref(attachment, context = {}) {
  if (attachment.type === "link") return attachment.url;
  if (context.classId && context.postId && opensInClassroom(attachment)) return `#/c/${encodeURIComponent(context.classId)}/p/${encodeURIComponent(context.postId)}/doc/${encodeURIComponent(attachment.itemId)}`;
  if (!isDocument(attachment)) return driveFileUrl(attachment.itemId);
  return omniwriteUrl(attachment.itemId);
}
// Links inside Classroom stay in this tab; links to other apps and websites open a new tab.
export const linkTarget = href => (String(href).startsWith("#") ? "" : ` target="_blank" rel="noopener"`);
export function attachmentIcon(attachment) {
  if (attachment.type === "link") return /meet/.test(attachment.url) ? "videocam" : "link";
  if (/\.mwrite$|\.docx$/i.test(attachment.name)) return "description";
  if (/\.msheet$|\.xlsx$|\.csv$/i.test(attachment.name)) return "table_chart";
  if (/^image\//.test(attachment.mime || "")) return "image";
  if (/^video\//.test(attachment.mime || "")) return "movie";
  if (/pdf/.test(attachment.mime || "")) return "picture_as_pdf";
  return "draft";
}
const toAttachment = item => ({ type: "drive", itemId: item.id, name: item.name, mime: item.mime || "", ownerId: item.owner?.id ? String(item.owner.id) : undefined });

// Drive encrypts files for the people who can open them. Sharing, copying, and moving encrypted files needs keys sealed
// for each new person, made on this device with Drive's own encryption module (the server never sees them).
let encryptionModule = null;
const encryption = () => (encryptionModule ||= import("/drive/js/encryption.js").catch(error => { encryptionModule = null; throw error; }));
// Gives this account its Drive encryption identity if it doesn't have one yet, so teachers can share encrypted files with it.
// Runs quietly: it needs the account key on this device and never asks for a password.
export function prepareDriveKeys() {
  encryption().then(module => module.prepareIdentity()).catch(() => {});
}
export const driveItem = async id => (await request("GET", `${DRIVE}/items/${encodeURIComponent(id)}`)).item;

export async function ensureClassFolder(className) {
  const root = await driveBootstrap();
  const result = await request("POST", DRIVE + "/folders/path", { parentId: root, path: ["Munetios Classroom", className.slice(0, 200)] });
  return result.item;
}

// Uploads files to a Drive folder with Drive's resumable upload API.
export async function uploadToDrive(files, parentId, onProgress) {
  const out = [];
  for (const file of files) {
    const chunkSize = Math.max(256 * 1024, Math.min(CHUNK, file.size || 256 * 1024));
    const created = await request("POST", DRIVE + "/uploads", { parentId, name: file.name, size: file.size, chunkSize, mime: file.type || "", lastModified: file.lastModified || undefined });
    for (let index = 0; index < created.chunkCount; index++) {
      const part = file.slice(index * created.chunkSize, (index + 1) * created.chunkSize);
      await request("PUT", `${DRIVE}/uploads/${created.id}/chunks/${index}`, part, { headers: { "Content-Type": "application/octet-stream" }, timeout: 120000 });
      onProgress?.(file, (index + 1) / created.chunkCount);
    }
    const done = await request("POST", `${DRIVE}/uploads/${created.id}/complete`, {});
    out.push(toAttachment(done.item));
  }
  return out;
}

// Downloads a file's current version, decrypted on this device when Drive encrypted it.
export async function downloadDriveFile(item) {
  const response = await request("GET", `${DRIVE}/items/${encodeURIComponent(item.id)}/content?version=${encodeURIComponent(item.currentVersionId || "")}`, undefined, { raw: true, timeout: 120000 });
  let blob = await response.blob();
  if (item.encryption) {
    const module = await encryption();
    const info = await module.keyInfo(item.id, { version: item.currentVersionId });
    blob = await module.decryptFile(blob, info.encryption, info.envelope, info.mime || item.mime || "");
  }
  return blob;
}

// Shares one Drive item with one person, sealing the file key for them when the file is encrypted.
export async function shareItem(itemId, email, role) {
  const item = await driveItem(itemId);
  let grants;
  if (item.encryption) {
    const person = await request("GET", `${DRIVE}/encryption/recipient?email=${encodeURIComponent(email)}`);
    grants = await (await encryption()).scopeGrants([itemId], [person]);
  }
  await request("POST", `${DRIVE}/items/${encodeURIComponent(itemId)}/permissions`, { email, role, notify: false, grants });
}

// Shares Drive items with people (by email). Returns what couldn't be shared, with the reason.
export async function shareWith(attachments, emails, role = "viewer") {
  const failed = [];
  for (const attachment of attachments.filter(item => item.type === "drive")) {
    for (const email of emails) {
      try { await shareItem(attachment.itemId, email, role); }
      catch (error) { if (error.code !== "isOwner") failed.push({ attachment, email, code: error.code || "failed" }); }
    }
  }
  return failed;
}

// After a student turns in, the teachers get comment access to the student's own files so they can review them.
export async function shareWorkWithTeachers(classId, attachments) {
  if (!attachments.some(item => item.type === "drive")) return [];
  const people = await api.get(`/classes/${classId}/people`).catch(() => null);
  const emails = (people?.teachers || []).map(teacher => teacher.email).filter(Boolean);
  return emails.length ? shareWith(attachments, emails, "commenter") : [];
}

// A student's own copy of a document, made in the teacher's class folder.
async function copyFor(attachment, student, parentId) {
  const source = await driveItem(attachment.itemId);
  const grants = source.encryption ? await (await encryption()).destinationGrants([attachment.itemId], parentId) : undefined;
  const { items: [copy] } = await request("POST", DRIVE + "/items/copy", { ids: [attachment.itemId], parentId, grants });
  const suffix = attachment.name.match(/\.[^.]+$/)?.[0] || "";
  const name = `${student.name || student.email} · ${attachment.name.slice(0, attachment.name.length - suffix.length)}`.slice(0, 250 - suffix.length) + suffix;
  await request("PATCH", `${DRIVE}/items/${copy.id}`, { name }).catch(() => {});
  return copy.id;
}

// Gives every assigned student access to a post's Drive files: their own copy ("copy"), or the file itself ("view"/"edit").
// Changes the attachments in place (copies, sharedWith) and reports what is still pending, for example a student who
// hasn't opened Munetios yet and has no encryption key. Running it again only does what's missing.
export async function grantAccess(cls, post, students) {
  const ids = post.assignees?.mode === "some" ? new Set(post.assignees.students) : null;
  const targets = students.filter(student => !ids || ids.has(student.id));
  const failed = [];
  let changed = false, folder = null;
  for (const attachment of (post.attachments || []).filter(item => item.type === "drive")) {
    const mode = attachment.mode || "view";
    for (const student of targets) {
      if ((attachment.sharedWith || []).includes(student.id)) continue;
      if (!student.email) { failed.push({ attachment, student, code: "missingEmail" }); continue; }
      try {
        let itemId = attachment.itemId;
        if (mode === "copy") {
          if (!attachment.copies?.[student.id]) {
            folder ||= await ensureClassFolder(cls.name);
            (attachment.copies ||= {})[student.id] = await copyFor(attachment, student, folder.id);
            changed = true;
          }
          itemId = attachment.copies[student.id];
        }
        try { await shareItem(itemId, student.email, mode === "view" ? "viewer" : "editor"); }
        catch (error) { if (error.code !== "isOwner") throw error; }
        (attachment.sharedWith ||= []).push(student.id);
        changed = true;
      } catch (error) { failed.push({ attachment, student, code: error.code || "failed" }); }
    }
  }
  return { changed, failed };
}

// Teachers' Classroom keeps document access up to date in the background: students who joined later, were assigned
// later, or asked for access get it the next time a teacher opens the class or the assignment.
const syncs = new Map();
const synced = new Map(); // class id → when its last whole-class sync finished
const SYNC_FRESH_MS = 30000;
// Gives every student access to the class's Drive files, including students who joined after posting. The whole class
// syncs when a teacher opens it (again once the last sync is more than 30 seconds old); one assignment syncs every time
// it opens or a student asks for access.
export function syncClassAccess(cls, { postId = null, quiet = true } = {}) {
  if (!cls.permissions?.manage || cls.archived) return Promise.resolve({ pending: 0 });
  const key = cls.id + ":" + (postId || "*");
  const stale = !postId && synced.has(cls.id) && Date.now() - synced.get(cls.id) > SYNC_FRESH_MS;
  if (!syncs.has(key) || stale) {
    const job = (syncs.get(cls.id + ":*") || Promise.resolve()).catch(() => {}).then(() => runSync(cls, postId, quiet));
    syncs.set(key, job);
    if (postId) job.finally(() => syncs.delete(key)).catch(() => {});
    else job.then(() => synced.set(cls.id, Date.now()), () => syncs.delete(key));
  }
  return syncs.get(key);
}
async function runSync(cls, postId, quiet) {
  const [work, people] = await Promise.all([api.get(`/classes/${cls.id}/classwork`), api.get(`/classes/${cls.id}/people`)]);
  let pending = 0, shared = 0;
  const posts = work.posts.filter(post => ["published", "scheduled"].includes(post.status) && (!postId || post.id === postId) && post.attachments?.some(item => item.type === "drive"));
  for (const post of posts) {
    const before = post.attachments.reduce((sum, item) => sum + (item.sharedWith?.length || 0), 0);
    const { changed, failed } = await grantAccess(cls, post, people.students);
    if (changed) await api.patch(`/classes/${cls.id}/posts/${post.id}`, { attachments: post.attachments });
    shared += post.attachments.reduce((sum, item) => sum + (item.sharedWith?.length || 0), 0) - before;
    pending += failed.length;
  }
  if (shared > 0) toast.success(t("accessGranted", { count: shared }), { icon: "folder_shared" });
  if (pending > 0 && !quiet) toast.warning(t("accessPending"), { icon: "key", duration: 8000 });
  return { pending, shared };
}

export async function createDocument(name, parentId, type = "document") {
  const root = parentId || await driveBootstrap();
  const result = await request("POST", DRIVE + "/documents", { type, name: name.slice(0, 200), parentId: root });
  return toAttachment(result.item);
}

/* ------------------------------------------------------------ Drive picker */
const PICKER_TYPES = [["", "allTypes", "apps"], ["document", "typeDocuments", "description"], ["spreadsheet", "typeSpreadsheets", "table_chart"], ["presentation", "typePresentations", "slideshow"], ["pdf", "typePdfs", "picture_as_pdf"], ["image", "typeImages", "image"], ["video", "typeVideos", "movie"]];
const PICKER_SOURCES = [["recent", "recentFiles", "schedule"], ["mine", "myDrive", "home_storage"], ["shared", "sharedWithMe", "folder_shared"], ["starred", "starred", "star"]];
const formatSize = bytes => (!Number.isFinite(bytes) || bytes <= 0 ? "" : bytes < 1024 * 1024 ? t("sizeKb", { size: formatNumber(Math.max(1, Math.round(bytes / 1024))) }) : bytes < 1024 ** 3 ? t("sizeMb", { size: formatNumber(Math.round(bytes / 1024 / 102.4) / 10) }) : t("sizeGb", { size: formatNumber(Math.round(bytes / 1024 ** 3 * 10) / 10) }));

// Drive picker: search, sources (Recent, My Drive, Shared with me, Starred), folders, and file type filters.
// Resolves with attachments, or [] when cancelled.
export function pickFromDrive({ multiple = true } = {}) {
  return new Promise(resolve => {
    const chosen = new Map();
    let picked = false, source = "recent", type = "", search = "", trail = [], cursor = null, token = 0;
    const d = dialog({ title: t("pickFromDrive"), iconName: "add_to_drive", size: "lg",
      body: `<div class="cr-picker-top">
          <label class="mu-search cr-picker-search">${icon("search")}<input type="search" data-search autocomplete="off" placeholder="${esc(t("searchDrive"))}" aria-label="${esc(t("searchDrive"))}"></label>
          <div class="mu-segmented cr-picker-sources" role="group" aria-label="${esc(t("pickFromDrive"))}">${PICKER_SOURCES.map(([key, label, iconName]) => `<button type="button" data-source="${key}" aria-pressed="${key === source}">${icon(iconName)}<span>${esc(t(label))}</span></button>`).join("")}</div>
          <div class="cr-picker-types" role="group" aria-label="${esc(t("fileType"))}">${PICKER_TYPES.map(([key, label, iconName]) => `<button type="button" class="mu-chip" data-type="${key}" aria-pressed="${key === type}">${icon(iconName)}<span>${esc(t(label))}</span></button>`).join("")}</div>
        </div>
        <nav class="cr-drive-crumbs" aria-label="${esc(t("folderPath"))}"></nav>
        <div class="cr-drive-list" role="listbox" aria-multiselectable="${multiple}" aria-label="${esc(t("files"))}"></div>
        <div class="cr-picker-more"></div>`,
      actions: `<span class="cr-picker-count mu-muted" aria-live="polite"></span><button type="button" class="mu-btn" data-mu-close>${esc(t("cancel"))}</button><button type="button" class="mu-btn mu-btn-primary" data-ok disabled>${esc(t("add"))}</button>` });
    const list = d.q(".cr-drive-list"), crumbs = d.q(".cr-drive-crumbs"), ok = d.q("[data-ok]"), more = d.q(".cr-picker-more"), count = d.q(".cr-picker-count"), searchInput = d.q("[data-search]");
    const updateCount = () => {
      ok.disabled = !chosen.size;
      ok.textContent = chosen.size > 1 ? t("addCount", { count: formatNumber(chosen.size) }) : t("add");
      count.textContent = chosen.size ? t("selectedCount", { count: formatNumber(chosen.size) }) : "";
    };
    const pathFor = () => {
      const folder = trail[trail.length - 1];
      const page = cursor ? `&cursor=${encodeURIComponent(cursor)}` : "";
      if (search) return `${DRIVE}/search?q=${encodeURIComponent(search)}${type ? "&type=" + type : ""}&limit=100${page}`;
      if (folder) return `${DRIVE}/items/${encodeURIComponent(folder.id)}/children?limit=100${page}`;
      return { recent: `${DRIVE}/recent?limit=100`, shared: `${DRIVE}/shared-with-me?limit=100${page}`, starred: `${DRIVE}/starred?limit=100${page}`, mine: null }[source];
    };
    const row = item => {
      const folder = item.kind === "folder";
      const selected = chosen.has(item.id);
      const sub = [item.ownedByMe === false && item.owner?.name ? item.owner.name : "", item.locked ? t("lockedFile") : item.modifiedAt ? formatDate(item.modifiedAt) : "", folder ? "" : formatSize(item.size)].filter(Boolean).join(" · ");
      const node = el("button", { type: "button", class: "mu-row cr-drive-row", role: "option", "aria-selected": String(selected),
        html: `<span class="mu-icon-circle">${icon(folder ? "folder" : attachmentIcon(toAttachment(item)))}</span><span class="mu-row-info"><span class="mu-row-title">${esc(item.name)}</span><span class="mu-row-subtitle">${esc(sub)}</span></span>${folder ? icon("chevron_right") : icon(selected ? "check_circle" : "radio_button_unchecked")}` });
      node.disabled = Boolean(item.locked);
      node.addEventListener("click", () => {
        if (folder) { trail.push(item); search = ""; searchInput.value = ""; load(); return; }
        if (!multiple) { chosen.clear(); list.querySelectorAll("[aria-selected='true']").forEach(other => { other.setAttribute("aria-selected", "false"); other.querySelector(".mu-icon:last-child").textContent = "radio_button_unchecked"; }); }
        if (chosen.has(item.id)) chosen.delete(item.id); else chosen.set(item.id, item);
        node.setAttribute("aria-selected", String(chosen.has(item.id)));
        node.querySelector(".mu-icon:last-child").textContent = chosen.has(item.id) ? "check_circle" : "radio_button_unchecked";
        updateCount();
      });
      return node;
    };
    async function load(append = false) {
      const mine = ++token;
      if (!append) { cursor = null; list.innerHTML = loading(4); }
      more.innerHTML = "";
      d.qa("[data-source]").forEach(button => button.setAttribute("aria-pressed", String(!search && !trail.length && button.dataset.source === source)));
      crumbs.hidden = !trail.length;
      crumbs.innerHTML = trail.length ? [`<button type="button" class="mu-btn mu-btn-ghost" data-crumb="-1">${icon(PICKER_SOURCES.find(([key]) => key === source)?.[2] || "home_storage")}${esc(t(PICKER_SOURCES.find(([key]) => key === source)?.[1] || "myDrive"))}</button>`,
        ...trail.map((item, i) => `${icon("chevron_right")}<button type="button" class="mu-btn mu-btn-ghost" data-crumb="${i}"${i === trail.length - 1 ? ' aria-current="location"' : ""}>${esc(item.name)}</button>`)].join("") : "";
      try {
        let path = pathFor();
        if (path === null) path = `${DRIVE}/items/${encodeURIComponent(await driveBootstrap())}/children?limit=100${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`;
        const page = await request("GET", path);
        if (mine !== token) return;
        cursor = page.cursor || null;
        const items = (page.items || []).filter(item => !item.trashedAt && (item.kind === "folder" || item.kind === "file") && (!type || item.kind === "folder" && !search || item.category === type));
        if (!append) list.replaceChildren();
        if (!append && !items.length) { list.innerHTML = empty(search ? "search_off" : "folder_open", search ? t("noDriveResults") : t("driveEmpty")); return; }
        list.append(...items.map(row));
        if (cursor) {
          const next = el("button", { type: "button", class: "mu-btn", html: icon("expand_more") + `<span>${esc(t("loadMore"))}</span>` });
          next.addEventListener("click", () => busy(next, () => load(true)));
          more.append(next);
        }
      } catch (error) {
        if (mine !== token) return;
        list.innerHTML = `<div class="mu-alert is-danger" role="alert">${icon("error")}<div class="mu-alert-body"><span class="mu-alert-title">${esc(error.code === "signedOut" ? t("errSignedOut") : t("errDriveLoad"))}</span></div></div>`;
      }
    }
    d.q(".cr-picker-sources").addEventListener("click", event => {
      const button = event.target.closest("[data-source]");
      if (!button) return;
      source = button.dataset.source; trail = []; search = ""; searchInput.value = "";
      load();
    });
    d.q(".cr-picker-types").addEventListener("click", event => {
      const button = event.target.closest("[data-type]");
      if (!button) return;
      type = button.dataset.type;
      d.qa("[data-type]").forEach(chip => chip.setAttribute("aria-pressed", String(chip === button)));
      load();
    });
    let searchTimer = null;
    searchInput.addEventListener("input", () => {
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => { search = searchInput.value.trim(); if (search) trail = []; load(); }, 300);
    });
    crumbs.addEventListener("click", event => {
      const button = event.target.closest("[data-crumb]");
      if (!button) return;
      trail = trail.slice(0, Number(button.dataset.crumb) + 1);
      load();
    });
    ok.addEventListener("click", () => { picked = true; d.close(); resolve([...chosen.values()].map(toAttachment)); });
    d.closed.then(() => { if (!picked) resolve([]); });
    updateCount();
    load();
    setTimeout(() => searchInput.focus(), 60);
  });
}

// Attachment controls used by the post editor and the student's "Your work" panel.
// onChange(list) runs after every change. options.folder() returns the Drive folder for uploads and new documents.
// In the post editor (allowCopies), documents default to "Make a copy for each student", and new documents open
// right away so the teacher can type the starting text students will see.
export function attachmentPicker(list, onChange, { folder, allowCopies = false, context = {}, onOpen = null } = {}) {
  const wrap = el("div", { class: "cr-attachments" });
  const items = el("div", { class: "cr-attachment-list" });
  const input = el("input", { type: "file", multiple: true, hidden: true });
  const actions = el("div", { class: "cr-attachment-actions" });
  const me = () => String(window.MunetiosAccount?.state?.account?.id || "");
  const add = (iconName, label, run) => {
    const button = el("button", { type: "button", class: "mu-btn", html: icon(iconName) + `<span>${esc(label)}</span>` });
    button.addEventListener("click", () => busy(button, run));
    actions.append(button);
  };
  const withDefaults = attachment => {
    if (allowCopies && attachment.type === "drive" && isDocument(attachment) && !attachment.mode) attachment.mode = "copy";
    return attachment;
  };
  const editable = attachment => attachment.type === "drive" && NATIVE.test(attachment.name) && (!attachment.ownerId || attachment.ownerId === me());
  async function editText(attachment) {
    if (onOpen) return onOpen(attachment);
    await openDocumentDialog(attachment, { hint: allowCopies ? t("starterTextHint") : "" });
  }
  function render() {
    items.replaceChildren(...list.map((attachment, index) => {
      const row = el("div", { class: "cr-attachment" });
      const href = attachmentHref(attachment, context);
      row.innerHTML = `<span class="mu-icon-circle">${icon(attachmentIcon(attachment))}</span><a class="cr-attachment-name" href="${esc(href)}"${linkTarget(href)}>${esc(attachment.name)}</a>`;
      if (allowCopies && attachment.type === "drive" && isDocument(attachment)) {
        const select = el("select", { class: "mu-select", "aria-label": t("studentAccess") },
          el("option", { value: "view", text: t("studentsCanView") }), el("option", { value: "edit", text: t("studentsCanEdit") }), el("option", { value: "copy", text: t("makeCopyEach") }));
        select.value = attachment.mode || "copy";
        select.disabled = Boolean(attachment.sharedWith?.length || Object.keys(attachment.copies || {}).length);
        if (select.disabled) select.title = t("accessModeLocked");
        select.addEventListener("change", () => { attachment.mode = select.value; onChange(list); });
        row.append(el("div", { class: "cr-attachment-mode" }, select));
        queueMicrotask(() => window.MunetiosUI?.enhanceSelect?.(select));
      }
      if (editable(attachment) && !context.postId) {
        const label = t(allowCopies ? "editStarterText" : "editDocument");
        const edit = el("button", { type: "button", class: "mu-icon-btn mu-icon-btn-soft", "aria-label": `${label}: ${attachment.name}`, "data-tooltip": label, html: icon("edit_document") });
        edit.addEventListener("click", () => busy(edit, () => editText(attachment)));
        row.append(edit);
      }
      const remove = el("button", { type: "button", class: "mu-icon-btn mu-icon-btn-soft", "aria-label": t("removeAttachment", { name: attachment.name }), html: icon("close") });
      remove.addEventListener("click", () => { list.splice(index, 1); onChange(list); render(); });
      row.append(remove);
      return row;
    }));
  }
  add("add_to_drive", t("drive"), async () => {
    const picked = await pickFromDrive();
    for (const item of picked) if (!list.some(existing => existing.itemId === item.itemId)) list.push(withDefaults(item));
    if (picked.length) { onChange(list); render(); }
  });
  add("upload_file", t("upload"), async () => { input.click(); });
  input.addEventListener("change", async () => {
    const files = [...input.files];
    input.value = "";
    if (!files.length) return;
    const note = toast.info(t("uploading", { count: files.length }), { icon: "upload", duration: 60000 });
    try {
      const target = await folder();
      list.push(...(await uploadToDrive(files, target.id)).map(withDefaults));
      onChange(list); render();
      toast.success(t("uploaded", { count: files.length }), { icon: "cloud_done" });
    } catch (error) {
      toast.error(error.code === "quotaExceeded" ? t("errDriveFull") : t("errUpload"));
    } finally { note?.remove(); }
  });
  add("note_add", t("newDocument"), async () => {
    const name = await askText(t("newDocument"), t("documentName"), context.title || "");
    if (!name) return;
    let created;
    try {
      const target = await folder();
      created = withDefaults(await createDocument(name, target.id));
      list.push(created);
      onChange(list); render();
    } catch { toast.error(t("errCreateDocument")); return; }
    toast.success(t("documentCreated"), { icon: "description" });
    await editText(created);
  });
  add("link", t("link"), async () => {
    const url = await askText(t("addLink"), t("linkPrompt"), "https://", "url");
    if (!url) return;
    if (!/^https?:\/\/\S+$/i.test(url)) { toast.error(t("errInvalidLink")); return; }
    let name = url;
    try { name = new URL(url).hostname + new URL(url).pathname.replace(/\/$/, ""); } catch { /* keep the URL */ }
    list.push({ type: "link", url, name: name.slice(0, 300) });
    onChange(list); render();
  });
  wrap.append(items, actions, input);
  render();
  return { node: wrap, render };
}

export function askText(title, label, value = "", type = "text") {
  return new Promise(resolve => {
    let done = false;
    const d = dialog({ title, iconName: type === "url" ? "link" : "edit", body: `<label class="mu-field"><span class="mu-field-label">${esc(label)}</span><input class="mu-input" type="${type}" value="${esc(value)}" data-value></label>`,
      actions: `<button type="button" class="mu-btn" data-mu-close>${esc(t("cancel"))}</button><button type="button" class="mu-btn mu-btn-primary" data-ok>${esc(t("ok"))}</button>` });
    const input = d.q("[data-value]");
    const finish = () => { const text = input.value.trim(); if (!text) { input.focus(); return; } done = true; d.close(); resolve(text); };
    d.q("[data-ok]").addEventListener("click", finish);
    input.addEventListener("keydown", event => { if (event.key === "Enter") { event.preventDefault(); finish(); } });
    setTimeout(() => input.select(), 50);
    d.closed.then(() => { if (!done) resolve(null); });
  });
}

/* ------------------------------------------------------------ Mail: a prefilled draft (data stays in the URL fragment) */
export function mailDraft({ to = [], subject = "", body = "" }) {
  const fragment = new URLSearchParams({ compose: "", to: to.join(","), subject, body }).toString();
  return Links.url("mail", "#" + fragment);
}

/* ------------------------------------------------------------ Calendar */
export const calendarSyncUrl = () => Links.url("calendar", "#classroomSync=1");
export const calendarFeedUrl = "/api/classroom/v1/calendar.ics";

/* ------------------------------------------------------------ Meet */
// Creates a meeting through Meet's API on this origin. Where Meet runs on its own host, Meet opens in a new tab instead
// and the teacher pastes the link (returns null).
export async function createMeeting({ title, startsAt, durationMin, recurrence }) {
  try {
    const body = { kind: startsAt ? (recurrence ? "recurring" : "scheduled") : "later", title: title.slice(0, 200) };
    if (startsAt) Object.assign(body, { startsAt, durationMin: durationMin || 60, ...(recurrence ? { recurrence } : {}) });
    const meeting = await request("POST", "/api/meet/v1/meetings", body, { timeout: 12000 });
    return meeting.link;
  } catch (error) {
    if (error instanceof ApiError && ["notFound", "unavailable", "network", "serverError"].includes(error.code)) {
      window.open(Links.url("meet"), "_blank", "noopener");
      toast.info(t("meetOpened"), { icon: "videocam", duration: 8000 });
      return null;
    }
    throw error;
  }
}

/* ------------------------------------------------------------ WebFilter */
const WF = "/api/webfilter";
export async function webfilterWorkspaces() { return (await request("GET", WF + "/orgs")).organizations || []; }
export async function webfilterStatus(orgId) { return request("GET", `${WF}/orgs/${encodeURIComponent(orgId)}/status`); }
// Applies a change to one class in the workspace policy, keeping WebFilter's own revision check.
export async function webfilterUpdateClass(orgId, classId, change) {
  const status = await webfilterStatus(orgId);
  const policy = structuredClone(status.policy);
  const klass = policy?.classes?.find(item => item.id === classId);
  if (!klass) throw new ApiError("notFound", 404);
  change(klass);
  return request("PUT", `${WF}/orgs/${encodeURIComponent(orgId)}/policy`, { policy, expectedVersion: status.policyVersion });
}
export function newWebfilterRule(value, action) {
  const Engine = window.MunetiosWebFilterEngine;
  const pattern = Engine?.normalizePattern(value);
  if (!pattern) return null;
  return { id: Engine.createId("rule"), action, type: pattern.type, value: pattern.value, note: "Munetios Classroom", enabled: true, createdAt: Date.now() };
}
export { errorText };
