// Munetios Classroom: classwork pages. The editor (assignments, quizzes, questions, materials, projects, ungraded
// activities), the assignment page with "Your work", and teacher review: student work, grading, rubrics, and returning.
import { t, formatDate, formatDateTime, dueText, relativeTime, formatNumber } from "./i18n.js";
import { api } from "./api.js";
import { esc, icon, el, enhance, toast, errorText, dialog, confirmDialog, busy, loading, empty, errorState, menu, copy, avatar, richEditor } from "./ui.js";
import { state, navigate, KIND_ICONS, statusBadge } from "./app.js";
import { attachmentsHtml, renderComments, toLocalInput, fromLocalInput } from "./class.js";
import { attachmentPicker, ensureClassFolder, grantAccess, shareWorkWithTeachers, syncClassAccess, linkTarget, opensInClassroom, mailDraft, attachmentHref, attachmentIcon } from "./integrations.js";

const GRADED = new Set(["assignment", "quiz", "question", "project"]);
const WORK = new Set([...GRADED, "ungraded"]);
const rid = () => Math.random().toString(36).slice(2, 10);

export async function renderPostView(body, cls, postId, sub, studentId) {
  if (sub === "edit") return renderEditor(body, cls, postId);
  if (sub === "work") return studentId ? renderGrading(body, cls, postId, studentId) : renderStudentWork(body, cls, postId);
  body.innerHTML = loading(4);
  let data;
  try { data = await api.get(`/classes/${cls.id}/posts/${encodeURIComponent(postId)}`); }
  catch (error) {
    body.innerHTML = "";
    if (error.code === "notFound") { body.innerHTML = empty("search_off", t("errPostNotFound"), "", `<a class="mu-btn" href="#/c/${esc(cls.id)}/classwork">${esc(t("backToClasswork"))}</a>`); return; }
    errorState(body, errorText(error, t("errLoadPost")), () => renderPostView(body, cls, postId, sub, studentId)); return;
  }
  const post = data.post;
  const p = cls.permissions;
  document.title = `${post.title || t("announcement")} · ${cls.name}`;
  const myId = state.account.id;
  const context = { classId: cls.id, postId: post.id };
  // A student's own copy of a "make a copy for each student" document.
  const attachments = post.attachments.map(item => (item.copies && item.copies[myId] ? { ...item, itemId: item.copies[myId], name: t("yourCopyOf", { name: item.name }) } : item));
  const meta = [post.author.name, formatDate(post.publishedAt || post.createdAt), post.points ? t("pointsCount", { count: post.points }) : (GRADED.has(post.kind) ? t("ungraded") : "")].filter(Boolean).join(" · ");
  body.innerHTML = `<a class="mu-btn mu-btn-ghost cr-back" href="#/c/${esc(cls.id)}/classwork">${icon("arrow_back")}${esc(t("backToClasswork"))}</a>
    ${p.seeAllWork && WORK.has(post.kind) && post.status === "published" ? `<nav class="mu-tabs" role="tablist"><a role="tab" class="cr-tab" href="#/c/${esc(cls.id)}/p/${esc(post.id)}" aria-selected="true">${esc(t("instructions"))}</a><a role="tab" class="cr-tab" href="#/c/${esc(cls.id)}/p/${esc(post.id)}/work" aria-selected="false">${esc(t("studentWork"))}</a></nav>` : ""}
    <div class="cr-post-layout">
      <article class="cr-post-main mu-glass" aria-labelledby="postTitle">
        <header class="cr-post-title"><span class="mu-icon-circle">${icon(KIND_ICONS[post.kind])}</span><div><h1 class="mu-h-section" id="postTitle">${esc(post.title || t("announcement"))}</h1><p class="mu-muted">${esc(meta)}</p>
          ${post.status !== "published" ? statusBadge(post.status) + (post.scheduledAt ? ` <span class="mu-muted">${esc(t("scheduledFor", { date: formatDateTime(post.scheduledAt) }))}</span>` : "") : ""}</div>
          ${post.dueAt ? `<span class="cr-due">${icon("event")}${esc(dueText(post.dueAt))}</span>` : ""}
          ${p.manage || p.seeAllWork ? `<button type="button" class="mu-icon-btn" data-post-menu aria-haspopup="menu" aria-expanded="false" aria-label="${esc(t("moreOptions"))}">${icon("more_vert")}</button>` : ""}</header>
        <div class="cr-rich">${post.body || ""}</div>
        ${attachmentsHtml(attachments, context)}
        ${p.seeAllWork && post.questions?.length ? questionsPreview(post) : ""}
        ${post.rubric ? rubricView(post.rubric) : ""}
        ${data.classAnswers ? `<section class="cr-class-answers"><h2 class="mu-h-title">${esc(t("classAnswers"))}</h2>${data.classAnswers.map(a => `<div class="mu-comment">${avatar(a.name)}<div class="mu-comment-bubble"><div class="mu-comment-meta"><span>${esc(a.name)}</span></div><p>${esc(formatAnswer(post.questions[0], a.answer))}</p></div></div>`).join("")}</section>` : ""}
        ${post.status === "published" ? `<section class="cr-post-comments"><h2 class="mu-h-title">${icon("group")}${esc(t("classCommentsTitle"))}</h2><div class="cr-comments" id="crPostComments"></div></section>` : ""}
      </article>
      ${data.submission ? `<aside class="cr-post-side" id="crYourWork"></aside>` : ""}
      ${data.counts ? `<aside class="cr-post-side"><section class="mu-glass cr-panel"><h2 class="mu-h-title">${icon("insights")}${esc(t("studentWork"))}</h2><div class="cr-stat-row"><span class="mu-stat"><span class="mu-stat-value">${formatNumber(data.counts.turnedIn)}</span><span class="mu-stat-label">${esc(t("status_turned_in"))}</span></span><span class="mu-stat"><span class="mu-stat-value">${formatNumber(data.counts.assigned)}</span><span class="mu-stat-label">${esc(t("status_assigned"))}</span></span><span class="mu-stat"><span class="mu-stat-value">${formatNumber(data.counts.returned)}</span><span class="mu-stat-label">${esc(t("status_returned"))}</span></span></div><a class="mu-btn mu-btn-primary" href="#/c/${esc(cls.id)}/p/${esc(post.id)}/work">${icon("rate_review")}${esc(t("reviewWork"))}</a></section></aside>` : ""}
    </div>`;
  if (post.status === "published") renderComments(body.querySelector("#crPostComments"), cls, post.id);
  body.querySelector("[data-post-menu]")?.addEventListener("click", event => menu(event.currentTarget, [
    { icon: "link", label: t("copyLink"), run: () => copy(location.origin + location.pathname + `#/c/${cls.id}/p/${post.id}`) },
    ...(p.manage ? [{ icon: "edit", label: t("edit"), run: () => navigate(`#/c/${cls.id}/p/${post.id}/edit`) }] : []),
    ...(p.teach && post.status === "published" ? [{ icon: "mail", label: t("emailClassAbout"), run: () => emailClass(cls, post) }] : []),
    ...(p.manage ? [null, { icon: "delete", label: t("delete"), danger: true, run: async () => {
      if (!(await confirmDialog({ title: t("deletePostTitle"), message: t("deleteWorkText"), confirm: t("delete"), danger: true }))) return;
      try { await api.del(`/classes/${cls.id}/posts/${post.id}`); toast.success(t("deleted"), { icon: "delete" }); navigate(`#/c/${cls.id}/classwork`); }
      catch (error) { toast.error(errorText(error)); }
    } }] : []),
  ]));
  if (data.submission) renderYourWork(body.querySelector("#crYourWork"), cls, post, data);
  if (p.manage && post.attachments.some(item => item.type === "drive")) syncClassAccess(cls, { postId: post.id }).catch(() => {});
}

