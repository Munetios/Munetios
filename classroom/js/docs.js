// Munetios Classroom: the document page (#/c/<class>/p/<post>/doc/<file>). Classroom's own header (back, title,
// status, Turn in) around the document:
//   - documents the person can edit open in an OmniWrite frame (the full editor, saved to Drive as they type)
//   - everything else, and work that's turned in, shows read-only: OmniWrite documents, PDFs, images, and text
//   - a student without access yet can ask the teachers, whose Classroom then shares the file or makes the copy
import { t, formatDateTime } from "./i18n.js";
import { api } from "./api.js";
import { esc, icon, el, toast, errorText, confirmDialog, busy, loading, empty, errorState } from "./ui.js";
import { state, statusBadge } from "./app.js";
import { driveItem, downloadDriveFile, driveFileUrl, omniwriteUrl, attachmentIcon, shareWorkWithTeachers, syncClassAccess } from "./integrations.js";
import { NATIVE, createOmniFrame } from "./omniframe.js";

const WORK_KINDS = new Set(["assignment", "quiz", "question", "project", "ungraded"]);

export async function renderDocument(node, cls, postId, itemId) {
  node.innerHTML = loading(3);
  let data;
  try { data = await api.get(`/classes/${cls.id}/posts/${encodeURIComponent(postId)}`); }
  catch (error) {
    node.innerHTML = "";
    if (error.code === "notFound") { node.innerHTML = empty("search_off", t("errPostNotFound"), "", `<a class="mu-btn" href="#/c/${esc(cls.id)}/classwork">${esc(t("backToClasswork"))}</a>`); return; }
    errorState(node, errorText(error, t("errLoadPost")), () => renderDocument(node, cls, postId, itemId)); return;
  }
  const post = data.post;
  const me = state.account.id;
  const p = cls.permissions;
  const postHref = `#/c/${cls.id}/p/${post.id}`;
  // Which attachment this is: the post's file, the student's own copy of it, or a file in the student's work.
  const fromPost = post.attachments.find(item => item.type === "drive" && (item.itemId === itemId || Object.values(item.copies || {}).includes(itemId)));
  const fromWork = data.submission?.attachments?.find(item => item.type === "drive" && item.itemId === itemId);
  // A student who opens the teacher's original goes to their own copy when there is one.
  if (p.student && fromPost?.mode === "copy" && fromPost.itemId === itemId && fromPost.copies?.[me]) {
    location.replace(`${postHref}/doc/${fromPost.copies[me]}`);
    return;
  }
  const isCopy = Boolean(fromPost && fromPost.itemId !== itemId);
  const myCopy = isCopy && fromPost.copies?.[me] === itemId;
  const studentWork = Boolean(data.submission && WORK_KINDS.has(post.kind) && (myCopy || fromWork));
  let item = null, problem = null;
  try { item = await driveItem(itemId); } catch (error) { problem = error.code || "failed"; }
  const name = item?.name || fromWork?.name || (myCopy ? t("yourCopyOf", { name: fromPost.name }) : fromPost?.name) || t("document");
  document.title = `${name} · ${cls.name}`;
  const sub = data.submission;
  const locked = studentWork && sub?.state === "turned_in";
  const canEdit = Boolean(item && NATIVE.test(item.name) && ["owner", "editor"].includes(item.role) && !locked && !cls.archived);
  node.innerHTML = `<div class="cr-doc-page">
    <header class="mu-glass cr-doc-bar">
      <a class="mu-icon-btn" href="${esc(postHref)}" aria-label="${esc(t("backToAssignment"))}" data-tooltip="${esc(t("backToAssignment"))}">${icon("arrow_back")}</a>
      <span class="mu-icon-circle">${icon(attachmentIcon({ type: "drive", name, mime: item?.mime || fromPost?.mime || "" }))}</span>
      <div class="cr-doc-titles"><h1 class="cr-doc-title">${esc(name)}</h1><p class="cr-doc-sub">${esc([post.title, cls.name].filter(Boolean).join(" · "))}</p></div>
      <div class="cr-doc-status" data-status></div>
      <div class="cr-doc-actions" data-actions></div>
    </header>
    <div class="cr-doc-stage mu-glass" data-stage></div>
  </div>`;
  const stage = node.querySelector("[data-stage]");
  const statusBox = node.querySelector("[data-status]");
  const actions = node.querySelector("[data-actions]");
  let frame = null;

  /* ---------------- stage */
  if (problem) renderProblem();
  else if (canEdit) {
    frame = createOmniFrame(itemId, studentWork ? { classId: cls.id, postId: post.id } : {}, name);
    stage.classList.add("is-frame");
    stage.append(frame);
  } else renderReadOnly();

  /* ---------------- header */
  function renderHeader() {
    const badges = [];
    if (studentWork && sub) badges.push(statusBadge(sub.status));
    else if (item && !canEdit) badges.push(`<span class="mu-badge">${icon("visibility")}${esc(t("viewOnly"))}</span>`);
    else if (canEdit && fromPost?.mode === "edit") badges.push(`<span class="mu-badge">${icon("group")}${esc(t("sharedDocument"))}</span>`);
    statusBox.innerHTML = badges.join("");
    const buttons = [];
    if (item) {
      const external = canEdit || (item && NATIVE.test(item.name) && item.role) ? omniwriteUrl(itemId) : driveFileUrl(itemId);
      buttons.push(`<a class="mu-icon-btn" href="${esc(external)}" target="_blank" rel="noopener" aria-label="${esc(t(canEdit || NATIVE.test(item.name) ? "openInOmniWrite" : "openInDrive"))}" data-tooltip="${esc(t(canEdit || NATIVE.test(item.name) ? "openInOmniWrite" : "openInDrive"))}">${icon("open_in_new")}</a>`);
    }
    if (p.seeAllWork && WORK_KINDS.has(post.kind)) buttons.push(`<a class="mu-btn" href="${esc(postHref)}/work">${icon("rate_review")}<span>${esc(t("reviewWork"))}</span></a>`);
    if (studentWork && sub && !cls.archived) {
      const closed = post.options?.acceptLate === false && post.dueAt && Date.now() > post.dueAt;
      if (sub.state === "turned_in") {
        if (post.options?.allowUnsubmit !== false) buttons.push(`<button type="button" class="mu-btn" data-unsubmit>${icon("undo")}<span>${esc(t("unsubmit"))}</span></button>`);
      } else if (!closed) buttons.push(`<button type="button" class="mu-btn mu-btn-primary" data-turn-in>${icon("assignment_turned_in")}<span>${esc(t(sub.state === "returned" ? "resubmit" : "turnIn"))}</span></button>`);
    }
    actions.innerHTML = buttons.join("");
    actions.querySelector("[data-turn-in]")?.addEventListener("click", event => busy(event.currentTarget, turnIn));
    actions.querySelector("[data-unsubmit]")?.addEventListener("click", event => busy(event.currentTarget, unsubmit));
  }
  renderHeader();

  async function turnIn() {
    const ok = await confirmDialog({ title: t("turnInTitle"), message: t("turnInDocumentText"), confirm: t("turnIn"), iconName: "assignment_turned_in" });
    if (!ok) return;
    try {
      if (frame && !(await frame.flush())) { toast.error(t("errSaveDocument")); return; }
      // The document becomes part of the student's work if it isn't already.
      const attachments = structuredClone(sub.attachments || []);
      if (!attachments.some(entry => entry.type === "drive" && entry.itemId === itemId)) {
        attachments.push({ type: "drive", itemId, name, mime: item?.mime || "" });
        await api.put(`/classes/${cls.id}/posts/${post.id}/submission`, { attachments });
      }
      await api.post(`/classes/${cls.id}/posts/${post.id}/submission/turn-in`, {});
      const failed = await shareWorkWithTeachers(cls.id, attachments.filter(entry => entry.type === "drive" && !Object.values(fromPost?.copies || {}).includes(entry.itemId)));
      if (failed.some(f => f.code === "lockedNotShareable")) toast.warning(t("lockedNotShared"), { icon: "lock" });
      toast.success(t("assignmentTurnedIn"), { icon: "assignment_turned_in" });
      renderDocument(node, cls, post.id, itemId);
    } catch (error) { toast.error(errorText(error, t("errSubmit"))); }
  }
  async function unsubmit() {
    if (!(await confirmDialog({ title: t("unsubmitTitle"), message: t("unsubmitText"), confirm: t("unsubmit"), iconName: "undo" }))) return;
    try { await api.post(`/classes/${cls.id}/posts/${post.id}/submission/unsubmit`); toast.success(t("assignmentUnsubmitted"), { icon: "undo" }); renderDocument(node, cls, post.id, itemId); }
    catch (error) { toast.error(errorText(error, t("errUnsubmit"))); }
  }

  /* ---------------- no access */
  function renderProblem() {
    const noAccess = ["notFound", "forbidden", "noPermission"].includes(problem);
    if (noAccess && p.student && fromPost) {
      stage.innerHTML = empty("lock_clock", t("noDocumentAccess"), t("noDocumentAccessText"), `<button type="button" class="mu-btn mu-btn-primary" data-ask>${icon("front_hand")}<span>${esc(t("askForAccess"))}</span></button>`);
      const ask = stage.querySelector("[data-ask]");
      ask.addEventListener("click", () => busy(ask, async () => {
        try {
          await api.post(`/classes/${cls.id}/posts/${post.id}/access-request`, { itemId: fromPost.itemId });
          ask.disabled = true;
          ask.innerHTML = `${icon("check")}<span>${esc(t("accessRequested"))}</span>`;
          toast.success(t("accessRequestSent"), { icon: "front_hand" });
          waitForAccess();
        } catch (error) { toast.error(errorText(error)); }
      }));
      return;
    }
    if (noAccess && p.manage && fromPost) {
      // A teacher's Classroom fixes missing access itself.
      stage.innerHTML = empty("sync", t("fixingAccess"), t("fixingAccessText"));
      syncClassAccess(cls, { postId: post.id, quiet: false }).then(() => renderDocument(node, cls, post.id, itemId)).catch(error => {
        stage.innerHTML = "";
        errorState(stage, errorText(error, t("errOpenDocument")), () => renderDocument(node, cls, post.id, itemId));
      });
      return;
    }
    stage.innerHTML = "";
    errorState(stage, noAccess ? t("noDocumentAccess") : errorText({ code: problem }, t("errOpenDocument")), () => renderDocument(node, cls, post.id, itemId));
  }
  // While the student stays on this page after asking, it opens the document as soon as the teacher's Classroom shares it.
  function waitForAccess() {
    const route = location.hash;
    const check = async () => {
      if (location.hash !== route || !node.contains(stage)) return;
      try {
        const latest = (await api.get(`/classes/${cls.id}/posts/${post.id}`)).post;
        const entry = latest.attachments.find(item => item.type === "drive" && item.itemId === fromPost.itemId);
        if (entry?.copies?.[me]) { location.replace(`${postHref}/doc/${entry.copies[me]}`); return; }
        if (entry?.mode !== "copy" && await driveItem(itemId).then(() => true, () => false)) { renderDocument(node, cls, post.id, itemId); return; }
      } catch { /* try again on the next check */ }
      setTimeout(check, 10000);
    };
    setTimeout(check, 10000);
  }

  /* ---------------- read-only view */
  async function renderReadOnly() {
    stage.innerHTML = loading(3);
    try {
      if (item.locked) throw Object.assign(new Error("locked"), { code: "lockedFile" });
      const blob = await downloadDriveFile(item);
      const kind = /\.mwrite$/i.test(item.name) ? "document" : /^image\//.test(item.mime || "") || /\.(png|jpe?g|gif|webp|avif)$/i.test(item.name) ? "image"
        : /pdf/.test(item.mime || "") || /\.pdf$/i.test(item.name) ? "pdf" : /^text\//.test(item.mime || "") || /\.(txt|md|csv)$/i.test(item.name) ? "text" : "";
      stage.innerHTML = "";
      stage.classList.add("is-frame");
      if (kind === "document") stage.append(documentView(await blob.text(), name));
      else if (kind === "image") { const url = URL.createObjectURL(blob); stage.append(el("img", { class: "cr-doc-image", src: url, alt: name })); }
      else if (kind === "pdf") { const url = URL.createObjectURL(new Blob([blob], { type: "application/pdf" })); stage.append(el("iframe", { class: "cr-omni-frame", src: url, title: name })); }
      else if (kind === "text") { stage.classList.remove("is-frame"); stage.append(el("pre", { class: "cr-doc-text", text: await blob.text() })); }
      else { stage.classList.remove("is-frame"); stage.innerHTML = empty(attachmentIcon({ type: "drive", name, mime: item.mime || "" }), t("previewUnavailable"), "", `<a class="mu-btn mu-btn-primary" href="${esc(driveFileUrl(itemId))}" target="_blank" rel="noopener">${icon("open_in_new")}<span>${esc(t("openInDrive"))}</span></a>`); }
      if (locked && sub?.turnedInAt) stage.prepend(el("div", { class: "mu-alert cr-doc-note", role: "status", html: `${icon("assignment_turned_in")}<div class="mu-alert-body"><span class="mu-alert-title">${esc(t("turnedInReadOnly", { date: formatDateTime(sub.turnedInAt) }))}</span></div>` }));
    } catch (error) {
      stage.classList.remove("is-frame");
      stage.innerHTML = "";
      const encryptedNote = ["accountLocked", "encryptionKeyMissing", "encryptionAccessChanged"].includes(error.code);
      errorState(stage, encryptedNote ? t("errDocumentKey") : error.code === "lockedFile" ? t("lockedFile") : t("errOpenDocument"), () => renderDocument(node, cls, post.id, itemId));
    }
  }
}

