// Munetios Classroom: one class. Banner, tabs, Stream, Classwork, People, Grades, Calendar, Files, and Settings.
// Tabs and actions follow the permissions the server returns for the current person.
import { t, formatDate, formatDateTime, dueText, relativeTime, formatNumber } from "./i18n.js";
import { api, request } from "./api.js";
import { esc, icon, el, enhance, toast, errorText, dialog, confirmDialog, busy, loading, empty, errorState, menu, copy, avatar, richEditor } from "./ui.js";
import { state, navigate, refreshDashboard, KIND_ICONS, statusBadge, BANNERS, COLORS, archiveClass, upcomingOccurrences, eventRow, monthCalendar, bindMonth } from "./app.js";
import { renderPostView, renderEditor } from "./work.js";
import { renderDocument } from "./docs.js";
import { linkTarget, syncClassAccess, attachmentHref, attachmentIcon, attachmentPicker, ensureClassFolder, driveFolderUrl, mailDraft, calendarSyncUrl, calendarFeedUrl, createMeeting, webfilterWorkspaces, webfilterStatus, webfilterUpdateClass, newWebfilterRule } from "./integrations.js";

const TABS = [["stream", "forum"], ["classwork", "assignment"], ["people", "group"], ["grades", "grading"], ["calendar", "calendar_month"], ["files", "folder"], ["settings", "settings"]];
let current = null; // { cls }

export async function renderClass(node, parts) {
  const [id, tab = "stream", postId, sub, studentId] = parts;
  if (!current || current.cls.id !== id || tab === "settings") node.innerHTML = loading(4);
  try {
    const data = await api.get(`/classes/${encodeURIComponent(id)}`);
    current = { cls: data.class };
  } catch (error) {
    node.innerHTML = "";
    if (error.code === "notFound") { node.innerHTML = empty("search_off", t("errClassNotFound"), "", `<a class="mu-btn mu-btn-primary" href="#/">${esc(t("backToClasses"))}</a>`); return; }
    errorState(node, errorText(error, t("errLoadClass")), () => renderClass(node, parts));
    return;
  }
  const cls = current.cls;
  document.title = `${cls.name} · Munetios Classroom`;
  document.getElementById("crBrandClass").textContent = cls.name;
  const p = cls.permissions;
  // Teachers' Classroom gives students access to assignment documents they don't have yet (once per visit, in the background).
  if (p.manage && !cls.archived) syncClassAccess(cls).catch(() => {});
  // Documents get the whole page, with Classroom's own header around them.
  if (tab === "p" && postId && sub === "doc" && studentId) return renderDocument(node, cls, postId, studentId);
  const tabs = TABS.filter(([key]) => key !== "settings" || p.teach);
  const active = tab === "p" || tab === "new" ? "classwork" : tabs.some(([key]) => key === tab) ? tab : "stream";
  node.innerHTML = `${banner(cls)}
    <nav class="mu-tabs cr-class-tabs" role="tablist" aria-label="${esc(cls.name)}">${tabs.map(([key, iconName]) => `<a role="tab" class="cr-tab" href="#/c/${esc(cls.id)}/${key}" aria-selected="${active === key}">${icon(iconName)}<span>${esc(t(key))}</span></a>`).join("")}</nav>
    ${cls.archived ? `<div class="mu-alert is-warning" role="status">${icon("inventory_2")}<div class="mu-alert-body"><span class="mu-alert-title">${esc(t("archivedNotice"))}</span><span class="mu-muted">${esc(t("archivedNoticeText"))}</span></div>${p.archive ? `<button type="button" class="mu-btn" data-unarchive>${icon("unarchive")}${esc(t("restore"))}</button>` : ""}</div>` : ""}
    ${p.muted ? `<div class="mu-alert is-warning" role="status">${icon("comments_disabled")}<div class="mu-alert-body"><span class="mu-alert-title">${esc(t("mutedNotice"))}</span></div></div>` : ""}
    <div class="cr-tab-body" id="crTabBody"></div>`;
  bindBanner(node, cls);
  node.querySelector("[data-unarchive]")?.addEventListener("click", () => archiveClass(cls, false));
  const body = node.querySelector("#crTabBody");
  if (tab === "p" && postId) return renderPostView(body, cls, postId, sub, studentId);
  if (tab === "new" && postId) return renderEditor(body, cls, null, postId);
  ({ stream: renderStream, classwork: renderClasswork, people: renderPeople, grades: renderGrades, calendar: renderClassCalendar, files: renderFiles, settings: renderSettings })[active](body, cls);
}

function banner(cls) {
  const p = cls.permissions;
  const meta = [cls.section, cls.subject, cls.room ? t("roomName", { room: cls.room }) : ""].filter(Boolean).join(" · ");
  return `<header class="cr-banner cr-banner-${esc(cls.banner)}" style="--cr-color:${esc(cls.color)}">
    <div class="cr-banner-text"><h1 class="cr-banner-title">${esc(cls.name)}</h1>${meta ? `<p class="cr-banner-meta">${esc(meta)}</p>` : ""}</div>
    <div class="cr-banner-actions">
      ${cls.joinCode ? `<button type="button" class="mu-btn cr-code" data-code aria-label="${esc(t("classCodeIs", { code: cls.joinCode }))}">${icon("key")}<span>${esc(t("classCode"))}</span><span class="cr-code-value" translate="no">${esc(cls.joinCode)}</span></button>` : ""}
      ${cls.meetLink ? `<a class="mu-btn" href="${esc(cls.meetLink)}" target="_blank" rel="noopener">${icon("videocam")}${esc(t("joinMeeting"))}</a>` : ""}
      ${p.teach && !cls.archived ? `<a class="mu-icon-btn" href="#/c/${esc(cls.id)}/settings" aria-label="${esc(t("customizeClass"))}" data-tooltip="${esc(t("customizeClass"))}">${icon("palette")}</a>` : ""}
    </div></header>`;
}
function bindBanner(node, cls) {
  node.querySelector("[data-code]")?.addEventListener("click", event => menu(event.currentTarget, [
    { icon: "content_copy", label: t("copyCode"), run: () => copy(cls.joinCode) },
    { icon: "link", label: t("copyInviteLink"), run: () => copy(location.origin + location.pathname + "#/join/" + cls.joinCode) },
    { icon: "fullscreen", label: t("displayCode"), run: () => dialog({ title: t("classCode"), iconName: "key", size: "lg", body: `<p class="cr-code-display" translate="no">${esc(cls.joinCode)}</p><p class="mu-muted">${esc(t("joinAt", { url: location.origin + location.pathname }))}</p>` }) },
    ...(cls.permissions.teach && !cls.archived ? [{ icon: "autorenew", label: t("resetCode"), run: () => resetCode(cls) }] : []),
  ]));
}
async function resetCode(cls) {
  if (!(await confirmDialog({ title: t("resetCodeTitle"), message: t("resetCodeText"), confirm: t("resetCode"), iconName: "autorenew" }))) return;
  try { const r = await api.post(`/classes/${cls.id}/code`); cls.joinCode = r.joinCode; toast.success(t("codeReset"), { icon: "key" }); navigate(location.hash); }
  catch (error) { toast.error(errorText(error, t("errSettings"))); }
}