function questionsPreview(post) {
  return `<section class="cr-questions"><h2 class="mu-h-title">${icon("quiz")}${esc(t(post.kind === "quiz" ? "questions" : "question"))}</h2>${post.questions.map((q, i) => `<div class="mu-glass cr-question"><p class="cr-question-prompt">${esc(post.questions.length > 1 ? `${i + 1}. ` : "")}${esc(q.prompt)} <span class="mu-muted">${q.points ? esc(t("pointsCount", { count: q.points })) : ""}</span></p>
    ${q.choices ? `<ul class="cr-choices">${q.choices.map((c, ci) => `<li>${icon(q.correct?.includes(ci) ? "check_circle" : q.type === "checkbox" ? "check_box_outline_blank" : "radio_button_unchecked")}<span>${esc(c)}</span></li>`).join("")}</ul>` : q.accepted?.length ? `<p class="mu-muted">${esc(t("acceptedAnswers", { answers: q.accepted.join(", ") }))}</p>` : `<p class="mu-muted">${esc(t("gradedByTeacher"))}</p>`}</div>`).join("")}</section>`;
}
function rubricView(rubric) {
  return `<details class="mu-accordion cr-rubric"><summary>${icon("rubric")}${esc(t("rubric"))}</summary><div class="mu-accordion-body"><div class="mu-table-wrap"><table class="mu-table"><thead><tr><th scope="col">${esc(t("criterion"))}</th><th scope="col">${esc(t("levels"))}</th></tr></thead><tbody>${rubric.map(c => `<tr><th scope="row">${esc(c.title)}${c.description ? `<span class="cr-th-sub">${esc(c.description)}</span>` : ""}</th><td><div class="cr-levels">${c.levels.map(l => `<span class="mu-chip">${esc(t("pointsShort", { count: l.points }))} · ${esc(l.title)}</span>`).join("")}</div></td></tr>`).join("")}</tbody></table></div></div></details>`;
}
function formatAnswer(question, answer) {
  if (answer === null || answer === undefined || answer === "") return t("noAnswer");
  if (question?.type === "choice") return question.choices[answer] ?? "";
  if (question?.type === "checkbox") return (answer || []).map(i => question.choices[i]).join(", ");
  return String(answer);
}

async function emailClass(cls, post) {
  try {
    const people = await api.get(`/classes/${cls.id}/people`);
    const ids = post.assignees?.mode === "some" ? new Set(post.assignees.students) : null;
    const emails = people.students.filter(s => !ids || ids.has(s.id)).map(s => s.email).filter(Boolean);
    if (!emails.length) { toast.info(t("noStudents")); return; }
    const link = location.origin + location.pathname + `#/c/${cls.id}/p/${post.id}`;
    window.open(mailDraft({ to: emails, subject: `${cls.name}: ${post.title || t("announcement")}`, body: t("workEmailBody", { kind: t("kind_" + post.kind), title: post.title, due: post.dueAt ? dueText(post.dueAt) : t("noDueDate"), link }) }), "_blank", "noopener");
  } catch (error) { toast.error(errorText(error)); }
}

