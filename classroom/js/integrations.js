// Munetios Classroom ↔ other Munetios apps. Everything runs as the signed-in person through each app's own API,
// so each app keeps enforcing its own permissions:
//   Drive: pick, upload, create class folders, share with class members   OmniWrite: create documents, give each student a copy
//   Calendar: hand off the Classroom calendar feed   Meet: create a meeting   Mail: open a prefilled draft   WebFilter: class website rules
import { request, ApiError } from "./api.js";
import { t, formatDate } from "./i18n.js";
import { esc, icon, el, dialog, toast, loading, empty, errorText, busy } from "./ui.js";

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
const isDocument = item => /\.(mwrite|msheet|docx)$/i.test(item.name || "") || /^(document|spreadsheet)$/.test(item.category || "");

// Opens an attachment in the right app: OmniWrite documents in OmniWrite, everything else in Drive, links as links.
export function attachmentHref(attachment, context = {}) {
  if (attachment.type === "link") return attachment.url;
  if (!isDocument(attachment)) return driveFileUrl(attachment.itemId);
  if (context.classId && context.postId) {
    const query = new URLSearchParams({ drive: attachment.itemId, classroom: context.classId, assignment: context.postId });
    return `/omniwrite/?${query}`;
  }
  return omniwriteUrl(attachment.itemId);
}
export function attachmentIcon(attachment) {
  if (attachment.type === "link") return /meet/.test(attachment.url) ? "videocam" : "link";
  if (/\.mwrite$|\.docx$/i.test(attachment.name)) return "description";
  if (/\.msheet$|\.xlsx$|\.csv$/i.test(attachment.name)) return "table_chart";
  if (/^image\//.test(attachment.mime || "")) return "image";
  if (/^video\//.test(attachment.mime || "")) return "movie";
  if (/pdf/.test(attachment.mime || "")) return "picture_as_pdf";
  return "draft";
}
const toAttachment = item => ({ type: "drive", itemId: item.id, name: item.name, mime: item.mime || "", ownerId: item.owner?.id || undefined });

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

// Shares Drive items with people (by email). Locked files can't be shared; those are reported back.
export async function shareWith(attachments, emails, role = "viewer") {
  const failed = [];
  for (const attachment of attachments.filter(item => item.type === "drive")) {
    for (const email of emails) {
      try { await request("POST", `${DRIVE}/items/${attachment.itemId}/permissions`, { email, role, notify: false }); }
      catch (error) { if (error.code !== "isOwner") failed.push({ attachment, email, code: error.code }); }
    }
  }
  return failed;
}

// One copy of a document per student, shared with that student as an editor (and kept in the teacher's folder).
export async function distributeCopies(attachment, students, parentId) {
  const copies = attachment.copies ||= {};
  for (const student of students) {
    if (!copies[student.id]) {
      const result = await request("POST", DRIVE + "/items/copy", { ids: [attachment.itemId], parentId });
      const copy = result.items[0];
      copies[student.id] = copy.id;
      const suffix = attachment.name.match(/\.[^.]+$/)?.[0] || "";
      const name = `${student.name || student.email} · ${attachment.name.slice(0, attachment.name.length - suffix.length)}`.slice(0, 250 - suffix.length) + suffix;
      await request("PATCH", `${DRIVE}/items/${copy.id}`, { name }).catch(() => {});
    }
    await request("POST", `${DRIVE}/items/${copies[student.id]}/permissions`, { email: student.email, role: "editor", notify: false });
  }
}

export async function createDocument(name, parentId, type = "document") {
  const root = parentId || await driveBootstrap();
  const result = await request("POST", DRIVE + "/documents", { type, name: name.slice(0, 200), parentId: root });
  return toAttachment(result.item);
}

// Drive picker: recent files and folders you can browse. Resolves with attachments, or [] when cancelled.
export function pickFromDrive({ multiple = true } = {}) {
  return new Promise(resolve => {
    const chosen = new Map();
    let picked = false;
    const d = dialog({ title: t("pickFromDrive"), iconName: "add_to_drive", size: "lg",
      body: `<nav class="cr-drive-crumbs" aria-label="${esc(t("pickFromDrive"))}"></nav><div class="cr-drive-list" role="listbox" aria-multiselectable="${multiple}"></div>`,
      actions: `<button type="button" class="mu-btn" data-mu-close>${esc(t("cancel"))}</button><button type="button" class="mu-btn mu-btn-primary" data-ok disabled>${esc(t("add"))}</button>` });
    const list = d.q(".cr-drive-list"), crumbs = d.q(".cr-drive-crumbs"), ok = d.q("[data-ok]");
    const trail = [];
    async function show(folder) {
      list.innerHTML = loading(4);
      crumbs.innerHTML = [`<button type="button" class="mu-btn mu-btn-ghost" data-crumb="-1">${icon("schedule")}${esc(t("recentFiles"))}</button>`, `<button type="button" class="mu-btn mu-btn-ghost" data-crumb="root">${icon("home_storage")}${esc(t("myDrive"))}</button>`,
        ...trail.map((item, i) => `<button type="button" class="mu-btn mu-btn-ghost" data-crumb="${i}">${esc(item.name)}</button>`)].join("");
      try {
        let items;
        if (folder === "recent") items = (await request("GET", DRIVE + "/recent?limit=50")).items;
        else items = (await request("GET", `${DRIVE}/items/${folder === "root" ? await driveBootstrap() : folder.id}/children?limit=100`)).items;
        items = items.filter(item => !item.trashedAt && (item.kind === "folder" || item.kind === "file"));
        if (!items.length) { list.innerHTML = empty("folder_open", t("driveEmpty")); return; }
        list.replaceChildren(...items.map(item => {
          const row = el("button", { type: "button", class: "mu-row cr-drive-row", role: "option", "aria-selected": String(chosen.has(item.id)),
            html: `<span class="mu-icon-circle">${icon(item.kind === "folder" ? "folder" : attachmentIcon(toAttachment(item)))}</span><span class="mu-row-info"><span class="mu-row-title">${esc(item.name)}</span><span class="mu-row-subtitle">${esc(item.locked ? t("lockedFile") : item.modifiedAt ? formatDate(item.modifiedAt) : "")}</span></span>${item.kind === "folder" ? icon("chevron_right") : icon(chosen.has(item.id) ? "check_circle" : "radio_button_unchecked")}` });
          row.disabled = item.locked;
          row.addEventListener("click", () => {
            if (item.kind === "folder") { trail.push(item); show(item); return; }
            if (!multiple) chosen.clear();
            if (chosen.has(item.id)) chosen.delete(item.id); else chosen.set(item.id, item);
            ok.disabled = !chosen.size;
            show(folder);
          });
          return row;
        }));
      } catch (error) {
        list.innerHTML = `<div class="mu-alert is-danger" role="alert">${icon("error")}<div class="mu-alert-body"><span class="mu-alert-title">${esc(error.code === "signedOut" ? t("errSignedOut") : t("errDriveLoad"))}</span></div></div>`;
      }
    }
    crumbs.addEventListener("click", event => {
      const button = event.target.closest("[data-crumb]");
      if (!button) return;
      const value = button.dataset.crumb;
      if (value === "-1") { trail.length = 0; show("recent"); }
      else if (value === "root") { trail.length = 0; show("root"); }
      else { trail.length = Number(value) + 1; show(trail[trail.length - 1]); }
    });
    ok.addEventListener("click", () => { picked = true; d.close(); resolve([...chosen.values()].map(toAttachment)); });
    d.closed.then(() => { if (!picked) resolve([]); });
    show("recent");
  });
}

// Attachment controls used by the post editor and the student's "Your work" panel.
// onChange(list) runs after every change. options.folder() returns the Drive folder for uploads and new documents.
export function attachmentPicker(list, onChange, { folder, allowCopies = false, context = {} } = {}) {
  const wrap = el("div", { class: "cr-attachments" });
  const items = el("div", { class: "cr-attachment-list" });
  const input = el("input", { type: "file", multiple: true, hidden: true });
  const actions = el("div", { class: "cr-attachment-actions" });
  const add = (iconName, label, run) => {
    const button = el("button", { type: "button", class: "mu-btn", html: icon(iconName) + `<span>${esc(label)}</span>` });
    button.addEventListener("click", () => busy(button, run));
    actions.append(button);
  };
  function render() {
    items.replaceChildren(...list.map((attachment, index) => {
      const row = el("div", { class: "cr-attachment" });
      row.innerHTML = `<span class="mu-icon-circle">${icon(attachmentIcon(attachment))}</span><a class="cr-attachment-name" href="${esc(attachmentHref(attachment, context))}" target="_blank" rel="noopener">${esc(attachment.name)}</a>`;
      if (allowCopies && attachment.type === "drive" && isDocument(attachment)) {
        const select = el("select", { class: "mu-select", "aria-label": t("studentAccess") },
          el("option", { value: "view", text: t("studentsCanView") }), el("option", { value: "edit", text: t("studentsCanEdit") }), el("option", { value: "copy", text: t("makeCopyEach") }));
        select.value = attachment.mode || "view";
        select.addEventListener("change", () => { attachment.mode = select.value; onChange(list); });
        row.append(el("div", { class: "cr-attachment-mode" }, select));
        queueMicrotask(() => window.MunetiosUI?.enhanceSelect?.(select));
      }
      const remove = el("button", { type: "button", class: "mu-icon-btn mu-icon-btn-soft", "aria-label": t("removeAttachment", { name: attachment.name }), html: icon("close") });
      remove.addEventListener("click", () => { list.splice(index, 1); onChange(list); render(); });
      row.append(remove);
      return row;
    }));
  }
  add("add_to_drive", t("drive"), async () => {
    const picked = await pickFromDrive();
    for (const item of picked) if (!list.some(existing => existing.itemId === item.itemId)) list.push(item);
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
      list.push(...await uploadToDrive(files, target.id));
      onChange(list); render();
      toast.success(t("uploaded", { count: files.length }), { icon: "cloud_done" });
    } catch (error) {
      toast.error(error.code === "quotaExceeded" ? t("errDriveFull") : t("errUpload"));
    } finally { note?.remove(); }
  });
  add("note_add", t("newDocument"), async () => {
    const name = await askText(t("newDocument"), t("documentName"), context.title || "");
    if (!name) return;
    try {
      const target = await folder();
      list.push(await createDocument(name, target.id));
      onChange(list); render();
      toast.success(t("documentCreated"), { icon: "description" });
    } catch { toast.error(t("errCreateDocument")); }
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