/* ------------------------------------------------------------ stream */
async function renderStream(body, cls) {
  body.innerHTML = loading(3);
  let data;
  try { data = await api.get(`/classes/${cls.id}/stream`); }
  catch (error) { body.innerHTML = ""; errorState(body, errorText(error, t("errLoadStream")), () => renderStream(body, cls)); return; }
  const p = cls.permissions;
  body.innerHTML = `<div class="cr-stream">
    <aside class="cr-stream-side">
      <section class="mu-glass cr-panel"><h2 class="mu-h-title">${icon("event_upcoming")}${esc(t("upcoming"))}</h2>
        ${data.upcoming.length ? `<div class="cr-panel-list">${data.upcoming.map(item => `<a class="mu-row" href="#/c/${esc(cls.id)}/p/${esc(item.id)}"><span class="mu-row-info"><span class="mu-row-title">${esc(item.title)}</span><span class="mu-row-subtitle">${esc(dueText(item.dueAt))}</span></span></a>`).join("")}</div>` : `<p class="mu-muted cr-panel-empty">${esc(t("noWorkDue"))}</p>`}
        <a class="mu-btn" href="#/c/${esc(cls.id)}/classwork">${esc(t("viewAll"))}</a></section>
    </aside>
    <div class="cr-stream-main">
      ${p.post ? `<section class="mu-glass cr-composer" id="crComposer"><button type="button" class="cr-composer-open" data-compose>${avatar(state.account.name)}<span>${esc(t("announcePlaceholder"))}</span></button></section>` : ""}
      ${data.scheduled.length ? `<section class="mu-glass cr-panel"><h2 class="mu-h-title">${icon("schedule_send")}${esc(t("scheduledAndDrafts"))}</h2><div class="cr-panel-list">${data.scheduled.map(post => `<div class="mu-row"><span class="mu-row-info"><span class="mu-row-title cr-clamp">${esc(textOf(post.body))}</span><span class="mu-row-subtitle">${post.status === "scheduled" ? esc(t("scheduledFor", { date: formatDateTime(post.scheduledAt) })) : esc(t("status_draft"))}</span></span><button type="button" class="mu-btn" data-edit-post="${esc(post.id)}">${esc(t("edit"))}</button><button type="button" class="mu-icon-btn mu-icon-btn-soft" data-mu-danger data-delete-post="${esc(post.id)}" aria-label="${esc(t("delete"))}">${icon("delete")}</button></div>`).join("")}</div></section>` : ""}
      <div class="cr-stream-items">${data.items.length ? data.items.map(post => streamItem(cls, post)).join("") : empty("forum", t("streamEmpty"), t(p.teach ? "streamEmptyTeacher" : "streamEmptyStudent"))}</div>
    </div></div>`;
  body.querySelector("[data-compose]")?.addEventListener("click", () => openComposer(body, cls));
  body.querySelectorAll("[data-edit-post]").forEach(button => button.addEventListener("click", () => openComposer(body, cls, data.scheduled.find(post => post.id === button.dataset.editPost))));
  body.querySelectorAll("[data-delete-post]").forEach(button => button.addEventListener("click", () => deletePost(cls, button.dataset.deletePost, () => renderStream(body, cls))));
  body.querySelectorAll("[data-comments]").forEach(button => button.addEventListener("click", () => toggleComments(button, cls)));
  body.querySelectorAll("[data-post-menu]").forEach(button => button.addEventListener("click", () => {
    const post = data.items.find(item => item.id === button.dataset.postMenu);
    menu(button, [
      { icon: "link", label: t("copyLink"), run: () => copy(location.origin + location.pathname + `#/c/${cls.id}/p/${post.id}`) },
      ...(post.kind === "announcement" && (p.manage || post.author.id === state.account.id) ? [{ icon: "edit", label: t("edit"), run: () => openComposer(body, cls, post) }, { icon: "delete", label: t("delete"), danger: true, run: () => deletePost(cls, post.id, () => renderStream(body, cls)) }] : []),
    ]);
  }));
}
const textOf = html => { const div = document.createElement("div"); div.innerHTML = html || ""; return div.textContent.trim(); };
function streamItem(cls, post) {
  if (post.kind !== "announcement") {
    const condensed = cls.settings.classworkOnStream === "condensed";
    const posted = formatDate(post.publishedAt) || formatDate(post.createdAt);
    const due = post.dueAt && !condensed ? dueText(post.dueAt) : "";
    return `<article class="mu-glass cr-stream-item cr-stream-work"><a class="mu-row" href="#/c/${esc(cls.id)}/p/${esc(post.id)}"><span class="mu-icon-circle">${icon(KIND_ICONS[post.kind])}</span><span class="mu-row-info"><span class="mu-row-title">${esc(t("postedNew", { name: post.author.name, kind: t("kind_" + post.kind).toLowerCase(), title: post.title }))}</span><span class="mu-row-subtitle">${esc([posted, due].filter(Boolean).join(" · "))}</span></span></a></article>`;
  }
  return `<article class="mu-glass cr-stream-item" aria-label="${esc(t("announcementBy", { name: post.author.name }))}">
    <header class="cr-post-head">${avatar(post.author.name)}<div class="mu-row-info"><span class="mu-row-title">${esc(post.author.name)}</span><span class="mu-row-subtitle">${esc(formatDateTime(post.publishedAt) || formatDateTime(post.createdAt))}</span></div>
      <button type="button" class="mu-icon-btn" data-post-menu="${esc(post.id)}" aria-haspopup="menu" aria-expanded="false" aria-label="${esc(t("moreOptions"))}">${icon("more_vert")}</button></header>
    <div class="cr-rich">${post.body}</div>
    ${attachmentsHtml(post.attachments, { classId: cls.id, postId: post.id })}
    <div class="cr-comments-toggle"><button type="button" class="mu-btn mu-btn-ghost" data-comments="${esc(post.id)}" aria-expanded="false">${icon("chat_bubble")}${esc(t("classComments", { count: post.comments }))}</button></div>
    <div class="cr-comments" data-comments-for="${esc(post.id)}" hidden></div>
  </article>`;
}
export function attachmentsHtml(list, context) {
  if (!list?.length) return "";
  return `<div class="cr-attachment-list">${list.map(item => { const href = attachmentHref(item, context); return `<a class="cr-attachment" href="${esc(href)}"${linkTarget(href)}><span class="mu-icon-circle">${icon(attachmentIcon(item))}</span><span class="cr-attachment-name">${esc(item.name)}</span>${icon(href.startsWith("#") ? "chevron_right" : "open_in_new")}</a>`; }).join("")}</div>`;
}
async function toggleComments(button, cls) {
  const box = button.closest("article").querySelector("[data-comments-for]");
  const open = box.hidden;
  box.hidden = !open;
  button.setAttribute("aria-expanded", String(open));
  if (open) await renderComments(box, cls, button.dataset.comments, button);
}
export async function renderComments(box, cls, postId, counter) {
  box.innerHTML = loading(1);
  let data;
  try { data = await api.get(`/classes/${cls.id}/posts/${postId}`); }
  catch (error) { box.innerHTML = ""; errorState(box, errorText(error, t("errLoadComments")), () => renderComments(box, cls, postId, counter)); return; }
  const p = cls.permissions;
  box.innerHTML = `<div class="mu-comments">${data.comments.map(comment => `<div class="mu-comment">${avatar(comment.author.name)}<div class="mu-comment-bubble"><div class="mu-comment-meta"><span>${esc(comment.author.name)}</span><span class="mu-muted">${esc(relativeTime(comment.createdAt))}</span>${comment.mine || p.teach ? `<button type="button" class="mu-icon-btn mu-icon-btn-sm" data-delete-comment="${esc(comment.id)}" aria-label="${esc(t("deleteComment"))}">${icon("delete")}</button>` : ""}</div><p>${esc(comment.body)}</p></div></div>`).join("")}</div>
    ${p.comment ? `<form class="cr-comment-form"><label class="mu-visually-hidden" for="c-${esc(postId)}">${esc(t("addClassComment"))}</label><input class="mu-input" id="c-${esc(postId)}" name="body" maxlength="5000" placeholder="${esc(t("addClassComment"))}" autocomplete="off"><button type="submit" class="mu-icon-btn mu-icon-btn-primary" aria-label="${esc(t("post"))}">${icon("send")}</button></form>` : ""}`;
  const update = count => { if (counter) counter.innerHTML = icon("chat_bubble") + esc(t("classComments", { count })); };
  box.querySelector("form")?.addEventListener("submit", event => {
    event.preventDefault();
    const form = event.currentTarget;
    const text = form.body.value.trim();
    if (!text) return;
    busy(form.querySelector("button"), async () => {
      try { await api.post(`/classes/${cls.id}/posts/${postId}/comments`, { body: text }); await renderComments(box, cls, postId, counter); update(data.comments.length + 1); }
      catch (error) { toast.error(errorText(error, t("errComment"))); }
    });
  });
  box.querySelectorAll("[data-delete-comment]").forEach(button => button.addEventListener("click", async () => {
    if (!(await confirmDialog({ title: t("deleteComment"), message: t("deleteCommentText"), confirm: t("delete"), danger: true }))) return;
    try { await api.del(`/classes/${cls.id}/posts/${postId}/comments/${button.dataset.deleteComment}`); await renderComments(box, cls, postId, counter); update(data.comments.length - 1); }
    catch (error) { toast.error(errorText(error)); }
  }));
}
async function deletePost(cls, postId, after) {
  if (!(await confirmDialog({ title: t("deletePostTitle"), message: t("deletePostText"), confirm: t("delete"), danger: true }))) return;
  try { await api.del(`/classes/${cls.id}/posts/${postId}`); toast.success(t("deleted"), { icon: "delete" }); after(); }
  catch (error) { toast.error(errorText(error)); }
}