/* ------------------------------------------------------------ student: Your work */
function renderYourWork(box, cls, post, data) {
  const sub = data.submission;
  const returned = sub.state === "returned";
  const turnedIn = sub.state === "turned_in";
  const editable = !turnedIn && !cls.archived;
  const attachments = structuredClone(sub.attachments || []);
  const answer = structuredClone(sub.answer || {});
  const hasQuestions = post.questions?.length > 0;
  // The student's own copy of a "make a copy for each student" document is part of their work, like any file they add.
  const myCopies = post.attachments.filter(item => item.type === "drive" && item.copies?.[sub.studentId] && !attachments.some(a => a.itemId === item.copies[sub.studentId]))
    .map(item => ({ type: "drive", itemId: item.copies[sub.studentId], name: t("yourCopyOf", { name: item.name }), mime: item.mime || "" }));
  if (myCopies.length && editable && !hasQuestions) {
    attachments.unshift(...myCopies);
    api.put(`/classes/${cls.id}/posts/${post.id}/submission`, { attachments }).catch(() => {});
  }
  const docHref = attachment => `#/c/${cls.id}/p/${post.id}/doc/${attachment.itemId}`;
  box.innerHTML = `<section class="mu-glass cr-panel cr-your-work" aria-labelledby="ywTitle">
    <div class="cr-panel-head"><h2 class="mu-h-title" id="ywTitle">${icon("work")}${esc(t("yourWork"))}</h2>${statusBadge(sub.status)}</div>
    ${returned && sub.grade !== null && sub.grade !== undefined ? `<p class="cr-grade">${esc(t("gradeOf", { grade: formatNumber(sub.grade), points: post.points ?? "" }))}</p>` : ""}
    ${returned && sub.feedback ? `<div class="mu-alert" role="note">${icon("rate_review")}<div class="mu-alert-body"><span class="mu-alert-title">${esc(t("feedback"))}</span><span>${esc(sub.feedback)}</span></div></div>` : ""}
    ${returned && post.rubric && sub.rubricScores ? `<div class="cr-rubric-result">${post.rubric.map(c => { const level = c.levels.find(l => l.id === sub.rubricScores[c.id]); return `<div class="mu-row"><div class="mu-row-info"><span class="mu-row-title">${esc(c.title)}</span><span class="mu-row-subtitle">${esc(level ? `${level.title} · ${t("pointsShort", { count: level.points })}` : t("notScored"))}</span></div></div>`; }).join("")}</div>` : ""}
    ${sub.turnedInAt ? `<p class="mu-muted">${esc(t(sub.late ? "turnedInLateOn" : "turnedInOn", { date: formatDateTime(sub.turnedInAt) }))}</p>` : ""}
    ${hasQuestions ? `<form class="cr-answer-form" novalidate>${post.questions.map(q => answerField(q, answer[q.id], !editable, data.revealAnswers)).join("")}</form>` : ""}
    <div id="crWorkAttachments"></div>
    <div class="cr-work-actions">${actionButtons(post, sub, attachments, hasQuestions)}</div>
    ${post.options?.acceptLate === false && post.dueAt && Date.now() > post.dueAt && !turnedIn && !returned ? `<p class="mu-muted">${esc(t("closedToSubmissions"))}</p>` : ""}
  </section>
  <section class="mu-glass cr-panel" aria-labelledby="pcTitle"><h2 class="mu-h-title" id="pcTitle">${icon("lock_person")}${esc(t("privateComments"))}</h2><div id="crPrivate"></div></section>`;
  const attachBox = box.querySelector("#crWorkAttachments");
  if (editable && !hasQuestions) {
    attachBox.append(attachmentPicker(attachments, async list => {
      try { await api.put(`/classes/${cls.id}/posts/${post.id}/submission`, { attachments: list }); refreshActions(); }
      catch (error) { toast.error(errorText(error, t("errUpload"))); }
    }, { folder: () => ensureClassFolder(cls.name), context: { classId: cls.id, postId: post.id, title: `${post.title} · ${state.account.name}` },
      onOpen: attachment => { if (opensInClassroom(attachment)) navigate(docHref(attachment)); } }).node);
  } else if (attachments.length) attachBox.innerHTML = attachmentsHtml(attachments, { classId: cls.id, postId: post.id });
  const form = box.querySelector(".cr-answer-form");
  const collect = () => {
    if (!form) return undefined;
    const out = {};
    for (const q of post.questions) {
      if (q.type === "choice") { const checked = form.querySelector(`input[name="q-${q.id}"]:checked`); if (checked) out[q.id] = Number(checked.value); }
      else if (q.type === "checkbox") { const values = [...form.querySelectorAll(`input[name="q-${q.id}"]:checked`)].map(i => Number(i.value)); if (values.length) out[q.id] = values; }
      else { const text = form.querySelector(`[name="q-${q.id}"]`).value.trim(); if (text) out[q.id] = text; }
    }
    return out;
  };
  let saveTimer = null;
  form?.addEventListener("input", () => {
    if (!editable) return;
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => api.put(`/classes/${cls.id}/posts/${post.id}/submission`, { answer: collect() }).catch(() => toast.error(t("errSaveAnswer"))), 900);
  });
  function refreshActions() {
    box.querySelector(".cr-work-actions").innerHTML = actionButtons(post, sub, attachments, hasQuestions);
    bindActions();
  }
  function bindActions() {
    box.querySelector("[data-turn-in]")?.addEventListener("click", event => busy(event.currentTarget, async () => {
      const ok = await confirmDialog({ title: t("turnInTitle"), message: attachments.length || hasQuestions ? t("turnInText", { count: attachments.length }) : t("markDoneText"), confirm: t(attachments.length || hasQuestions ? "turnIn" : "markAsDone"), iconName: "assignment_turned_in" });
      if (!ok) return;
      clearTimeout(saveTimer);
      try {
        await api.post(`/classes/${cls.id}/posts/${post.id}/submission/turn-in`, hasQuestions ? { answer: collect() } : {});
        // Teachers need access to the student's own files in Drive to review them (copies of the teacher's document are already theirs).
        const copies = new Set(post.attachments.flatMap(item => Object.values(item.copies || {})));
        const failed = await shareWorkWithTeachers(cls.id, attachments.filter(a => a.type === "drive" && !copies.has(a.itemId)));
        if (failed.some(f => f.code === "lockedNotShareable")) toast.warning(t("lockedNotShared"), { icon: "lock" });
        toast.success(t("assignmentTurnedIn"), { icon: "assignment_turned_in" });
        renderPostView(box.closest("#crTabBody"), cls, post.id);
      } catch (error) { toast.error(errorText(error, t("errSubmit"))); }
    }));
    box.querySelector("[data-unsubmit]")?.addEventListener("click", event => busy(event.currentTarget, async () => {
      if (!(await confirmDialog({ title: t("unsubmitTitle"), message: t("unsubmitText"), confirm: t("unsubmit"), iconName: "undo" }))) return;
      try { await api.post(`/classes/${cls.id}/posts/${post.id}/submission/unsubmit`); toast.success(t("assignmentUnsubmitted"), { icon: "undo" }); renderPostView(box.closest("#crTabBody"), cls, post.id); }
      catch (error) { toast.error(errorText(error, t("errUnsubmit"))); }
    }));
  }
  bindActions();
  renderPrivate(box.querySelector("#crPrivate"), cls, post, sub.studentId, data.privateComments);
}
function actionButtons(post, sub, attachments, hasQuestions) {
  if (sub.state === "turned_in") return post.options?.allowUnsubmit === false ? `<p class="mu-muted">${esc(t("unsubmitDisabled"))}</p>` : `<button type="button" class="mu-btn mu-btn-block" data-unsubmit>${icon("undo")}${esc(t("unsubmit"))}</button>`;
  const closed = post.options?.acceptLate === false && post.dueAt && Date.now() > post.dueAt;
  if (closed) return "";
  const label = attachments.length || hasQuestions ? (sub.state === "returned" ? "resubmit" : "turnIn") : "markAsDone";
  return `<button type="button" class="mu-btn mu-btn-primary mu-btn-block" data-turn-in>${icon("assignment_turned_in")}${esc(t(label))}</button>`;
}
function answerField(q, value, readOnly, reveal) {
  const dis = readOnly ? " disabled" : "";
  const correctMark = i => (reveal && q.correct?.includes(i) ? ` ${icon("check_circle", "cr-correct")}` : "");
  let control;
  if (q.type === "choice") control = q.choices.map((c, i) => `<label class="mu-radio cr-choice"><input type="radio" name="q-${esc(q.id)}" value="${i}"${value === i ? " checked" : ""}${dis}><span>${esc(c)}${correctMark(i)}</span></label>`).join("");
  else if (q.type === "checkbox") control = q.choices.map((c, i) => `<label class="mu-check cr-choice"><input type="checkbox" name="q-${esc(q.id)}" value="${i}"${(value || []).includes(i) ? " checked" : ""}${dis}><span>${esc(c)}${correctMark(i)}</span></label>`).join("");
  else control = `<textarea class="mu-textarea" name="q-${esc(q.id)}" rows="3" maxlength="20000" aria-label="${esc(q.prompt)}"${dis}>${esc(value || "")}</textarea>${reveal && q.accepted?.length ? `<span class="mu-field-help">${esc(t("acceptedAnswers", { answers: q.accepted.join(", ") }))}</span>` : ""}`;
  return `<fieldset class="cr-question-field"><legend>${esc(q.prompt)}${q.points ? ` <span class="mu-muted">${esc(t("pointsCount", { count: q.points }))}</span>` : ""}</legend>${control}</fieldset>`;
}
function renderPrivate(box, cls, post, studentId, comments) {
  box.innerHTML = `<div class="mu-comments">${comments.length ? comments.map(c => `<div class="mu-comment">${avatar(c.author.name)}<div class="mu-comment-bubble"><div class="mu-comment-meta"><span>${esc(c.author.name)}</span><span class="mu-muted">${esc(relativeTime(c.createdAt))}</span></div><p>${esc(c.body)}</p></div></div>`).join("") : `<p class="mu-muted">${esc(t("privateCommentsEmpty"))}</p>`}</div>
    ${cls.archived || cls.permissions.admin ? "" : `<form class="cr-comment-form"><label class="mu-visually-hidden" for="pc-${esc(studentId)}">${esc(t("addPrivateComment"))}</label><input class="mu-input" id="pc-${esc(studentId)}" name="body" maxlength="5000" placeholder="${esc(t("addPrivateComment"))}" autocomplete="off"><button type="submit" class="mu-icon-btn mu-icon-btn-primary" aria-label="${esc(t("post"))}">${icon("send")}</button></form>`}`;
  box.querySelector("form")?.addEventListener("submit", event => {
    event.preventDefault();
    const form = event.currentTarget;
    const text = form.body.value.trim();
    if (!text) return;
    busy(form.querySelector("button"), async () => {
      try {
        const result = await api.post(`/classes/${cls.id}/posts/${post.id}/submissions/${studentId}/private-comments`, { body: text });
        comments.push(result.comment);
        renderPrivate(box, cls, post, studentId, comments);
        box.querySelector("input")?.focus();
      } catch (error) { toast.error(errorText(error, t("errComment"))); }
    });
  });
}