// A read-only OmniWrite document: cleaned with OmniWrite's own sanitizer, then shown in a sandboxed frame without scripts.
function documentView(text, title) {
  let content = "";
  try {
    const parsed = JSON.parse(text);
    const data = window.OmniNativeFiles?.documentData(parsed?.data || {});
    content = data?.content || "";
  } catch { /* shown as empty below */ }
  const template = document.createElement("template");
  template.innerHTML = content;
  // No media players here: open the document in OmniWrite to play audio and video.
  template.content.querySelectorAll("audio, video, munetios-youtube-player").forEach(node => node.replaceWith(Object.assign(document.createElement("p"), { textContent: "▶ " + t("mediaInOmniWrite") })));
  const dark = matchMedia("(prefers-color-scheme: dark)").matches && document.documentElement.dataset.theme !== "light" || document.documentElement.dataset.theme === "dark";
  const frame = el("iframe", { class: "cr-omni-frame cr-doc-read", title, sandbox: "allow-popups allow-popups-to-escape-sandbox", referrerpolicy: "no-referrer" });
  frame.srcdoc = `<!doctype html><html lang="${esc(document.documentElement.lang || "en")}" dir="${esc(document.documentElement.dir || "ltr")}"><head><meta charset="utf-8"><base target="_blank"><style>
    :root { color-scheme: ${dark ? "dark" : "light"}; }
    body { margin: 0; padding: 40px max(24px, calc((100% - 816px) / 2)); font: 400 18px/1.6 "Munetios UI v4 Font", system-ui, sans-serif; color: ${dark ? "#ece6f0" : "#1d1b20"}; background: ${dark ? "#1b1530" : "#ffffff"}; overflow-wrap: anywhere; }
    img { max-width: 100%; height: auto; } table { border-collapse: collapse; } td, th { border: 1px solid ${dark ? "#4a4458" : "#cac4d0"}; padding: 6px 10px; }
    a { color: ${dark ? "#d0bcff" : "#6750a4"}; } pre, code { white-space: pre-wrap; }
  </style></head><body>${template.innerHTML || `<p>${esc(t("emptyDocument"))}</p>`}</body></html>`;
  return frame;
}