// Announcement composer: rich text, attachments, audience, and schedule (teachers).
function openComposer(body, cls, existing) {
  const p = cls.permissions;
  const box = body.querySelector("#crComposer") || body.querySelector(".cr-stream-main");
  const editor = richEditor(existing?.body || "", { label: t("announcement"), placeholder: t("announcePlaceholder"), allowBold: true });
  const attachments = structuredClone(existing?.attachments || []);
  const picker = attachmentPicker(attachments, () => {}, { folder: () => ensureClassFolder(cls.name), context: { title: "" } });
  const form = el("form", { class: "cr-composer-form" });
  form.append(editor.node, picker.node);
  if (p.teach) form.append(el("div", { class: "cr-form-row", html: `<div class="mu-field"><span class="mu-field-label" id="annWhen">${esc(t("when"))}</span><div class="mu-segmented" role="group" aria-labelledby="annWhen"><button type="button" data-when="now" aria-pressed="${existing?.status !== "scheduled"}">${esc(t("postNow"))}</button><button type="button" data-when="later" aria-pressed="${existing?.status === "scheduled"}">${esc(t("schedule"))}</button></div></div>
    <div class="mu-field" data-schedule-field${existing?.status === "scheduled" ? "" : " hidden"}><span class="mu-field-label" id="annAt">${esc(t("scheduleFor"))}</span><button type="button" class="mu-picker-field" data-mu-picker="datetime" data-at aria-labelledby="annAt" data-value="${esc(existing?.scheduledAt ? toLocalInput(existing.scheduledAt) : "")}"></button></div>` }));
  form.append(el("div", { class: "mu-dialog-actions", html: `<button type="button" class="mu-btn" data-cancel>${esc(t("cancel"))}</button>${p.teach ? `<button type="button" class="mu-btn" data-draft>${esc(t("saveDraft"))}</button>` : ""}<button type="submit" class="mu-btn mu-btn-primary">${esc(t("post"))}</button>` }));
  const section = el("section", { class: "mu-glass cr-composer is-open" }, form);
  if (box.id === "crComposer") box.replaceWith(section); else box.prepend(section);
  section.id = "crComposer";
  editor.area.focus();
  form.querySelectorAll("[data-when]").forEach(button => button.addEventListener("click", () => {
    form.querySelectorAll("[data-when]").forEach(b => b.setAttribute("aria-pressed", String(b === button)));
    form.querySelector("[data-schedule-field]").hidden = button.dataset.when !== "later";
  }));
  form.querySelector("[data-cancel]").addEventListener("click", () => renderStream(body, cls));
  const save = status => busy(form.querySelector("[type=submit]"), async () => {
    if (!editor.text && !attachments.length) { toast.error(t("errEmptyAnnouncement")); editor.area.focus(); return; }
    const later = form.querySelector("[data-when='later']")?.getAttribute("aria-pressed") === "true";
    const payload = { kind: "announcement", body: editor.value, attachments, status: status || (later ? "scheduled" : "published") };
    if (payload.status === "scheduled") {
      const at = fromLocalInput(form.querySelector("[data-at]").dataset.value);
      if (!at || at <= Date.now()) { toast.error(t("errInvalidSchedule")); return; }
      payload.scheduledAt = at;
    }
    try {
      if (existing) await api.patch(`/classes/${cls.id}/posts/${existing.id}`, payload);
      else await api.post(`/classes/${cls.id}/posts`, payload);
      toast.success(t(payload.status === "published" ? "announcementPosted" : payload.status === "scheduled" ? "announcementScheduled" : "draftSaved"), { icon: payload.status === "published" ? "campaign" : "schedule_send" });
      renderStream(body, cls);
    } catch (error) { toast.error(errorText(error, t("errPost"))); }
  });
  form.addEventListener("submit", event => { event.preventDefault(); save(); });
  form.querySelector("[data-draft]")?.addEventListener("click", () => save("draft"));
}
export const toLocalInput = ms => { const d = new Date(ms); const pad = n => String(n).padStart(2, "0"); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`; };
export const fromLocalInput = value => { if (!value) return null; const time = new Date(value).getTime(); return Number.isFinite(time) ? time : null; };

/* ------------------------------------------------------------ classwork */
async function renderClasswork(body, cls) {
  body.innerHTML = loading(4);
  let data;
  try { data = await api.get(`/classes/${cls.id}/classwork`); }
  catch (error) { body.innerHTML = ""; errorState(body, errorText(error, t("errLoadClasswork")), () => renderClasswork(body, cls)); return; }
  const p = cls.permissions;
  const topicFilter = sessionStorage.getItem("cr-topic-" + cls.id) || "";
  body.innerHTML = `<div class="cr-toolbar">
      ${p.manage ? `<button type="button" class="mu-btn mu-btn-primary" data-create aria-haspopup="menu" aria-expanded="false">${icon("add")}${esc(t("create"))}</button>` : ""}
      <div class="mu-field cr-inline-field"><label class="mu-field-label" for="crTopic">${esc(t("topic"))}</label><select class="mu-select" id="crTopic"><option value="">${esc(t("allTopics"))}</option>${data.topics.map(topic => `<option value="${esc(topic.id)}"${topic.id === topicFilter ? " selected" : ""}>${esc(topic.name)}</option>`).join("")}</select></div>
      <label class="mu-search cr-search"><span class="mu-icon" aria-hidden="true">search</span><input type="search" id="crWorkSearch" placeholder="${esc(t("searchClasswork"))}" aria-label="${esc(t("searchClasswork"))}"></label>
      ${p.student ? `<a class="mu-btn" href="#/todo">${icon("checklist")}${esc(t("viewYourWork"))}</a>` : ""}
    </div><div id="crWorkList"></div>`;
  enhance(body);
  const list = body.querySelector("#crWorkList");
  const draw = () => {
    const topic = body.querySelector("#crTopic").value;
    const q = body.querySelector("#crWorkSearch").value.trim().toLowerCase();
    sessionStorage.setItem("cr-topic-" + cls.id, topic);
    const posts = data.posts.filter(post => (!topic || post.topicId === topic) && (!q || (post.title + " " + textOf(post.body)).toLowerCase().includes(q)));
    if (!data.posts.length) { list.innerHTML = empty("assignment", t("classworkEmpty"), t(p.teach ? "classworkEmptyTeacher" : "classworkEmptyStudent")); return; }
    if (!posts.length) { list.innerHTML = empty("search_off", t("noMatches")); return; }
    const groups = [...data.topics.filter(item => !topic || item.id === topic).map(item => [item, posts.filter(post => post.topicId === item.id)]), [null, posts.filter(post => !post.topicId || !data.topics.some(item => item.id === post.topicId))]];
    list.innerHTML = groups.filter(([, items]) => items.length || (p.manage && !q)).map(([topicItem, items]) => `<section class="cr-topic">
      ${topicItem ? `<div class="cr-topic-head"><h2 class="mu-h-section">${esc(topicItem.name)}</h2>${p.manage ? `<button type="button" class="mu-icon-btn" data-topic-menu="${esc(topicItem.id)}" aria-haspopup="menu" aria-expanded="false" aria-label="${esc(t("topicOptions", { name: topicItem.name }))}">${icon("more_vert")}</button>` : ""}</div>` : data.topics.length && items.length ? `<div class="cr-topic-head"><h2 class="mu-h-section">${esc(t("noTopic"))}</h2></div>` : ""}
      <div class="mu-glass cr-list">${items.length ? items.map(post => workItem(cls, post, data)).join("") : `<p class="mu-muted cr-panel-empty">${esc(t("topicEmpty"))}</p>`}</div></section>`).join("");
    list.querySelectorAll("[data-topic-menu]").forEach(button => button.addEventListener("click", () => topicMenu(button, cls, data.topics.find(item => item.id === button.dataset.topicMenu), () => renderClasswork(body, cls))));
  };
  body.querySelector("#crTopic").addEventListener("change", draw);
  body.querySelector("#crWorkSearch").addEventListener("input", draw);
  body.querySelector("[data-create]")?.addEventListener("click", event => menu(event.currentTarget, [
    ...["assignment", "quiz", "question", "material", "project", "ungraded"].map(kind => ({ icon: KIND_ICONS[kind], label: t("kind_" + kind), run: () => navigate(`#/c/${cls.id}/new/${kind}`) })),
    null,
    { icon: "topic", label: t("topic"), run: () => newTopic(cls, () => renderClasswork(body, cls)) },
  ]));
  draw();
}
function workItem(cls, post, data) {
  const p = cls.permissions;
  const studentStatus = data.statuses[post.id]?.status;
  const doc = post.attachments?.length === 1 ? post.attachments[0] : null;
  const copyId = doc?.copies?.[state.account.id];
  const openDocument = p.student && !cls.archived && post.kind === "assignment" && post.status === "published" &&
    ["assigned", "missing"].includes(studentStatus) && !(post.options?.acceptLate === false && post.dueAt && Date.now() > post.dueAt) &&
    doc?.type === "drive" && /\.mwrite$/i.test(doc.name) && (copyId || doc.mode === "edit");
  const href = openDocument
    ? attachmentHref({ ...doc, itemId: copyId || doc.itemId }, { classId: cls.id, postId: post.id })
    : `#/c/${cls.id}/p/${post.id}`;
  let trailing = "";
  if (p.student && data.statuses[post.id]) {
    const s = data.statuses[post.id];
    trailing = (s.grade !== null && s.grade !== undefined ? `<span class="mu-badge mu-badge-success">${esc(t("gradeOf", { grade: s.grade, points: post.points ?? "" }))}</span>` : "") + statusBadge(s.status);
  } else if (p.seeAllWork) {
    if (post.status !== "published") trailing = statusBadge(post.status);
    else if (data.counts[post.id]) trailing = `<span class="cr-counts"><span>${esc(t("countTurnedIn", { count: data.counts[post.id].turnedIn }))}</span><span>${esc(t("countAssigned", { count: data.counts[post.id].assigned }))}</span></span>`;
  }
  const sub = [post.status === "scheduled" ? t("scheduledFor", { date: formatDateTime(post.scheduledAt) }) : post.dueAt ? dueText(post.dueAt) : post.kind === "material" ? t("postedOn", { date: formatDate(post.publishedAt || post.createdAt) }) : t("noDueDate"),
    post.points ? t("pointsCount", { count: post.points }) : ""].filter(Boolean).join(" · ");
  return `<a class="mu-row cr-work-row" href="${esc(href)}"${linkTarget(href)}><span class="mu-icon-circle">${icon(KIND_ICONS[post.kind])}</span><span class="mu-row-info"><span class="mu-row-title">${esc(post.title)}</span><span class="mu-row-subtitle">${esc(t("kind_" + post.kind))} · ${esc(sub)}</span></span>${trailing}</a>`;
}
async function newTopic(cls, after) {
  const d = dialog({ title: t("addTopic"), iconName: "topic", body: `<label class="mu-field"><span class="mu-field-label">${esc(t("topicName"))}</span><input class="mu-input" data-name maxlength="200"></label>`,
    actions: `<button type="button" class="mu-btn" data-mu-close>${esc(t("cancel"))}</button><button type="button" class="mu-btn mu-btn-primary" data-ok>${esc(t("add"))}</button>` });
  const run = () => busy(d.q("[data-ok]"), async () => {
    const name = d.q("[data-name]").value.trim();
    if (!name) { d.q("[data-name]").focus(); return; }
    try { await api.post(`/classes/${cls.id}/topics`, { name }); d.close(); toast.success(t("topicAdded"), { icon: "topic" }); after(); }
    catch (error) { toast.error(errorText(error, t("errSettings"))); }
  });
  d.q("[data-ok]").addEventListener("click", run);
  d.q("[data-name]").addEventListener("keydown", event => { if (event.key === "Enter") { event.preventDefault(); run(); } });
}
function topicMenu(button, cls, topic, after) {
  menu(button, [
    { icon: "edit", label: t("rename"), run: async () => {
      const d = dialog({ title: t("rename"), iconName: "topic", body: `<label class="mu-field"><span class="mu-field-label">${esc(t("topicName"))}</span><input class="mu-input" data-name maxlength="200" value="${esc(topic.name)}"></label>`,
        actions: `<button type="button" class="mu-btn" data-mu-close>${esc(t("cancel"))}</button><button type="button" class="mu-btn mu-btn-primary" data-ok>${esc(t("save"))}</button>` });
      d.q("[data-ok]").addEventListener("click", () => busy(d.q("[data-ok]"), async () => {
        try { await api.patch(`/classes/${cls.id}/topics/${topic.id}`, { name: d.q("[data-name]").value }); d.close(); toast.success(t("changesSaved")); after(); }
        catch (error) { toast.error(errorText(error, t("errSettings"))); }
      }));
    } },
    { icon: "delete", label: t("delete"), danger: true, run: async () => {
      if (!(await confirmDialog({ title: t("deleteTopicTitle", { name: topic.name }), message: t("deleteTopicText"), confirm: t("delete"), danger: true }))) return;
      try { await api.del(`/classes/${cls.id}/topics/${topic.id}`); toast.success(t("deleted")); after(); }
      catch (error) { toast.error(errorText(error)); }
    } },
  ]);
}