/* ------------------------------------------------------------ teacher: student work */
async function renderStudentWork(body, cls, postId) {
  body.innerHTML = loading(4);
  let post, subs;
  try {
    [post, subs] = await Promise.all([api.get(`/classes/${cls.id}/posts/${postId}`).then(d => d.post), api.get(`/classes/${cls.id}/posts/${postId}/submissions`).then(d => d.submissions)]);
  } catch (error) { body.innerHTML = ""; errorState(body, errorText(error, t("errLoadWork")), () => renderStudentWork(body, cls, postId)); return; }
  const filter = sessionStorage.getItem("cr-work-filter") || "";
  const canGrade = cls.permissions.manage && GRADED.has(post.kind);
  body.innerHTML = `<a class="mu-btn mu-btn-ghost cr-back" href="#/c/${esc(cls.id)}/classwork">${icon("arrow_back")}${esc(t("backToClasswork"))}</a>
    <nav class="mu-tabs" role="tablist"><a role="tab" class="cr-tab" href="#/c/${esc(cls.id)}/p/${esc(post.id)}" aria-selected="false">${esc(t("instructions"))}</a><a role="tab" class="cr-tab" href="#/c/${esc(cls.id)}/p/${esc(post.id)}/work" aria-selected="true">${esc(t("studentWork"))}</a></nav>
    <h1 class="mu-h-section">${esc(post.title)}</h1><p class="mu-muted">${esc([post.points ? t("outOf", { points: post.points }) : t("ungraded"), dueText(post.dueAt)].join(" · "))}</p>
    <div class="cr-toolbar">
      ${cls.permissions.manage ? `<button type="button" class="mu-btn mu-btn-primary" data-return disabled>${icon("assignment_return")}${esc(t("return"))}</button>` : ""}
      <div class="mu-field cr-inline-field"><label class="mu-field-label" for="wFilter">${esc(t("show"))}</label><select class="mu-select" id="wFilter"><option value="">${esc(t("allStudents"))}</option>${["turned_in", "late", "assigned", "missing", "returned", "graded"].map(s => `<option value="${s}"${s === filter ? " selected" : ""}>${esc(t("status_" + s))}</option>`).join("")}</select></div>
      <button type="button" class="mu-btn" data-email-missing>${icon("mail")}${esc(t("emailNotTurnedIn"))}</button>
    </div>
    <div class="mu-table-wrap"><table class="mu-table cr-work-table"><thead><tr>${cls.permissions.manage ? `<th scope="col"><label class="mu-check"><input type="checkbox" data-all aria-label="${esc(t("selectAll"))}"><span></span></label></th>` : ""}<th scope="col">${esc(t("student"))}</th><th scope="col">${esc(t("status"))}</th>${canGrade ? `<th scope="col">${esc(t("grade"))}</th>` : ""}<th scope="col">${esc(t("work"))}</th></tr></thead><tbody></tbody></table></div>`;
  enhance(body);
  const tbody = body.querySelector("tbody");
  const returnButton = body.querySelector("[data-return]");
  const draw = () => {
    const f = body.querySelector("#wFilter").value;
    sessionStorage.setItem("cr-work-filter", f);
    const rows = subs.filter(s => !f || s.status === f);
    tbody.innerHTML = rows.length ? rows.map(s => `<tr>
      ${cls.permissions.manage ? `<td><label class="mu-check"><input type="checkbox" data-pick="${esc(s.studentId)}" aria-label="${esc(t("selectName", { name: s.student }))}"><span></span></label></td>` : ""}
      <th scope="row"><a href="#/c/${esc(cls.id)}/p/${esc(post.id)}/work/${esc(s.studentId)}">${esc(s.student)}</a></th>
      <td>${statusBadge(s.status)}${s.turnedInAt ? `<span class="cr-th-sub">${esc(formatDateTime(s.turnedInAt))}</span>` : ""}</td>
      ${canGrade ? `<td><label class="cr-grade-input"><input class="mu-input" type="number" min="0" step="0.5" inputmode="decimal" data-grade="${esc(s.studentId)}" value="${esc(s.grade ?? s.draftGrade ?? "")}" aria-label="${esc(t("gradeFor", { name: s.student }))}"${s.state === "returned" ? ` data-returned="1"` : ""}><span class="mu-muted">/ ${esc(post.points ?? "—")}</span></label>${s.grade === null && s.draftGrade !== null ? `<span class="cr-th-sub">${esc(t("draft"))}</span>` : ""}</td>` : ""}
      <td>${s.attachments.length ? s.attachments.map(a => { const href = attachmentHref(a, { classId: cls.id, postId: post.id }); return `<a class="cr-inline-attachment" href="${esc(href)}"${linkTarget(href)}>${icon(attachmentIcon(a))}<span>${esc(a.name)}</span></a>`; }).join("") : `<span class="mu-muted">${esc(t("noAttachments"))}</span>`}</td></tr>`).join("")
      : `<tr><td colspan="5">${empty("group", t("noStudentsMatch"))}</td></tr>`;
    tbody.querySelectorAll("[data-pick]").forEach(box => box.addEventListener("change", sync));
    tbody.querySelectorAll("[data-grade]").forEach(input => input.addEventListener("change", () => saveGrade(input)));
    sync();
  };
  const picked = () => [...tbody.querySelectorAll("[data-pick]:checked")].map(i => i.dataset.pick);
  function sync() { if (returnButton) { const n = picked().length; returnButton.disabled = !n; returnButton.lastChild.textContent = n ? t("returnCount", { count: n }) : t("return"); } }
  async function saveGrade(input) {
    const value = input.value === "" ? null : Number(input.value);
    if (value !== null && (!Number.isFinite(value) || value < 0)) { input.setAttribute("aria-invalid", "true"); toast.error(t("errInvalidGrade")); return; }
    input.removeAttribute("aria-invalid");
    try {
      await api.patch(`/classes/${cls.id}/posts/${post.id}/submissions/${input.dataset.grade}`, input.dataset.returned ? { grade: value } : { draftGrade: value });
      const s = subs.find(item => item.studentId === input.dataset.grade);
      if (input.dataset.returned) s.grade = value; else s.draftGrade = value;
      toast.success(t("gradesUpdated"), { icon: "grading" });
    } catch (error) { toast.error(errorText(error, t("errGrade"))); }
  }
  body.querySelector("[data-all]")?.addEventListener("change", event => { tbody.querySelectorAll("[data-pick]").forEach(box => { box.checked = event.target.checked; }); sync(); });
  body.querySelector("#wFilter").addEventListener("change", draw);
  returnButton?.addEventListener("click", () => busy(returnButton, async () => {
    const ids = picked();
    const ungraded = canGrade ? subs.filter(s => ids.includes(s.studentId) && s.draftGrade === null && s.grade === null).length : 0;
    if (!(await confirmDialog({ title: t("returnTitle", { count: ids.length }), message: ungraded ? t("returnUngraded", { count: ungraded }) : t("returnText"), confirm: t("return"), iconName: "assignment_return" }))) return;
    try { await api.post(`/classes/${cls.id}/posts/${post.id}/return`, { studentIds: ids }); toast.success(t("assignmentReturned"), { icon: "assignment_return" }); renderStudentWork(body, cls, postId); }
    catch (error) { toast.error(errorText(error, t("errReturn"))); }
  }));
  body.querySelector("[data-email-missing]").addEventListener("click", () => {
    const missing = subs.filter(s => ["assigned", "missing"].includes(s.status) && s.email).map(s => s.email);
    if (!missing.length) { toast.info(t("everyoneTurnedIn")); return; }
    window.open(mailDraft({ to: missing, subject: `${cls.name}: ${post.title}`, body: t("reminderEmailBody", { title: post.title, due: dueText(post.dueAt), link: location.origin + location.pathname + `#/c/${cls.id}/p/${post.id}` }) }), "_blank", "noopener");
  });
  draw();
}