/* ------------------------------------------------------------ people */
async function renderPeople(body, cls) {
  body.innerHTML = loading(4);
  let data;
  try { data = await api.get(`/classes/${cls.id}/people`); }
  catch (error) { body.innerHTML = ""; errorState(body, errorText(error, t("errLoadPeople")), () => renderPeople(body, cls)); return; }
  const p = cls.permissions;
  const person = (entry, kind) => `<div class="mu-row">${avatar(entry.name)}<div class="mu-row-info"><span class="mu-row-title">${esc(entry.name)}${entry.id === state.account.id ? ` <span class="mu-muted">(${esc(t("you"))})</span>` : ""}</span><span class="mu-row-subtitle">${esc([entry.email, entry.owner ? t("classOwner") : kind === "teacher" && entry.role === "coteacher" ? t("role_coteacher") : "", entry.muted ? t("muted") : ""].filter(Boolean).join(" · "))}</span></div>
    ${p.manage && entry.id !== state.account.id && !entry.owner && (kind === "student" || p.owner) ? `<button type="button" class="mu-icon-btn" data-person="${esc(entry.id)}" data-kind="${kind}" aria-haspopup="menu" aria-expanded="false" aria-label="${esc(t("optionsFor", { name: entry.name }))}">${icon("more_vert")}</button>` : entry.email && entry.id !== state.account.id ? `<a class="mu-icon-btn" href="${esc(mailDraft({ to: [entry.email], subject: cls.name }))}" target="_blank" rel="noopener" aria-label="${esc(t("emailName", { name: entry.name }))}">${icon("mail")}</a>` : ""}</div>`;
  const studentEmails = data.students.map(s => s.email).filter(Boolean);
  body.innerHTML = `<section class="cr-people-group"><div class="cr-topic-head"><h2 class="mu-h-section">${esc(t("teachers"))}</h2>${p.manage ? `<button type="button" class="mu-icon-btn" data-invite="coteacher" aria-label="${esc(t("inviteCoteachers"))}" data-tooltip="${esc(t("inviteCoteachers"))}">${icon("person_add")}</button>` : ""}</div>
      <div class="mu-glass cr-list">${data.teachers.map(entry => person(entry, "teacher")).join("")}</div></section>
    <section class="cr-people-group"><div class="cr-topic-head"><h2 class="mu-h-section">${esc(t("students"))} <span class="mu-muted">${esc(t("studentCount", { count: data.studentCount }))}</span></h2>
      ${p.teach && studentEmails.length ? `<a class="mu-btn" href="${esc(mailDraft({ to: studentEmails, subject: cls.name }))}" target="_blank" rel="noopener">${icon("mail")}${esc(t("emailStudents"))}</a>` : ""}
      ${p.manage ? `<button type="button" class="mu-icon-btn" data-invite="student" aria-label="${esc(t("inviteStudents"))}" data-tooltip="${esc(t("inviteStudents"))}">${icon("person_add")}</button>` : ""}</div>
      <div class="mu-glass cr-list">${data.students.length ? data.students.map(entry => person(entry, "student")).join("") : empty("group", t("noStudents"), p.manage ? t("noStudentsTeacher") : "")}</div>
      ${!p.seeAllWork && !cls.settings.showClassmates ? `<p class="mu-muted">${esc(t("classmatesHidden"))}</p>` : ""}</section>
    ${data.invites.length ? `<section class="cr-people-group"><h2 class="mu-h-section">${esc(t("pendingInvitations"))}</h2><div class="mu-glass cr-list">${data.invites.map(invite => `<div class="mu-row"><span class="mu-icon-circle">${icon("schedule_send")}</span><div class="mu-row-info"><span class="mu-row-title">${esc(invite.email)}</span><span class="mu-row-subtitle">${esc(t("role_" + invite.role))} · ${esc(relativeTime(invite.createdAt))}</span></div><button type="button" class="mu-btn" data-revoke="${esc(invite.id)}">${esc(t("revoke"))}</button></div>`).join("")}</div></section>` : ""}`;
  body.querySelectorAll("[data-invite]").forEach(button => button.addEventListener("click", () => inviteDialog(cls, button.dataset.invite, () => renderPeople(body, cls))));
  body.querySelectorAll("[data-revoke]").forEach(button => button.addEventListener("click", () => busy(button, async () => {
    try { await api.del(`/classes/${cls.id}/invites/${button.dataset.revoke}`); toast.success(t("invitationRevoked")); renderPeople(body, cls); }
    catch (error) { toast.error(errorText(error)); }
  })));
  body.querySelectorAll("[data-person]").forEach(button => button.addEventListener("click", () => {
    const list = button.dataset.kind === "student" ? data.students : data.teachers;
    const entry = list.find(item => item.id === button.dataset.person);
    menu(button, [
      ...(entry.email ? [{ icon: "mail", label: t("emailName", { name: entry.name }), run: () => window.open(mailDraft({ to: [entry.email], subject: cls.name }), "_blank", "noopener") }] : []),
      ...(button.dataset.kind === "student" ? [{ icon: entry.muted ? "comment" : "comments_disabled", label: t(entry.muted ? "unmute" : "mute"), run: async () => {
        try { await api.patch(`/classes/${cls.id}/members/${entry.id}`, { muted: !entry.muted }); toast.success(t(entry.muted ? "studentUnmuted" : "studentMuted")); renderPeople(body, cls); }
        catch (error) { toast.error(errorText(error)); }
      } }] : p.owner ? [{ org: "classroom.ownerTransfer", icon: "swap_horiz", label: t("makeOwner"), run: () => transferOwnership(cls, entry) }] : []),
      { icon: "person_remove", label: t("remove"), danger: true, run: async () => {
        if (!(await confirmDialog({ title: t("removeName", { name: entry.name }), message: t("removeMemberText"), confirm: t("remove"), danger: true }))) return;
        try { await api.del(`/classes/${cls.id}/members/${entry.id}`); toast.success(t("memberRemoved")); renderPeople(body, cls); }
        catch (error) { toast.error(errorText(error)); }
      } },
    ]);
  }));
}
async function transferOwnership(cls, entry) {
  if (!(await confirmDialog({ title: t("makeOwnerTitle", { name: entry.name }), message: t("makeOwnerText"), confirm: t("makeOwner"), danger: true }))) return;
  try { await api.post(`/classes/${cls.id}/owner`, { accountId: entry.id }); toast.success(t("changesSaved")); navigate(`#/c/${cls.id}/people`); }
  catch (error) { toast.error(errorText(error, t("errSettings"))); }
}
function inviteDialog(cls, role, after) {
  const d = dialog({ title: t(role === "student" ? "inviteStudents" : "inviteCoteachers"), iconName: "person_add",
    body: `<label class="mu-field"><span class="mu-field-label">${esc(t("emailAddresses"))}</span><textarea class="mu-textarea" data-emails rows="4" placeholder="${esc(t("emailAddressesHelp"))}"></textarea><span class="mu-field-help">${esc(t("emailAddressesHelp"))}</span></label>
      ${role === "student" && cls.joinCode ? `<div class="mu-copy-field cr-invite-link"><span class="mu-field-label">${esc(t("inviteLink"))}</span><div class="cr-form-row"><input class="mu-input" readonly value="${esc(location.origin + location.pathname + "#/join/" + cls.joinCode)}" aria-label="${esc(t("inviteLink"))}"><button type="button" class="mu-btn" data-copy>${icon("content_copy")}${esc(t("copy"))}</button></div></div>` : ""}
      <label class="mu-check cr-check"><input type="checkbox" data-mail checked><span>${esc(t("sendInviteEmail"))}</span></label>`,
    actions: `<button type="button" class="mu-btn" data-mu-close>${esc(t("cancel"))}</button><button type="button" class="mu-btn mu-btn-primary" data-ok>${esc(t("invite"))}</button>` });
  d.q("[data-copy]")?.addEventListener("click", () => copy(location.origin + location.pathname + "#/join/" + cls.joinCode));
  d.q("[data-ok]").addEventListener("click", () => busy(d.q("[data-ok]"), async () => {
    const emails = d.q("[data-emails]").value.split(/[\s,;]+/).map(s => s.trim().toLowerCase()).filter(Boolean);
    if (!emails.length || emails.some(email => !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) { toast.error(t("errInvalidEmails")); d.q("[data-emails]").focus(); return; }
    try {
      const result = await api.post(`/classes/${cls.id}/invites`, { role, emails });
      d.close();
      toast.success(t("invitationSent"), { icon: "send" });
      if (d.q("[data-mail]").checked && result.invites.length) {
        const link = location.origin + location.pathname + (result.joinCode && role === "student" ? "#/join/" + result.joinCode : "");
        window.open(mailDraft({ to: result.invites.map(invite => invite.email), subject: t("inviteEmailSubject", { className: cls.name }), body: t(role === "student" ? "inviteEmailBodyStudent" : "inviteEmailBodyCoteacher", { name: state.account.name, className: cls.name, link }) }), "_blank", "noopener");
      }
      after();
    } catch (error) { toast.error(errorText(error, t("errInvite"))); }
  }));
}

/* ------------------------------------------------------------ grades */
async function renderGrades(body, cls) {
  body.innerHTML = loading(4);
  let data;
  try { data = await api.get(`/classes/${cls.id}/grades`); }
  catch (error) { body.innerHTML = ""; errorState(body, errorText(error, t("errLoadGrades")), () => renderGrades(body, cls)); return; }
  const p = cls.permissions;
  if (!p.seeAllWork) return renderMyGrades(body, cls, data);
  if (!data.rows.length || !data.posts.length) { body.innerHTML = empty("grading", t("gradesEmpty"), t(data.rows.length ? "gradesEmptyWork" : "gradesEmptyStudents")); return; }
  const sort = sessionStorage.getItem("cr-grade-sort") || "name";
  const category = sessionStorage.getItem("cr-grade-category") || "";
  const statusFilter = sessionStorage.getItem("cr-grade-status") || "";
  body.innerHTML = `<div class="cr-toolbar">
      <div class="mu-field cr-inline-field"><label class="mu-field-label" for="gSort">${esc(t("sortBy"))}</label><select class="mu-select" id="gSort"><option value="name"${sort === "name" ? " selected" : ""}>${esc(t("sortName"))}</option><option value="overall"${sort === "overall" ? " selected" : ""}>${esc(t("sortOverall"))}</option></select></div>
      ${data.categories.length ? `<div class="mu-field cr-inline-field"><label class="mu-field-label" for="gCategory">${esc(t("gradeCategory"))}</label><select class="mu-select" id="gCategory"><option value="">${esc(t("allCategories"))}</option>${data.categories.map(c => `<option value="${esc(c.id)}"${c.id === category ? " selected" : ""}>${esc(c.name)}</option>`).join("")}</select></div>` : ""}
      <div class="mu-field cr-inline-field"><label class="mu-field-label" for="gStatus">${esc(t("show"))}</label><select class="mu-select" id="gStatus"><option value="">${esc(t("allStudents"))}</option><option value="missing"${statusFilter === "missing" ? " selected" : ""}>${esc(t("withMissing"))}</option><option value="late"${statusFilter === "late" ? " selected" : ""}>${esc(t("withLate"))}</option></select></div>
      <button type="button" class="mu-btn" data-export>${icon("download")}${esc(t("exportCsv"))}</button>
    </div>
    <p class="mu-muted">${esc(t("gradeMethodIs", { method: t("method_" + data.method) }))}${data.method === "weighted" ? " · " + esc(data.categories.map(c => `${c.name} ${formatNumber(c.weight)}%`).join(", ")) : ""}</p>
    <div class="mu-table-wrap cr-gradebook-wrap"><table class="mu-table cr-gradebook"><caption class="mu-visually-hidden">${esc(t("gradebookOf", { name: cls.name }))}</caption><thead></thead><tbody></tbody></table></div>`;
  enhance(body);
  const draw = () => {
    const s = body.querySelector("#gSort").value, c = body.querySelector("#gCategory")?.value || "", f = body.querySelector("#gStatus").value;
    sessionStorage.setItem("cr-grade-sort", s); sessionStorage.setItem("cr-grade-category", c); sessionStorage.setItem("cr-grade-status", f);
    const posts = data.posts.filter(post => !c || post.categoryId === c);
    let rows = data.rows.filter(row => !f || posts.some(post => row.cells[post.id]?.status === f || (f === "late" && row.cells[post.id]?.late)));
    rows = [...rows].sort((a, b) => s === "overall" ? (b.overall ?? -1) - (a.overall ?? -1) : a.student.localeCompare(b.student));
    body.querySelector("thead").innerHTML = `<tr><th scope="col">${esc(t("student"))}</th><th scope="col">${esc(t("overall"))}</th>${posts.map(post => `<th scope="col"><a href="#/c/${esc(cls.id)}/p/${esc(post.id)}/work">${esc(post.title)}</a><span class="cr-th-sub">${esc(post.points ? t("outOf", { points: post.points }) : t("ungraded"))}${post.dueAt ? " · " + esc(formatDate(post.dueAt)) : ""}</span></th>`).join("")}</tr>`;
    body.querySelector("tbody").innerHTML = rows.map(row => `<tr><th scope="row">${esc(row.student)}</th><td>${row.overall === null ? "—" : esc(formatNumber(row.overall)) + "%"}</td>${posts.map(post => {
      const cell = row.cells[post.id];
      if (!cell) return `<td class="cr-cell-na">${esc(t("notAssigned"))}</td>`;
      const value = cell.grade ?? cell.draftGrade;
      return `<td class="cr-cell is-${esc(cell.status)}"><a href="#/c/${esc(cls.id)}/p/${esc(post.id)}/work/${esc(row.studentId)}">${value !== null && value !== undefined ? `<span class="${cell.grade === null ? "cr-draft-grade" : ""}">${esc(formatNumber(value))}${cell.grade === null ? ` <span class="cr-th-sub">${esc(t("draft"))}</span>` : ""}</span>` : ""}${cell.status === "missing" ? `<span class="mu-badge mu-badge-danger">${esc(t("status_missing"))}</span>` : cell.late ? `<span class="mu-badge mu-badge-warning">${esc(t("status_late"))}</span>` : value === null || value === undefined ? `<span class="mu-muted">${esc(t("status_" + cell.status))}</span>` : ""}</a></td>`;
    }).join("")}</tr>`).join("");
  };
  ["#gSort", "#gCategory", "#gStatus"].forEach(selector => body.querySelector(selector)?.addEventListener("change", draw));
  body.querySelector("[data-export]").addEventListener("click", event => busy(event.currentTarget, async () => {
    const params = new URLSearchParams({ student: t("student"), email: t("email"), overall: t("overall") });
    for (const status of ["assigned", "missing", "turned_in", "late", "returned"]) params.set("s_" + status, t("status_" + status));
    try {
      const response = await request("GET", `/api/classroom/v1/classes/${cls.id}/grades.csv?${params}`, undefined, { raw: true });
      const blob = await response.blob();
      const link = el("a", { href: URL.createObjectURL(blob), download: `${cls.name.replace(/[\\/:*?"<>|]+/g, "_")}.csv` });
      document.body.append(link); link.click(); link.remove();
      setTimeout(() => URL.revokeObjectURL(link.href), 4000);
      toast.success(t("gradesExported"), { icon: "download" });
    } catch (error) { toast.error(errorText(error, t("errExport"))); }
  }));
  draw();
}
function renderMyGrades(body, cls, data) {
  const row = data.rows[0];
  if (!row || !data.posts.length) { body.innerHTML = empty("grading", t("gradesEmpty"), t("gradesEmptyStudent")); return; }
  body.innerHTML = `${data.showOverall && row.overall !== null ? `<section class="mu-glass cr-overall"><span class="mu-stat"><span class="mu-stat-label">${esc(t("overallGrade"))}</span><span class="mu-stat-value">${esc(formatNumber(row.overall))}%</span></span></section>` : ""}
    <div class="mu-glass cr-list">${data.posts.filter(post => row.cells[post.id]).map(post => {
      const cell = row.cells[post.id];
      return `<a class="mu-row cr-work-row" href="#/c/${esc(cls.id)}/p/${esc(post.id)}"><span class="mu-icon-circle">${icon(KIND_ICONS[post.kind])}</span><span class="mu-row-info"><span class="mu-row-title">${esc(post.title)}</span><span class="mu-row-subtitle">${esc(dueText(post.dueAt))}</span></span>${cell.grade !== null ? `<span class="mu-badge mu-badge-success">${esc(t("gradeOf", { grade: cell.grade, points: post.points ?? "" }))}</span>` : ""}${statusBadge(cell.status)}</a>`;
    }).join("")}</div><p class="mu-muted">${esc(t("gradesPrivate"))}</p>`;
}

/* ------------------------------------------------------------ class calendar */
async function renderClassCalendar(body, cls) {
  body.innerHTML = loading(3);
  let data;
  try { data = await api.get(`/classes/${cls.id}/events`); }
  catch (error) { body.innerHTML = ""; errorState(body, errorText(error, t("errLoadCalendar")), () => renderClassCalendar(body, cls)); return; }
  const key = "cr-cal-" + cls.id;
  const month = new Date(); month.setDate(1); month.setHours(0, 0, 0, 0);
  const offset = Number(sessionStorage.getItem(key) || 0);
  month.setMonth(month.getMonth() + offset);
  const end = new Date(month); end.setMonth(end.getMonth() + 1);
  const events = upcomingOccurrences(data.events, Math.ceil((end - month) / 86400000) + 1, month.getTime()).filter(e => e.startsAt < end.getTime());
  const p = cls.permissions;
  body.innerHTML = `<div class="cr-toolbar">${p.manage ? `<button type="button" class="mu-btn mu-btn-primary" data-new-event>${icon("add")}${esc(t("addClassEvent"))}</button>` : ""}
      <a class="mu-btn" href="${esc(calendarSyncUrl())}" target="_blank" rel="noopener">${icon("calendar_add_on")}${esc(t("addToCalendar"))}</a><a class="mu-btn" href="${esc(calendarFeedUrl)}" download>${icon("download")}${esc(t("downloadIcs"))}</a></div>
    ${monthCalendar(month, data.due.filter(d => d.dueAt >= month.getTime() && d.dueAt < end.getTime()).map(d => ({ at: d.dueAt, title: d.title, href: `#/c/${cls.id}/p/${d.id}`, color: cls.color, iconName: KIND_ICONS[d.kind] })),
      events.map(e => ({ at: e.startsAt, title: e.title, href: e.meetLink || `#/c/${cls.id}/calendar`, color: cls.color, iconName: e.meetLink ? "videocam" : "event" })), offset)}
    ${data.events.length ? `<section class="cr-people-group"><h2 class="mu-h-section">${esc(t("classSchedule"))}</h2><div class="mu-glass cr-list">${data.events.map(e => `<div class="mu-row"><span class="mu-icon-circle">${icon(e.meetLink ? "videocam" : "event_repeat")}</span><span class="mu-row-info"><span class="mu-row-title">${esc(e.title)}</span><span class="mu-row-subtitle">${esc(formatDateTime(e.startsAt))} · ${esc(t("repeat_" + e.recurrence))}${e.location ? " · " + esc(e.location) : ""}</span></span>${e.meetLink ? `<a class="mu-btn" href="${esc(e.meetLink)}" target="_blank" rel="noopener">${icon("videocam")}${esc(t("join"))}</a>` : ""}${p.manage ? `<button type="button" class="mu-icon-btn mu-icon-btn-soft" data-mu-danger data-delete-event="${esc(e.id)}" aria-label="${esc(t("deleteEvent"))}">${icon("delete")}</button>` : ""}</div>`).join("")}</div></section>` : ""}`;
  bindMonth(body, key, () => renderClassCalendar(body, cls));
  body.querySelector("[data-new-event]")?.addEventListener("click", () => eventDialog(cls, () => renderClassCalendar(body, cls)));
  body.querySelectorAll("[data-delete-event]").forEach(button => button.addEventListener("click", async () => {
    if (!(await confirmDialog({ title: t("deleteEvent"), message: t("deleteEventText"), confirm: t("delete"), danger: true }))) return;
    try { await api.del(`/classes/${cls.id}/events/${button.dataset.deleteEvent}`); toast.success(t("deleted")); renderClassCalendar(body, cls); }
    catch (error) { toast.error(errorText(error)); }
  }));
}
function eventDialog(cls, after) {
  const start = new Date(Date.now() + 86400000); start.setMinutes(0, 0, 0);
  const d = dialog({ title: t("addClassEvent"), iconName: "event",
    body: `<form class="cr-form" novalidate><label class="mu-field"><span class="mu-field-label">${esc(t("eventTitle"))}</span><input class="mu-input" name="title" maxlength="300" value="${esc(cls.name)}"></label>
      <div class="cr-form-row"><div class="mu-field"><span class="mu-field-label" id="evS">${esc(t("starts"))}</span><button type="button" class="mu-picker-field" data-mu-picker="datetime" data-start aria-labelledby="evS" data-value="${esc(toLocalInput(start))}"></button></div>
      <div class="mu-field"><label class="mu-field-label" for="evDur">${esc(t("duration"))}</label><select class="mu-select" id="evDur" name="duration">${[30, 45, 50, 60, 90, 120].map(m => `<option value="${m}"${m === 60 ? " selected" : ""}>${esc(t("minutes", { count: m }))}</option>`).join("")}</select></div></div>
      <div class="mu-field"><label class="mu-field-label" for="evRep">${esc(t("repeat"))}</label><select class="mu-select" id="evRep" name="recurrence">${["none", "daily", "weekdays", "weekly", "biweekly", "monthly"].map(r => `<option value="${r}">${esc(t("repeat_" + r))}</option>`).join("")}</select></div>
      <label class="mu-field"><span class="mu-field-label">${esc(t("location"))}</span><input class="mu-input" name="location" maxlength="500" value="${esc(cls.room)}"></label>
      <div class="mu-field"><label class="mu-field-label" for="evMeet">${esc(t("meetLink"))}</label><div class="cr-form-row"><input class="mu-input" id="evMeet" name="meet" type="url" value="${esc(cls.meetLink)}" placeholder="https://"><button type="button" class="mu-btn" data-create-meet>${icon("video_call")}${esc(t("createMeeting"))}</button></div></div></form>`,
    actions: `<button type="button" class="mu-btn" data-mu-close>${esc(t("cancel"))}</button><button type="button" class="mu-btn mu-btn-primary" data-ok>${esc(t("save"))}</button>` });
  const form = d.q("form");
  d.q("[data-create-meet]").addEventListener("click", event => busy(event.currentTarget, async () => {
    const startsAt = fromLocalInput(d.q("[data-start]").dataset.value);
    try {
      const link = await createMeeting({ title: form.title.value || cls.name, startsAt, durationMin: Number(form.duration.value), recurrence: ({ daily: "daily", weekdays: "weekdays", weekly: "weekly", biweekly: "biweekly", monthly: "monthly" })[form.recurrence.value] });
      if (link) { form.meet.value = link; toast.success(t("meetingCreated"), { icon: "videocam" }); }
    } catch (error) { toast.error(errorText(error, t("errMeeting"))); }
  }));
  d.q("[data-ok]").addEventListener("click", () => busy(d.q("[data-ok]"), async () => {
    const startsAt = fromLocalInput(d.q("[data-start]").dataset.value);
    if (!form.title.value.trim() || !startsAt) { toast.error(t("errEventFields")); return; }
    const meet = form.meet.value.trim();
    if (meet && !/^https?:\/\/\S+$/i.test(meet)) { toast.error(t("errInvalidLink")); form.meet.focus(); return; }
    try {
      await api.post(`/classes/${cls.id}/events`, { title: form.title.value, startsAt, endsAt: startsAt + Number(form.duration.value) * 60000, recurrence: form.recurrence.value, location: form.location.value, meetLink: meet });
      d.close(); toast.success(t("eventAdded"), { icon: "event" }); after();
    } catch (error) { toast.error(errorText(error, t("errSettings"))); }
  }));
}

/* ------------------------------------------------------------ files */
async function renderFiles(body, cls) {
  body.innerHTML = loading(3);
  let data;
  try { data = await api.get(`/classes/${cls.id}/files`); }
  catch (error) { body.innerHTML = ""; errorState(body, errorText(error, t("errLoadFiles")), () => renderFiles(body, cls)); return; }
  const p = cls.permissions;
  body.innerHTML = `<div class="cr-toolbar">${p.teach ? (data.driveFolderId ? `<a class="mu-btn mu-btn-primary" href="${esc(driveFolderUrl(data.driveFolderId))}" target="_blank" rel="noopener">${icon("folder_open")}${esc(t("openClassFolder"))}</a>` : `<button type="button" class="mu-btn mu-btn-primary" data-folder>${icon("create_new_folder")}${esc(t("createClassFolder"))}</button>`) : ""}</div>
    <p class="mu-muted">${esc(t("filesText"))}</p>
    <div class="mu-glass cr-list">${data.files.length ? data.files.map(file => { const href = attachmentHref(file, { classId: cls.id, postId: file.postId }); return `<a class="mu-row" href="${esc(href)}"${linkTarget(href)}><span class="mu-icon-circle">${icon(attachmentIcon(file))}</span><span class="mu-row-info"><span class="mu-row-title">${esc(file.name)}</span><span class="mu-row-subtitle">${esc(file.kind === "submission" ? t("yourWorkFor", { title: file.postTitle }) : file.postTitle || t("announcement"))} · ${esc(formatDate(file.addedAt))}</span></span>${icon("open_in_new")}</a>`; }).join("") : empty("folder_open", t("noFiles"))}</div>`;
  body.querySelector("[data-folder]")?.addEventListener("click", event => busy(event.currentTarget, async () => {
    try {
      const folder = await ensureClassFolder(cls.name);
      await api.patch(`/classes/${cls.id}`, { driveFolderId: folder.id });
      toast.success(t("classFolderCreated"), { icon: "folder" });
      renderFiles(body, cls);
    } catch (error) { toast.error(errorText(error, t("errDriveFolder"))); }
  }));
}

/* ------------------------------------------------------------ settings (teachers) */
function renderSettings(body, cls) {
  const p = cls.permissions;
  const s = cls.settings;
  const row = (title, sub, control) => `<div class="mu-row"><div class="mu-row-info"><span class="mu-row-title">${esc(title)}</span>${sub ? `<span class="mu-row-subtitle">${esc(sub)}</span>` : ""}</div><div class="cr-row-control">${control}</div></div>`;
  const toggle = (name, checked, label) => `<label class="mu-switch"><input type="checkbox" name="${name}"${checked ? " checked" : ""} aria-label="${esc(label)}"><span class="mu-switch-track"></span></label>`;
  const select = (name, value, options, label) => `<select class="mu-select" name="${name}" aria-label="${esc(label)}">${options.map(([v, l]) => `<option value="${v}"${v === value ? " selected" : ""}>${esc(l)}</option>`).join("")}</select>`;
  body.innerHTML = `<form class="cr-settings" novalidate>
    <section class="mu-glass cr-settings-group" id="set-general"><h2 class="mu-h-title">${icon("info")}${esc(t("classDetails"))}</h2>
      <label class="mu-field"><span class="mu-field-label">${esc(t("className"))}</span><input class="mu-input" name="name" maxlength="200" value="${esc(cls.name)}"></label>
      <div class="cr-form-row"><label class="mu-field"><span class="mu-field-label">${esc(t("section"))}</span><input class="mu-input" name="section" maxlength="200" value="${esc(cls.section)}"></label>
      <label class="mu-field"><span class="mu-field-label">${esc(t("subject"))}</span><input class="mu-input" name="subject" maxlength="200" value="${esc(cls.subject)}"></label></div>
      <label class="mu-field"><span class="mu-field-label">${esc(t("room"))}</span><input class="mu-input" name="room" maxlength="200" value="${esc(cls.room)}"></label>
      <label class="mu-field"><span class="mu-field-label">${esc(t("description"))}</span><textarea class="mu-textarea" name="description" maxlength="5000" rows="3">${esc(cls.description)}</textarea></label></section>
    <section class="mu-glass cr-settings-group" id="set-appearance"><h2 class="mu-h-title">${icon("palette")}${esc(t("appearance"))}</h2>
      <div class="mu-field"><span class="mu-field-label" id="setColor">${esc(t("classColor"))}</span><div class="mu-swatches cr-swatches" role="radiogroup" aria-labelledby="setColor">${COLORS.map(color => `<button type="button" class="mu-swatch" role="radio" aria-checked="${color === cls.color}" aria-label="${esc(color)}" data-color="${color}" style="background:${color}"></button>`).join("")}<button type="button" class="mu-picker-field" data-mu-picker="color" data-custom-color data-value="${esc(cls.color)}" aria-label="${esc(t("customColor"))}"></button></div></div>
      <div class="mu-field"><span class="mu-field-label" id="setBanner">${esc(t("banner"))}</span><div class="cr-banner-picks" role="radiogroup" aria-labelledby="setBanner">${BANNERS.map(b => `<button type="button" class="cr-banner-pick cr-banner-${b}" role="radio" aria-checked="${b === cls.banner}" data-banner="${b}" style="--cr-color:${esc(cls.color)}" aria-label="${esc(t("banner_" + b))}"><span>${esc(t("banner_" + b))}</span></button>`).join("")}</div></div></section>
    <section class="mu-glass cr-settings-group" id="set-code"><h2 class="mu-h-title">${icon("key")}${esc(t("classCodeAndInvites"))}</h2>
      ${row(t("classCode"), cls.joinCode, `<button type="button" class="mu-btn" data-copy-code>${icon("content_copy")}${esc(t("copy"))}</button><button type="button" class="mu-btn" data-reset-code>${icon("autorenew")}${esc(t("resetCode"))}</button>`)}
      ${row(t("allowJoining"), t("allowJoiningText"), toggle("joinEnabled", cls.joinEnabled, t("allowJoining")))}
      ${row(t("showCode"), t("showCodeText"), toggle("showJoinCode", s.showJoinCode, t("showCode")))}
      ${row(t("invitations"), t("invitationsText"), `<a class="mu-btn" href="#/c/${esc(cls.id)}/people">${icon("person_add")}${esc(t("people"))}</a>`)}</section>
    <section class="mu-glass cr-settings-group" id="set-stream"><h2 class="mu-h-title">${icon("forum")}${esc(t("stream"))}</h2>
      ${row(t("studentPermissions"), t("studentPermissionsText"), select("studentPosts", s.studentPosts, [["posts", t("studentsPostComment")], ["comments", t("studentsCommentOnly")], ["none", t("onlyTeachersPost")]], t("studentPermissions")))}
      ${row(t("classworkOnStream"), "", select("classworkOnStream", s.classworkOnStream, [["full", t("streamFull")], ["condensed", t("streamCondensed")], ["hidden", t("streamHidden")]], t("classworkOnStream")))}</section>
    <section class="mu-glass cr-settings-group" id="set-grading"><h2 class="mu-h-title">${icon("grading")}${esc(t("grading"))}</h2>
      ${row(t("overallCalculation"), t("overallCalculationText"), select("gradeMethod", s.gradeMethod, [["total", t("method_total")], ["weighted", t("method_weighted")], ["none", t("method_none")]], t("overallCalculation")))}
      ${row(t("showOverall"), t("showOverallText"), toggle("showOverall", s.showOverall, t("showOverall")))}
      ${row(t("missingZero"), t("missingZeroText"), toggle("missingCountsZero", s.missingCountsZero, t("missingZero")))}
      <div class="mu-field"><span class="mu-field-label">${esc(t("gradeCategories"))}</span><div class="cr-categories" id="crCategories"></div><button type="button" class="mu-btn" data-add-category>${icon("add")}${esc(t("addCategory"))}</button><span class="mu-field-help" id="crWeightSum"></span></div></section>
    <section class="mu-glass cr-settings-group" id="set-notifications"><h2 class="mu-h-title">${icon("notifications")}${esc(t("notifications"))}</h2>
      ${row(t("notifyStudents"), t("notifyStudentsText"), toggle("notifyStudents", s.notifyStudents, t("notifyStudents")))}</section>
    <section class="mu-glass cr-settings-group" id="set-privacy"><h2 class="mu-h-title">${icon("shield")}${esc(t("privacy"))}</h2>
      ${row(t("showClassmates"), t("showClassmatesText"), toggle("showClassmates", s.showClassmates, t("showClassmates")))}</section>
    <div class="cr-sticky-actions"><button type="submit" class="mu-btn mu-btn-primary">${icon("save")}${esc(t("saveChanges"))}</button></div>
  </form>
  <section class="mu-glass cr-settings-group" id="set-integrations"><h2 class="mu-h-title">${icon("apps")}${esc(t("integrations"))}</h2>
    <div class="mu-field"><label class="mu-field-label" for="setMeet">${esc(t("meetLink"))}</label><div class="cr-form-row"><input class="mu-input" id="setMeet" type="url" value="${esc(cls.meetLink)}" placeholder="https://"><button type="button" class="mu-btn" data-create-meet>${icon("video_call")}${esc(t("createMeeting"))}</button><button type="button" class="mu-btn" data-save-meet>${esc(t("save"))}</button></div><span class="mu-field-help">${esc(t("meetLinkText"))}</span></div>
    ${row(t("classFolder"), t("classFolderText"), cls.driveFolderId ? `<a class="mu-btn" href="${esc(driveFolderUrl(cls.driveFolderId))}" target="_blank" rel="noopener">${icon("folder_open")}${esc(t("open"))}</a>` : `<button type="button" class="mu-btn" data-folder>${icon("create_new_folder")}${esc(t("createClassFolder"))}</button>`)}
    ${row(t("calendarSync"), t("calendarSyncText"), `<a class="mu-btn" href="${esc(calendarSyncUrl())}" target="_blank" rel="noopener">${icon("calendar_add_on")}${esc(t("addToCalendar"))}</a>`)}
    <div class="cr-webfilter" id="crWebfilter"></div></section>
  <section class="mu-glass cr-settings-group" id="set-danger"><h2 class="mu-h-title">${icon("warning")}${esc(t("manageClass"))}</h2>
    <div class="mu-danger-zone">
      <button type="button" class="mu-btn mu-btn-block mu-btn-warning-outline" data-archive>${icon("inventory_2")}${esc(t(cls.archived ? "restore" : "archiveClass"))}</button>
      ${!p.owner ? `<button type="button" class="mu-btn mu-btn-block mu-btn-danger-outline" data-leave>${icon("logout")}${esc(t("leaveClass"))}</button>` : ""}
      ${p.owner ? `<button type="button" class="mu-btn mu-btn-block mu-btn-danger" data-delete-class>${icon("delete_forever")}${esc(t("deleteClass"))}</button>` : ""}
    </div><p class="mu-muted">${esc(t(p.owner ? "deleteClassHint" : "leaveClassHint"))}</p></section>`;
  enhance(body);
  const form = body.querySelector("form.cr-settings");
  let color = cls.color, bannerName = cls.banner;
  const markColor = value => { color = value; body.querySelectorAll("[data-color]").forEach(b => b.setAttribute("aria-checked", String(b.dataset.color === value))); body.querySelectorAll("[data-banner]").forEach(b => b.style.setProperty("--cr-color", value)); };
  body.querySelectorAll("[data-color]").forEach(b => b.addEventListener("click", () => markColor(b.dataset.color)));
  body.querySelector("[data-custom-color]").addEventListener("change", event => { if (/^#[0-9a-f]{6}$/i.test(event.target.dataset.value)) markColor(event.target.dataset.value.toLowerCase()); });
  body.querySelectorAll("[data-banner]").forEach(b => b.addEventListener("click", () => { bannerName = b.dataset.banner; body.querySelectorAll("[data-banner]").forEach(x => x.setAttribute("aria-checked", String(x === b))); }));
  // Grade categories
  const categories = structuredClone(cls.categories || []);
  const catBox = body.querySelector("#crCategories");
  const drawCategories = () => {
    catBox.replaceChildren(...categories.map((category, index) => {
      const line = el("div", { class: "cr-form-row cr-category", html: `<label class="mu-field"><span class="mu-field-label">${esc(t("categoryName"))}</span><input class="mu-input" data-name maxlength="200" value="${esc(category.name)}"></label><label class="mu-field cr-weight"><span class="mu-field-label">${esc(t("weightPercent"))}</span><input class="mu-input" data-weight type="number" min="0" max="100" step="0.5" value="${esc(category.weight)}"></label><button type="button" class="mu-icon-btn mu-icon-btn-soft" data-remove aria-label="${esc(t("removeCategory", { name: category.name || t("categoryName") }))}">${icon("close")}</button>` });
      line.querySelector("[data-name]").addEventListener("input", e => { category.name = e.target.value; });
      line.querySelector("[data-weight]").addEventListener("input", e => { category.weight = Number(e.target.value) || 0; sum(); });
      line.querySelector("[data-remove]").addEventListener("click", () => { categories.splice(index, 1); drawCategories(); });
      return line;
    }));
    sum();
  };
  const sum = () => { const total = categories.reduce((n, c) => n + (Number(c.weight) || 0), 0); body.querySelector("#crWeightSum").textContent = categories.length ? t("weightTotal", { total: formatNumber(total) }) : ""; };
  body.querySelector("[data-add-category]").addEventListener("click", () => { categories.push({ name: "", weight: 0 }); drawCategories(); catBox.querySelector(".cr-category:last-child [data-name]")?.focus(); });
  drawCategories();
  form.addEventListener("submit", event => {
    event.preventDefault();
    busy(form.querySelector("[type=submit]"), async () => {
      if (!form.name.value.trim()) { toast.error(t("errNameRequired")); form.name.focus(); return; }
      if (categories.some(c => !String(c.name).trim())) { toast.error(t("errCategoryName")); return; }
      try {
        await api.patch(`/classes/${cls.id}`, {
          name: form.name.value, section: form.section.value, subject: form.subject.value, room: form.room.value, description: form.description.value, color, banner: bannerName,
          joinEnabled: form.joinEnabled.checked,
          settings: { studentPosts: form.studentPosts.value, classworkOnStream: form.classworkOnStream.value, gradeMethod: form.gradeMethod.value, showOverall: form.showOverall.checked, missingCountsZero: form.missingCountsZero.checked, notifyStudents: form.notifyStudents.checked, showJoinCode: form.showJoinCode.checked, showClassmates: form.showClassmates.checked },
        });
        await api.put(`/classes/${cls.id}/categories`, { categories: categories.map(c => ({ id: c.id, name: String(c.name).trim(), weight: Number(c.weight) || 0 })) });
        toast.success(t("changesSaved"));
        await refreshDashboard(false);
        navigate(`#/c/${cls.id}/settings`);
      } catch (error) { toast.error(t("errClassSettings")); }
    });
  });
  body.querySelector("[data-copy-code]").addEventListener("click", () => copy(cls.joinCode));
  body.querySelector("[data-reset-code]").addEventListener("click", () => resetCode(cls));
  body.querySelector("[data-create-meet]").addEventListener("click", event => busy(event.currentTarget, async () => {
    try { const link = await createMeeting({ title: cls.name }); if (link) { body.querySelector("#setMeet").value = link; toast.success(t("meetingCreated"), { icon: "videocam" }); } }
    catch (error) { toast.error(errorText(error, t("errMeeting"))); }
  }));
  body.querySelector("[data-save-meet]").addEventListener("click", event => busy(event.currentTarget, async () => {
    const link = body.querySelector("#setMeet").value.trim();
    if (link && !/^https?:\/\/\S+$/i.test(link)) { toast.error(t("errInvalidLink")); return; }
    try { await api.patch(`/classes/${cls.id}`, { meetLink: link }); toast.success(t("changesSaved")); }
    catch (error) { toast.error(errorText(error, t("errClassSettings"))); }
  }));
  body.querySelector("[data-folder]")?.addEventListener("click", event => busy(event.currentTarget, async () => {
    try { const folder = await ensureClassFolder(cls.name); await api.patch(`/classes/${cls.id}`, { driveFolderId: folder.id }); toast.success(t("classFolderCreated"), { icon: "folder" }); navigate(`#/c/${cls.id}/settings`); }
    catch (error) { toast.error(errorText(error, t("errDriveFolder"))); }
  }));
  body.querySelector("[data-archive]").addEventListener("click", () => archiveClass(cls, !cls.archived));
  body.querySelector("[data-leave]")?.addEventListener("click", async () => {
    if (!(await confirmDialog({ title: t("leaveClassTitle", { name: cls.name }), message: t("leaveClassText"), confirm: t("leaveClass"), danger: true }))) return;
    try { await api.post(`/classes/${cls.id}/leave`); toast.success(t("leftClass")); await refreshDashboard(false); navigate("#/"); }
    catch (error) { toast.error(errorText(error)); }
  });
  body.querySelector("[data-delete-class]")?.addEventListener("click", async () => {
    if (!cls.archived) { toast.warning(t("errArchiveFirst")); return; }
    if (!(await confirmDialog({ title: t("deleteClassTitle", { name: cls.name }), message: t("deleteClassText"), confirm: t("deleteClass"), danger: true }))) return;
    try { await api.del(`/classes/${cls.id}`); toast.success(t("classDeleted"), { icon: "delete" }); await refreshDashboard(false); navigate("#/"); }
    catch (error) { toast.error(errorText(error)); }
  });
  renderWebfilterPanel(body.querySelector("#crWebfilter"), cls);
}

/* ------------------------------------------------------------ WebFilter (class websites) */
async function renderWebfilterPanel(box, cls) {
  const link = cls.webfilter;
  box.innerHTML = `<h3 class="mu-h-title">${icon("shield_lock")}${esc(t("classWebsites"))}</h3><p class="mu-muted">${esc(t("classWebsitesText"))}</p>${loading(1)}`;
  if (!link) {
    let workspaces;
    try { workspaces = await webfilterWorkspaces(); }
    catch { workspaces = null; }
    box.querySelector(".cr-loading")?.remove();
    if (!workspaces) { box.insertAdjacentHTML("beforeend", `<p class="mu-muted">${esc(t("webfilterUnavailable"))}</p>`); return; }
    if (!workspaces.length) { box.insertAdjacentHTML("beforeend", `<p class="mu-muted">${esc(t("webfilterNoWorkspace"))}</p><a class="mu-btn" href="${esc(window.MunetiosAppLinks.url("webfilter"))}" target="_blank" rel="noopener">${icon("open_in_new")}${esc(t("openWebfilter"))}</a>`); return; }
    const wrap = el("div", { class: "cr-form-row" });
    wrap.innerHTML = `<div class="mu-field"><label class="mu-field-label" for="wfOrg">${esc(t("workspace"))}</label><select class="mu-select" id="wfOrg">${workspaces.map(w => `<option value="${esc(w.orgId)}">${esc(w.name)}</option>`).join("")}</select></div><div class="mu-field"><label class="mu-field-label" for="wfClass">${esc(t("webfilterClass"))}</label><select class="mu-select" id="wfClass"></select></div><button type="button" class="mu-btn mu-btn-primary" data-connect>${icon("link")}${esc(t("connect"))}</button>`;
    box.append(wrap);
    enhance(box);
    const orgSelect = wrap.querySelector("#wfOrg"), classSelect = wrap.querySelector("#wfClass");
    let classes = [];
    const loadClasses = async () => {
      try { classes = (await webfilterStatus(orgSelect.value)).policy?.classes || []; }
      catch { classes = []; }
      classSelect.innerHTML = classes.length ? classes.map(c => `<option value="${esc(c.id)}">${esc(c.name)}</option>`).join("") : `<option value="">${esc(t("webfilterNoClasses"))}</option>`;
      window.MunetiosUI.refreshSelect(classSelect);
    };
    orgSelect.addEventListener("change", loadClasses);
    await loadClasses();
    wrap.querySelector("[data-connect]").addEventListener("click", event => busy(event.currentTarget, async () => {
      const klass = classes.find(c => c.id === classSelect.value);
      if (!klass) { toast.error(t("webfilterNoClasses")); return; }
      try {
        const updated = await api.patch(`/classes/${cls.id}`, { webfilter: { orgId: orgSelect.value, classId: klass.id, orgName: workspaces.find(w => w.orgId === orgSelect.value)?.name || "", className: klass.name } });
        cls.webfilter = updated.class.webfilter;
        toast.success(t("webfilterConnected"), { icon: "shield_lock" });
        renderWebfilterPanel(box, cls);
      } catch (error) { toast.error(errorText(error, t("errClassSettings"))); }
    }));
    return;
  }
  let klass = null;
  try { klass = (await webfilterStatus(link.orgId)).policy?.classes?.find(c => c.id === link.classId) || null; }
  catch { klass = null; }
  box.querySelector(".cr-loading")?.remove();
  const disconnect = `<button type="button" class="mu-btn" data-disconnect>${icon("link_off")}${esc(t("disconnect"))}</button>`;
  if (!klass) { box.insertAdjacentHTML("beforeend", `<div class="mu-alert is-warning" role="status">${icon("warning")}<div class="mu-alert-body"><span class="mu-alert-title">${esc(t("webfilterNoAccess", { name: link.className }))}</span></div></div>${disconnect}`); }
  else {
    const rules = klass.rules || [];
    box.insertAdjacentHTML("beforeend", `<p>${esc(t("connectedTo", { workspace: link.orgName, className: link.className }))}</p>
      <div class="mu-row"><div class="mu-row-info"><span class="mu-row-title">${esc(t("allowlistOnly"))}</span><span class="mu-row-subtitle">${esc(t("allowlistOnlyText"))}</span></div><label class="mu-switch"><input type="checkbox" data-allowlist${klass.allowlistOnly ? " checked" : ""} aria-label="${esc(t("allowlistOnly"))}"><span class="mu-switch-track"></span></label></div>
      <div class="cr-list">${rules.length ? rules.map(rule => `<div class="mu-row"><span class="mu-icon-circle${!/allow/.test(rule.action) ? " mu-icon-circle-danger" : ""}">${icon(!/allow/.test(rule.action) ? "block" : "check_circle")}</span><div class="mu-row-info"><span class="mu-row-title" translate="no">${esc(rule.value)}</span><span class="mu-row-subtitle">${esc(t("rule_" + rule.action))}${rule.enabled === false ? " · " + esc(t("off")) : ""}</span></div><button type="button" class="mu-icon-btn mu-icon-btn-soft" data-mu-danger data-remove-rule="${esc(rule.id)}" aria-label="${esc(t("removeRule", { site: rule.value }))}">${icon("delete")}</button></div>`).join("") : `<p class="mu-muted">${esc(t("noRules"))}</p>`}</div>
      <form class="cr-form-row" data-add-rule novalidate><label class="mu-field"><span class="mu-field-label">${esc(t("website"))}</span><input class="mu-input" name="site" placeholder="example.com" autocomplete="off"></label><div class="mu-field"><label class="mu-field-label" for="wfAction">${esc(t("ruleAction"))}</label><select class="mu-select" id="wfAction" name="action"><option value="allow">${esc(t("rule_allow"))}</option><option value="always-allow">${esc(t("rule_always-allow"))}</option><option value="block">${esc(t("rule_block"))}</option></select></div><button type="submit" class="mu-btn">${icon("add")}${esc(t("addRule"))}</button></form>
      <div class="cr-page-actions"><a class="mu-btn" href="${esc(window.MunetiosAppLinks.url("webfilter"))}" target="_blank" rel="noopener">${icon("open_in_new")}${esc(t("openWebfilter"))}</a>${disconnect}</div>`);
    enhance(box);
    const update = async change => {
      try { await webfilterUpdateClass(link.orgId, link.classId, change); toast.success(t("changesSaved")); renderWebfilterPanel(box, cls); }
      catch (error) { toast.error(error.code === "policyChanged" ? t("errPolicyChanged") : error.code === "forbidden" ? t("errForbidden") : t("errClassSettings")); renderWebfilterPanel(box, cls); }
    };
    box.querySelector("[data-allowlist]").addEventListener("change", event => update(k => { k.allowlistOnly = event.target.checked; }));
    box.querySelectorAll("[data-remove-rule]").forEach(button => button.addEventListener("click", async () => {
      if (!(await confirmDialog({ title: t("removeRuleTitle"), message: t("removeRuleText"), confirm: t("remove"), danger: true }))) return;
      update(k => { k.rules = (k.rules || []).filter(r => r.id !== button.dataset.removeRule); });
    }));
    box.querySelector("[data-add-rule]").addEventListener("submit", event => {
      event.preventDefault();
      const f = event.currentTarget;
      const rule = newWebfilterRule(f.site.value, f.action.value);
      if (!rule) { toast.error(t("errInvalidSite")); f.site.focus(); return; }
      busy(f.querySelector("[type=submit]"), () => update(k => { k.rules = [...(k.rules || []), rule]; }));
    });
  }
  box.querySelector("[data-disconnect]").addEventListener("click", async () => {
    if (!(await confirmDialog({ title: t("disconnect"), message: t("disconnectText"), confirm: t("disconnect") }))) return;
    try { await api.patch(`/classes/${cls.id}`, { webfilter: null }); cls.webfilter = null; toast.success(t("changesSaved")); renderWebfilterPanel(box, cls); }
    catch (error) { toast.error(errorText(error, t("errClassSettings"))); }
  });
}