/* ------------------------------------------------------------ teacher: grade one student */
async function renderGrading(body, cls, postId, studentId) {
  body.innerHTML = loading(4);
  let post, detail, list;
  try {
    [post, detail, list] = await Promise.all([
      api.get(`/classes/${cls.id}/posts/${postId}`).then(d => d.post),
      api.get(`/classes/${cls.id}/posts/${postId}/submissions/${studentId}`),
      api.get(`/classes/${cls.id}/posts/${postId}/submissions`).then(d => d.submissions),
    ]);
  } catch (error) { body.innerHTML = ""; errorState(body, errorText(error, t("errLoadWork")), () => renderGrading(body, cls, postId, studentId)); return; }
  const sub = detail.submission;
  const index = list.findIndex(s => s.studentId === studentId);
  const prev = list[index - 1], next = list[index + 1];
  const canGrade = cls.permissions.manage && GRADED.has(post.kind);
  const scores = { ...(sub.rubricScores || {}) };
  body.innerHTML = `<a class="mu-btn mu-btn-ghost cr-back" href="#/c/${esc(cls.id)}/p/${esc(post.id)}/work">${icon("arrow_back")}${esc(t("allStudentWork"))}</a>
    <div class="cr-grading-head"><div>${avatar(sub.student)}<h1 class="mu-h-section">${esc(sub.student)}</h1></div><div>${statusBadge(sub.status)}
      <a class="mu-icon-btn${prev ? "" : " is-disabled"}" ${prev ? `href="#/c/${esc(cls.id)}/p/${esc(post.id)}/work/${esc(prev.studentId)}"` : 'aria-disabled="true"'} aria-label="${esc(t("previousStudent"))}">${icon("chevron_left")}</a>
      <a class="mu-icon-btn${next ? "" : " is-disabled"}" ${next ? `href="#/c/${esc(cls.id)}/p/${esc(post.id)}/work/${esc(next.studentId)}"` : 'aria-disabled="true"'} aria-label="${esc(t("nextStudent"))}">${icon("chevron_right")}</a></div></div>
    <p class="mu-muted">${esc(post.title)}${sub.turnedInAt ? " · " + esc(t(sub.late ? "turnedInLateOn" : "turnedInOn", { date: formatDateTime(sub.turnedInAt) })) : ""}</p>
    <div class="cr-post-layout">
      <section class="mu-glass cr-post-main"><h2 class="mu-h-title">${icon("work")}${esc(t("work"))}</h2>
        ${sub.attachments.length ? attachmentsHtml(sub.attachments, { classId: cls.id, postId: post.id }) : `<p class="mu-muted">${esc(t("noAttachments"))}</p>`}
        ${post.questions?.length ? `<div class="cr-answers">${post.questions.map(q => { const a = sub.answer?.[q.id]; const right = q.type === "choice" ? a === q.correct?.[0] : q.type === "checkbox" ? JSON.stringify([...(a || [])].sort()) === JSON.stringify([...(q.correct || [])].sort()) : q.accepted?.length ? q.accepted.map(x => x.toLowerCase()).includes(String(a || "").trim().toLowerCase()) : null; return `<div class="mu-row"><span class="mu-icon-circle${right === false ? " mu-icon-circle-danger" : ""}">${icon(right === null ? "help" : right ? "check" : "close")}</span><div class="mu-row-info"><span class="mu-row-title">${esc(q.prompt)}</span><span class="mu-row-subtitle">${esc(formatAnswer(q, a))}</span></div></div>`; }).join("")}${sub.autoScore !== null && sub.autoScore !== undefined ? `<p class="mu-muted">${esc(t("autoScore", { score: formatNumber(sub.autoScore), points: post.points ?? "" }))}</p>` : ""}</div>` : ""}
      </section>
      <aside class="cr-post-side">
        ${canGrade ? `<section class="mu-glass cr-panel"><h2 class="mu-h-title">${icon("grading")}${esc(t("grade"))}</h2>
          ${post.rubric ? `<div class="cr-rubric-score">${post.rubric.map(c => `<div class="mu-field"><label class="mu-field-label" for="rb-${esc(c.id)}">${esc(c.title)}</label><select class="mu-select" id="rb-${esc(c.id)}" data-criterion="${esc(c.id)}"><option value="">${esc(t("notScored"))}</option>${c.levels.map(l => `<option value="${esc(l.id)}"${scores[c.id] === l.id ? " selected" : ""}>${esc(`${l.title} · ${t("pointsShort", { count: l.points })}`)}</option>`).join("")}</select></div>`).join("")}</div>` : ""}
          <label class="mu-field"><span class="mu-field-label">${esc(sub.state === "returned" ? t("grade") : t("draftGrade"))}</span><span class="cr-grade-input"><input class="mu-input" type="number" min="0" step="0.5" inputmode="decimal" data-grade value="${esc((sub.state === "returned" ? sub.grade : sub.draftGrade) ?? "")}"><span class="mu-muted">/ ${esc(post.points ?? "—")}</span></span></label>
          <label class="mu-field"><span class="mu-field-label">${esc(t("feedback"))}</span><textarea class="mu-textarea" data-feedback rows="4" maxlength="10000">${esc(sub.feedback || "")}</textarea><span class="mu-field-help">${esc(t("feedbackHelp"))}</span></label>
          <div class="cr-page-actions"><button type="button" class="mu-btn" data-save>${icon("save")}${esc(t("save"))}</button>${sub.state !== "returned" || sub.status === "turned_in" ? `<button type="button" class="mu-btn mu-btn-primary" data-return>${icon("assignment_return")}${esc(t("return"))}</button>` : ""}</div></section>`
          : cls.permissions.manage && sub.state !== "returned" ? `<section class="mu-glass cr-panel"><button type="button" class="mu-btn mu-btn-primary mu-btn-block" data-return>${icon("assignment_return")}${esc(t("return"))}</button></section>` : ""}
        <section class="mu-glass cr-panel"><h2 class="mu-h-title">${icon("lock_person")}${esc(t("privateComments"))}</h2><div id="crPrivate"></div></section>
      </aside></div>`;
  enhance(body);
  renderPrivate(body.querySelector("#crPrivate"), cls, post, studentId, detail.privateComments);
  body.querySelectorAll("[data-criterion]").forEach(select => select.addEventListener("change", () => { if (select.value) scores[select.dataset.criterion] = select.value; else delete scores[select.dataset.criterion]; }));
  const save = async () => {
    const raw = body.querySelector("[data-grade]")?.value ?? "";
    const value = raw === "" ? null : Number(raw);
    if (value !== null && (!Number.isFinite(value) || value < 0)) { toast.error(t("errInvalidGrade")); return false; }
    const payload = { feedback: body.querySelector("[data-feedback]")?.value ?? "" };
    if (post.rubric && Object.keys(scores).length) payload.rubricScores = scores;
    // An empty grade with rubric scores lets the server calculate the grade from the rubric.
    const fromRubric = value === null && post.rubric && Object.keys(scores).length === post.rubric.length;
    if (canGrade && !fromRubric) payload[sub.state === "returned" ? "grade" : "draftGrade"] = value;
    try {
      const result = await api.patch(`/classes/${cls.id}/posts/${post.id}/submissions/${studentId}`, payload);
      if (raw === "" && result.submission.draftGrade !== null && sub.state !== "returned") body.querySelector("[data-grade]").value = result.submission.draftGrade;
      toast.success(t("gradesUpdated"), { icon: "grading" });
      return true;
    } catch (error) { toast.error(errorText(error, t("errGrade"))); return false; }
  };
  body.querySelector("[data-save]")?.addEventListener("click", event => busy(event.currentTarget, save));
  body.querySelector("[data-return]")?.addEventListener("click", event => busy(event.currentTarget, async () => {
    if (canGrade && !(await save())) return;
    try {
      await api.post(`/classes/${cls.id}/posts/${post.id}/return`, { studentIds: [studentId] });
      toast.success(t("assignmentReturned"), { icon: "assignment_return" });
      navigate(next ? `#/c/${cls.id}/p/${post.id}/work/${next.studentId}` : `#/c/${cls.id}/p/${post.id}/work`);
    } catch (error) { toast.error(errorText(error, t("errReturn"))); }
  }));
}

/* ------------------------------------------------------------ editor */
export async function renderEditor(body, cls, postId, newKind) {
  if (!cls.permissions.manage) { body.innerHTML = empty("lock", t("errForbidden")); return; }
  body.innerHTML = loading(4);
  let post = null, people;
  try {
    [post, people] = await Promise.all([postId ? api.get(`/classes/${cls.id}/posts/${postId}`).then(d => d.post) : null, api.get(`/classes/${cls.id}/people`)]);
  } catch (error) { body.innerHTML = ""; errorState(body, errorText(error, t("errLoadPost")), () => renderEditor(body, cls, postId, newKind)); return; }
  const kind = post?.kind || newKind;
  if (!WORK.has(kind) && kind !== "material") { body.innerHTML = empty("error", t("errNotFound")); return; }
  const published = post?.status === "published";
  const attachments = structuredClone(post?.attachments || []);
  const rubric = structuredClone(post?.rubric || []);
  const questions = structuredClone(post?.questions || (kind === "question" ? [{ id: rid(), type: "short", prompt: "", points: 0, accepted: [] }] : kind === "quiz" ? [{ id: rid(), type: "choice", prompt: "", choices: ["", ""], correct: [], points: 1 }] : []));
  const options = { allowUnsubmit: true, acceptLate: true, studentsSeeAnswers: false, studentsReply: false, ...(post?.options || {}) };
  const assigned = post?.assignees?.mode === "some" ? new Set(post.assignees.students) : null;
  const editor = richEditor(post?.body || "", { label: t("instructions"), placeholder: t("instructionsPlaceholder") });
  body.innerHTML = `<form class="cr-editor-page" novalidate>
    <div class="cr-editor-head"><a class="mu-icon-btn" href="${post ? `#/c/${esc(cls.id)}/p/${esc(post.id)}` : `#/c/${esc(cls.id)}/classwork`}" aria-label="${esc(t("close"))}">${icon("close")}</a>
      <h1 class="mu-h-section">${icon(KIND_ICONS[kind])}${esc(t(post ? "editKind" : "newKind", { kind: t("kind_" + kind) }))}</h1>
      <div class="cr-page-actions">${published ? "" : `<button type="button" class="mu-btn" data-draft>${esc(t("saveDraft"))}</button><button type="button" class="mu-btn" data-schedule>${icon("schedule_send")}${esc(t("schedule"))}</button>`}<button type="submit" class="mu-btn mu-btn-primary">${esc(t(published ? "save" : "assign"))}</button></div></div>
    <div class="cr-editor-layout">
      <div class="cr-editor-main">
        <section class="mu-glass cr-settings-group"><label class="mu-field"><span class="mu-field-label">${esc(t("title"))}</span><input class="mu-input" name="title" maxlength="300" required value="${esc(post?.title || "")}"></label>
          <div class="mu-field"><span class="mu-field-label">${esc(t("instructionsOptional"))}</span><div id="crEditor"></div></div>
          <div class="mu-field"><span class="mu-field-label">${esc(t("attachments"))}</span><div id="crEditorAttachments"></div></div></section>
        ${kind === "quiz" || kind === "question" ? `<section class="mu-glass cr-settings-group"><h2 class="mu-h-title">${icon("quiz")}${esc(t(kind === "quiz" ? "questions" : "question"))}</h2><div id="crQuestions"></div>${kind === "quiz" ? `<button type="button" class="mu-btn" data-add-question>${icon("add")}${esc(t("addQuestion"))}</button>` : ""}</section>` : ""}
        ${WORK.has(kind) ? `<section class="mu-glass cr-settings-group"><h2 class="mu-h-title">${icon("rubric")}${esc(t("rubric"))}</h2><p class="mu-muted">${esc(t("rubricText"))}</p><div id="crRubric"></div><button type="button" class="mu-btn" data-add-criterion>${icon("add")}${esc(t("addCriterion"))}</button></section>` : ""}
      </div>
      <aside class="cr-editor-side mu-glass cr-settings-group">
        <div class="mu-field"><span class="mu-field-label">${esc(t("assignTo"))}</span><div class="mu-segmented" role="group" aria-label="${esc(t("assignTo"))}"><button type="button" data-assign="all" aria-pressed="${!assigned}">${esc(t("allStudents"))}</button><button type="button" data-assign="some" aria-pressed="${Boolean(assigned)}">${esc(t("someStudents"))}</button></div>
          <div class="cr-student-picks" data-student-picks${assigned ? "" : " hidden"}>${people.students.length ? people.students.map(s => `<label class="mu-check cr-check"><input type="checkbox" value="${esc(s.id)}"${assigned?.has(s.id) ? " checked" : ""}><span>${esc(s.name)}</span></label>`).join("") : `<p class="mu-muted">${esc(t("noStudents"))}</p>`}</div></div>
        ${GRADED.has(kind) ? `<label class="mu-field"><span class="mu-field-label">${esc(t("points"))}</span><input class="mu-input" name="points" type="number" min="0" max="10000" step="0.5" value="${esc(post ? post.points ?? "" : kind === "quiz" ? "" : 100)}" placeholder="${esc(t("ungraded"))}"><span class="mu-field-help">${esc(kind === "quiz" ? t("quizPointsHelp") : t("pointsHelp"))}</span></label>` : ""}
        ${WORK.has(kind) ? `<div class="mu-field"><span class="mu-field-label" id="edDue">${esc(t("due"))}</span><button type="button" class="mu-picker-field" data-mu-picker="datetime" data-due data-clearable aria-labelledby="edDue" data-value="${esc(post?.dueAt ? toLocalInput(post.dueAt) : "")}" data-placeholder="${esc(t("noDueDate"))}"></button></div>` : ""}
        <div class="mu-field"><label class="mu-field-label" for="edTopic">${esc(t("topic"))}</label><select class="mu-select" id="edTopic" name="topicId"><option value="">${esc(t("noTopic"))}</option>${cls.topics.map(tp => `<option value="${esc(tp.id)}"${post?.topicId === tp.id ? " selected" : ""}>${esc(tp.name)}</option>`).join("")}</select></div>
        ${GRADED.has(kind) && cls.categories.length ? `<div class="mu-field"><label class="mu-field-label" for="edCat">${esc(t("gradeCategory"))}</label><select class="mu-select" id="edCat" name="categoryId"><option value="">${esc(t("noCategory"))}</option>${cls.categories.map(c => `<option value="${esc(c.id)}"${post?.categoryId === c.id ? " selected" : ""}>${esc(c.name)}</option>`).join("")}</select></div>` : ""}
        ${WORK.has(kind) ? `<div class="mu-row"><div class="mu-row-info"><span class="mu-row-title">${esc(t("allowUnsubmit"))}</span></div><label class="mu-switch"><input type="checkbox" name="allowUnsubmit"${options.allowUnsubmit ? " checked" : ""} aria-label="${esc(t("allowUnsubmit"))}"><span class="mu-switch-track"></span></label></div>
          <div class="mu-row"><div class="mu-row-info"><span class="mu-row-title">${esc(t("acceptLate"))}</span></div><label class="mu-switch"><input type="checkbox" name="acceptLate"${options.acceptLate ? " checked" : ""} aria-label="${esc(t("acceptLate"))}"><span class="mu-switch-track"></span></label></div>` : ""}
        ${kind === "question" ? `<div class="mu-row"><div class="mu-row-info"><span class="mu-row-title">${esc(t("studentsSeeAnswers"))}</span></div><label class="mu-switch"><input type="checkbox" name="studentsSeeAnswers"${options.studentsSeeAnswers ? " checked" : ""} aria-label="${esc(t("studentsSeeAnswers"))}"><span class="mu-switch-track"></span></label></div>` : ""}
        ${!published ? `<div class="mu-row"><div class="mu-row-info"><span class="mu-row-title">${esc(t("emailStudentsAfter"))}</span></div><label class="mu-switch"><input type="checkbox" name="emailAfter" aria-label="${esc(t("emailStudentsAfter"))}"><span class="mu-switch-track"></span></label></div>` : ""}
      </aside></div></form>`;
  enhance(body);
  const form = body.querySelector("form");
  body.querySelector("#crEditor").append(editor.node);
  body.querySelector("#crEditorAttachments").append(attachmentPicker(attachments, () => {}, { folder: () => ensureClassFolder(cls.name), allowCopies: WORK.has(kind), context: { title: form.title.value } }).node);
  body.querySelectorAll("[data-assign]").forEach(button => button.addEventListener("click", () => {
    body.querySelectorAll("[data-assign]").forEach(b => b.setAttribute("aria-pressed", String(b === button)));
    body.querySelector("[data-student-picks]").hidden = button.dataset.assign !== "some";
  }));
  // Questions builder
  const qBox = body.querySelector("#crQuestions");
  const drawQuestions = () => {
    if (!qBox) return;
    qBox.replaceChildren(...questions.map((q, qi) => {
      const card = el("div", { class: "mu-glass cr-question-edit" });
      const typeOptions = (kind === "question" ? ["short", "choice"] : ["choice", "checkbox", "short"]).map(type => `<option value="${type}"${q.type === type ? " selected" : ""}>${esc(t("qtype_" + type))}</option>`).join("");
      card.innerHTML = `<div class="cr-form-row"><label class="mu-field cr-grow"><span class="mu-field-label">${esc(kind === "quiz" ? t("questionNumber", { number: qi + 1 }) : t("question"))}</span><input class="mu-input" data-prompt maxlength="2000" value="${esc(q.prompt)}"></label>
        <div class="mu-field"><label class="mu-field-label" for="qt-${q.id}">${esc(t("questionType"))}</label><select class="mu-select" id="qt-${q.id}" data-type>${typeOptions}</select></div>
        ${kind === "quiz" ? `<label class="mu-field cr-weight"><span class="mu-field-label">${esc(t("points"))}</span><input class="mu-input" data-qpoints type="number" min="0" step="0.5" value="${esc(q.points)}"></label>` : ""}
        ${kind === "quiz" && questions.length > 1 ? `<button type="button" class="mu-icon-btn mu-icon-btn-soft" data-remove-q aria-label="${esc(t("removeQuestion"))}">${icon("delete")}</button>` : ""}</div>
        <div data-choices></div>`;
      const choices = card.querySelector("[data-choices]");
      const drawChoices = () => {
        if (q.type === "short") {
          choices.innerHTML = `<label class="mu-field"><span class="mu-field-label">${esc(t("acceptedAnswersLabel"))}</span><input class="mu-input" data-accepted value="${esc((q.accepted || []).join(", "))}" placeholder="${esc(t("acceptedAnswersHelp"))}"><span class="mu-field-help">${esc(t("acceptedAnswersHelp"))}</span></label>`;
          choices.querySelector("[data-accepted]").addEventListener("input", e => { q.accepted = e.target.value.split(",").map(s => s.trim()).filter(Boolean); });
          return;
        }
        q.choices = q.choices?.length ? q.choices : ["", ""];
        q.correct = q.correct || [];
        choices.innerHTML = `<p class="mu-field-label">${esc(t("choicesHelp"))}</p>` + q.choices.map((c, ci) => `<div class="cr-form-row cr-choice-edit"><label class="${q.type === "choice" ? "mu-radio" : "mu-check"}"><input type="${q.type === "choice" ? "radio" : "checkbox"}" name="correct-${q.id}" data-correct="${ci}"${q.correct.includes(ci) ? " checked" : ""} aria-label="${esc(t("markCorrect", { number: ci + 1 }))}"><span></span></label><input class="mu-input cr-grow" data-choice="${ci}" maxlength="500" value="${esc(c)}" aria-label="${esc(t("choiceNumber", { number: ci + 1 }))}">${q.choices.length > 2 ? `<button type="button" class="mu-icon-btn mu-icon-btn-soft" data-remove-choice="${ci}" aria-label="${esc(t("removeChoice", { number: ci + 1 }))}">${icon("close")}</button>` : ""}</div>`).join("") + `<button type="button" class="mu-btn" data-add-choice>${icon("add")}${esc(t("addChoice"))}</button>`;
        choices.querySelectorAll("[data-choice]").forEach(input => input.addEventListener("input", e => { q.choices[Number(e.target.dataset.choice)] = e.target.value; }));
        choices.querySelectorAll("[data-correct]").forEach(input => input.addEventListener("change", () => { q.correct = [...choices.querySelectorAll("[data-correct]:checked")].map(i => Number(i.dataset.correct)); }));
        choices.querySelectorAll("[data-remove-choice]").forEach(b => b.addEventListener("click", () => { const i = Number(b.dataset.removeChoice); q.choices.splice(i, 1); q.correct = q.correct.filter(x => x !== i).map(x => (x > i ? x - 1 : x)); drawChoices(); }));
        choices.querySelector("[data-add-choice]").addEventListener("click", () => { q.choices.push(""); drawChoices(); choices.querySelector(`[data-choice="${q.choices.length - 1}"]`)?.focus(); });
      };
      card.querySelector("[data-prompt]").addEventListener("input", e => { q.prompt = e.target.value; });
      card.querySelector("[data-type]").addEventListener("change", e => { q.type = e.target.value; if (q.type === "choice") q.correct = (q.correct || []).slice(0, 1); drawChoices(); });
      card.querySelector("[data-qpoints]")?.addEventListener("input", e => { q.points = Number(e.target.value) || 0; });
      card.querySelector("[data-remove-q]")?.addEventListener("click", () => { questions.splice(qi, 1); drawQuestions(); });
      drawChoices();
      queueMicrotask(() => enhance(card));
      return card;
    }));
  };
  body.querySelector("[data-add-question]")?.addEventListener("click", () => { questions.push({ id: rid(), type: "choice", prompt: "", choices: ["", ""], correct: [], points: 1 }); drawQuestions(); });
  drawQuestions();
  // Rubric builder
  const rBox = body.querySelector("#crRubric");
  const drawRubric = () => {
    if (!rBox) return;
    rBox.replaceChildren(...rubric.map((c, ci) => {
      const card = el("div", { class: "mu-glass cr-question-edit" });
      card.innerHTML = `<div class="cr-form-row"><label class="mu-field cr-grow"><span class="mu-field-label">${esc(t("criterionTitle"))}</span><input class="mu-input" data-ctitle maxlength="200" value="${esc(c.title)}"></label><button type="button" class="mu-icon-btn mu-icon-btn-soft" data-remove-c aria-label="${esc(t("removeCriterion"))}">${icon("delete")}</button></div>
        <label class="mu-field"><span class="mu-field-label">${esc(t("descriptionOptional"))}</span><input class="mu-input" data-cdesc maxlength="2000" value="${esc(c.description || "")}"></label>
        <div data-levels></div><button type="button" class="mu-btn" data-add-level>${icon("add")}${esc(t("addLevel"))}</button>`;
      const levels = card.querySelector("[data-levels]");
      const drawLevels = () => {
        levels.innerHTML = c.levels.map((l, li) => `<div class="cr-form-row"><label class="mu-field cr-weight"><span class="mu-field-label">${esc(t("points"))}</span><input class="mu-input" type="number" min="0" step="0.5" data-lpoints="${li}" value="${esc(l.points)}"></label><label class="mu-field cr-grow"><span class="mu-field-label">${esc(t("levelTitle"))}</span><input class="mu-input" data-ltitle="${li}" maxlength="200" value="${esc(l.title)}"></label>${c.levels.length > 1 ? `<button type="button" class="mu-icon-btn mu-icon-btn-soft" data-remove-level="${li}" aria-label="${esc(t("removeLevel"))}">${icon("close")}</button>` : ""}</div>`).join("");
        levels.querySelectorAll("[data-lpoints]").forEach(i => i.addEventListener("input", e => { c.levels[Number(e.target.dataset.lpoints)].points = Number(e.target.value) || 0; }));
        levels.querySelectorAll("[data-ltitle]").forEach(i => i.addEventListener("input", e => { c.levels[Number(e.target.dataset.ltitle)].title = e.target.value; }));
        levels.querySelectorAll("[data-remove-level]").forEach(b => b.addEventListener("click", () => { c.levels.splice(Number(b.dataset.removeLevel), 1); drawLevels(); }));
      };
      card.querySelector("[data-ctitle]").addEventListener("input", e => { c.title = e.target.value; });
      card.querySelector("[data-cdesc]").addEventListener("input", e => { c.description = e.target.value; });
      card.querySelector("[data-remove-c]").addEventListener("click", () => { rubric.splice(ci, 1); drawRubric(); });
      card.querySelector("[data-add-level]").addEventListener("click", () => { c.levels.push({ id: rid(), points: 0, title: "", description: "" }); drawLevels(); });
      drawLevels();
      return card;
    }));
  };
  body.querySelector("[data-add-criterion]")?.addEventListener("click", () => {
    rubric.push({ id: rid(), title: "", description: "", levels: [{ id: rid(), points: 10, title: t("levelExcellent"), description: "" }, { id: rid(), points: 5, title: t("levelSatisfactory"), description: "" }, { id: rid(), points: 0, title: t("levelNeedsWork"), description: "" }] });
    drawRubric();
  });
  drawRubric();

  const collect = status => {
    const title = form.title.value.trim();
    if (!title) { form.title.setAttribute("aria-invalid", "true"); form.title.focus(); toast.error(t("errTitleRequired")); return null; }
    if (questions.length && questions.some(q => !q.prompt.trim() || (q.type !== "short" && (q.choices.length < 2 || q.choices.some(c => !c.trim()))))) { toast.error(t("errQuestionsIncomplete")); return null; }
    if (rubric.some(c => !c.title.trim() || !c.levels.length || c.levels.some(l => !l.title.trim()))) { toast.error(t("errRubricIncomplete")); return null; }
    const some = body.querySelector("[data-assign='some']").getAttribute("aria-pressed") === "true";
    const students = [...body.querySelectorAll("[data-student-picks] input:checked")].map(i => i.value);
    if (some && !students.length) { toast.error(t("errPickStudents")); return null; }
    const due = body.querySelector("[data-due]") ? fromLocalInput(body.querySelector("[data-due]").dataset.value) : null;
    const pointsRaw = form.points?.value;
    const payload = {
      title, body: editor.value, attachments, topicId: form.topicId.value || null, categoryId: form.categoryId?.value || null,
      points: pointsRaw === undefined || pointsRaw === "" ? null : Number(pointsRaw), dueAt: due,
      assignees: some ? { mode: "some", students } : { mode: "all" },
      rubric: rubric.length ? rubric : null,
      options: { allowUnsubmit: form.allowUnsubmit ? form.allowUnsubmit.checked : true, acceptLate: form.acceptLate ? form.acceptLate.checked : true, studentsSeeAnswers: Boolean(form.studentsSeeAnswers?.checked) },
    };
    if (questions.length) payload.questions = questions.map(q => ({ ...q, points: kind === "question" ? Number(payload.points) || 0 : q.points }));
    if (!post) payload.kind = kind;
    if (status) payload.status = status;
    return payload;
  };
  const submit = async (status, scheduledAt) => {
    const payload = collect(status);
    if (!payload) return;
    if (scheduledAt) payload.scheduledAt = scheduledAt;
    try {
      if (status !== "draft" && !(await shareAttachments(cls, payload, people))) return;
      const saved = post ? (await api.patch(`/classes/${cls.id}/posts/${post.id}`, payload)).post : (await api.post(`/classes/${cls.id}/posts`, payload)).post;
      toast.success(t(saved.status === "published" ? (published ? "changesSaved" : "assignmentPublished") : saved.status === "scheduled" ? "assignmentScheduled" : "draftSaved"), { icon: saved.status === "published" ? "assignment" : saved.status === "scheduled" ? "schedule_send" : "edit_note" });
      if (form.emailAfter?.checked && saved.status === "published") emailClass(cls, saved);
      navigate(`#/c/${cls.id}/p/${saved.id}`);
    } catch (error) { toast.error(errorText(error, t("errPublish"))); }
  };
  form.addEventListener("submit", event => { event.preventDefault(); busy(form.querySelector("[type=submit]"), () => submit("published")); });
  body.querySelector("[data-draft]")?.addEventListener("click", event => busy(event.currentTarget, () => submit("draft")));
  body.querySelector("[data-schedule]")?.addEventListener("click", () => {
    const start = new Date(Date.now() + 86400000); start.setHours(8, 0, 0, 0);
    const d = dialog({ title: t("schedule"), iconName: "schedule_send", body: `<div class="mu-field"><span class="mu-field-label" id="schAt">${esc(t("scheduleFor"))}</span><button type="button" class="mu-picker-field" data-mu-picker="datetime" data-at aria-labelledby="schAt" data-value="${esc(toLocalInput(post?.scheduledAt || start))}"></button></div>`,
      actions: `<button type="button" class="mu-btn" data-mu-close>${esc(t("cancel"))}</button><button type="button" class="mu-btn mu-btn-primary" data-ok>${esc(t("schedule"))}</button>` });
    d.q("[data-ok]").addEventListener("click", () => busy(d.q("[data-ok]"), async () => {
      const at = fromLocalInput(d.q("[data-at]").dataset.value);
      if (!at || at <= Date.now()) { toast.error(t("errInvalidSchedule")); return; }
      d.close();
      await submit("scheduled", at);
    }));
  });
}

// Prepare access before work becomes visible, including work scheduled to publish later: each assigned student gets
// their own copy or access to the file, with Drive's encryption keys sealed for them. Anyone still missing (for example a
// student who hasn't opened Munetios yet) gets access automatically later, so publishing never waits on them.
async function shareAttachments(cls, post, people) {
  if (!post.attachments.some(a => a.type === "drive")) return true;
  let failed = [];
  try { ({ failed } = await grantAccess(cls, post, people.students)); }
  catch (error) { failed = [{ code: error.code || "failed" }]; }
  if (failed.some(f => f.code === "lockedNotShareable")) { toast.warning(t("lockedNotShared"), { icon: "lock", duration: 8000 }); return false; }
  if (failed.length) toast.warning(t("accessPending"), { icon: "key", duration: 8000 });
  return true;
}
