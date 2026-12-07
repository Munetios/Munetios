/*
 * Munetios Classroom in OmniWrite: when a document opens from an assignment
 * (/omniwrite/?drive=<file>&classroom=<class>&assignment=<post>), a floating "Turn in" button appears at the bottom right
 * for the student who owns that work. Turning in waits for OmniWrite to finish saving to Drive, attaches the document to
 * the student's work if it isn't attached yet, gives the teachers comment access in Drive, and turns the work in.
 * Everything goes through the Classroom and Drive APIs as the signed-in student; nothing happens for anyone else.
 */
(function () {
  "use strict";
  const params = new URLSearchParams(location.search);
  const requestedDrive = params.get("drive") || params.get("assignmentDrive");
  const classId = params.get("classroom"), postId = params.get("assignment");
  const ID = /^[A-Za-z0-9_-]{8,64}$/;
  if (!ID.test(classId || "") || !ID.test(postId || "")) return;
  // Inside Classroom's document page, Classroom shows Turn in in its own header.
  if (window.OmniClassroomEmbed) return;

  const STRINGS = {
    en: ["Turn in", "Turned in", "Unsubmit", "Assignment turned in.", "Failed to submit assignment. Try again.", "Turn in this document?", "Your teachers get comment access to it in Munetios Drive.", "Cancel", "Open in Classroom", "Assignment unsubmitted.", "Failed to unsubmit. Try again.", "Turn in again", "Saving to Drive…"],
    es: ["Entregar", "Entregado", "Anular entrega", "Tarea entregada.", "No se pudo entregar la tarea. Inténtalo de nuevo.", "¿Entregar este documento?", "Tus profesores podrán comentarlo en Munetios Drive.", "Cancelar", "Abrir en Classroom", "Entrega anulada.", "No se pudo anular la entrega. Inténtalo de nuevo.", "Volver a entregar", "Guardando en Drive…"],
    fr: ["Rendre", "Rendu", "Annuler la remise", "Devoir rendu.", "Échec de la remise du devoir. Réessayez.", "Rendre ce document ?", "Vos enseignants pourront le commenter dans Munetios Drive.", "Annuler", "Ouvrir dans Classroom", "Remise annulée.", "Échec de l'annulation de la remise. Réessayez.", "Rendre à nouveau", "Enregistrement dans Drive…"],
    de: ["Abgeben", "Abgegeben", "Abgabe zurückziehen", "Aufgabe abgegeben.", "Aufgabe konnte nicht abgegeben werden. Versuche es noch einmal.", "Dieses Dokument abgeben?", "Deine Lehrkräfte können es in Munetios Drive kommentieren.", "Abbrechen", "In Classroom öffnen", "Abgabe zurückgezogen.", "Abgabe konnte nicht zurückgezogen werden. Versuche es noch einmal.", "Erneut abgeben", "Wird in Drive gespeichert…"],
    it: ["Consegna", "Consegnato", "Annulla consegna", "Compito consegnato.", "Impossibile consegnare il compito. Riprova.", "Consegnare questo documento?", "I tuoi insegnanti potranno commentarlo in Munetios Drive.", "Annulla", "Apri in Classroom", "Consegna annullata.", "Impossibile annullare la consegna. Riprova.", "Consegna di nuovo", "Salvataggio in Drive…"],
    pt: ["Entregar", "Entregue", "Cancelar entrega", "Atividade entregue.", "Não foi possível entregar a atividade. Tente novamente.", "Entregar este documento?", "Seus professores poderão comentar no Munetios Drive.", "Cancelar", "Abrir no Classroom", "Entrega cancelada.", "Não foi possível cancelar a entrega. Tente novamente.", "Entregar novamente", "Salvando no Drive…"],
    zh: ["提交", "已提交", "取消提交", "作业已提交。", "作业提交失败。请重试。", "要提交此文档吗？", "你的老师将可以在 Munetios Drive 中评论它。", "取消", "在 Classroom 中打开", "已取消提交。", "取消提交失败。请重试。", "再次提交", "正在保存到 Drive…"],
    ko: ["제출", "제출됨", "제출 취소", "과제를 제출했습니다.", "과제를 제출하지 못했습니다. 다시 시도하세요.", "이 문서를 제출할까요?", "선생님이 Munetios Drive에서 댓글을 달 수 있게 됩니다.", "취소", "Classroom에서 열기", "제출을 취소했습니다.", "제출을 취소하지 못했습니다. 다시 시도하세요.", "다시 제출", "Drive에 저장하는 중…"],
    ar: ["تسليم", "تم التسليم", "إلغاء التسليم", "تم تسليم الواجب.", "تعذّر تسليم الواجب. حاول مرة أخرى.", "هل تريد تسليم هذا المستند؟", "سيتمكن معلموك من التعليق عليه في Munetios Drive.", "إلغاء", "فتح في Classroom", "تم إلغاء التسليم.", "تعذّر إلغاء التسليم. حاول مرة أخرى.", "التسليم مرة أخرى", "جارٍ الحفظ في Drive…"],
    hi: ["सबमिट करें", "सबमिट किया गया", "सबमिशन रद्द करें", "असाइनमेंट सबमिट हो गया।", "असाइनमेंट सबमिट नहीं हो सका। फिर से कोशिश करें।", "यह दस्तावेज़ सबमिट करें?", "आपके शिक्षक Munetios Drive में इस पर टिप्पणी कर सकेंगे।", "रद्द करें", "Classroom में खोलें", "सबमिशन रद्द किया गया।", "सबमिशन रद्द नहीं हो सका। फिर से कोशिश करें।", "फिर से सबमिट करें", "Drive में सहेजा जा रहा है…"],
    co: ["Rende", "Resu", "Annullà a rimessa", "Compitu resu.", "Ùn hè micca statu pussibule di rende u compitu. Pruvate torna.", "Rende stu ducumentu ?", "I vostri prufessori puderanu cummentallu in Munetios Drive.", "Annullà", "Apre in Classroom", "Rimessa annullata.", "Ùn hè micca statu pussibule d'annullà a rimessa. Pruvate torna.", "Rende torna", "Arregistramentu in Drive…"],
  };
  const tag = (() => { try { return localStorage.getItem("munetiosLanguage") || ""; } catch { return ""; } })() || navigator.language || "en";
  const locale = window.MunetiosLocales?.resolve(tag) || "en-US";
  const L = STRINGS[locale.split("-")[0]] || STRINGS.en;
  const [TURN_IN, TURNED_IN, UNSUBMIT, DONE, FAILED, CONFIRM_TITLE, CONFIRM_TEXT, CANCEL, OPEN, UNSUBMITTED, UNSUBMIT_FAILED, AGAIN, SAVING] = L;
  const api = (method, path, body) => fetch("/api/classroom/v1" + path, {
    method, credentials: "same-origin", cache: "no-store",
    headers: body === undefined ? {} : { "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body),
  }).then(async response => { const data = await response.json().catch(() => null); if (!response.ok) throw Object.assign(new Error(data?.error || "failed"), { code: data?.error }); return data; });
  const toast = (message, type) => window.MunetiosUI?.toast(message, { type, icon: type === "success" ? "assignment_turned_in" : type === "error" ? "error" : "info" });
  const classroomUrl = `/classroom/#/c/${classId}/p/${postId}`;

  let state = null;
  const bar = document.createElement("div");
  bar.className = "mu-fab-group";
  bar.setAttribute("role", "region");
  bar.setAttribute("aria-label", "Munetios Classroom");

  function currentDocument() {
    const binding = window.OmniDriveDocumentBinding?.();
    if (!state || !binding || binding.accountId !== state.submission.studentId) return null;
    if (requestedDrive && binding.driveId !== requestedDrive) return null;
    const attached = state.submission.attachments?.some(item => item.type === "drive" && item.itemId === binding.driveId);
    const assigned = state.post.attachments?.some(item => item.type === "drive" &&
      (item.copies?.[binding.accountId] || item.itemId) === binding.driveId);
    return attached || assigned ? binding : null;
  }

  function syncVisibility() {
    if (bar.childElementCount && currentDocument()) {
      if (!bar.isConnected) document.body.append(bar);
    } else bar.remove();
  }

  function render() {
    const sub = state.submission;
    const turnedIn = sub.state === "turned_in";
    const closed = state.post.options?.acceptLate === false && state.post.dueAt && Date.now() > state.post.dueAt;
    bar.innerHTML = "";
    const open = document.createElement("a");
    open.className = "mu-icon-btn";
    open.href = classroomUrl; open.target = "_blank"; open.rel = "noopener";
    open.setAttribute("aria-label", OPEN); open.dataset.tooltip = OPEN;
    open.innerHTML = '<span class="mu-icon" aria-hidden="true">school</span>';
    const button = document.createElement("button");
    button.type = "button";
    button.className = "mu-btn mu-btn-primary mu-fab";
    if (turnedIn) {
      button.className = "mu-btn mu-fab";
      button.innerHTML = `<span class="mu-icon" aria-hidden="true">check_circle</span><span>${TURNED_IN}</span>`;
      if (state.post.options?.allowUnsubmit !== false) {
        button.title = UNSUBMIT;
        button.innerHTML = `<span class="mu-icon" aria-hidden="true">undo</span><span>${UNSUBMIT}</span>`;
        button.addEventListener("click", unsubmit);
      } else button.disabled = true;
    } else if (closed) { bar.remove(); return; }
    else {
      button.innerHTML = `<span class="mu-icon" aria-hidden="true">assignment_turned_in</span><span>${sub.state === "returned" ? AGAIN : TURN_IN}</span>`;
      button.addEventListener("click", turnIn);
    }
    bar.append(open, button);
    syncVisibility();
  }

  function confirmTurnIn() {
    return new Promise(resolve => {
      const modal = document.createElement("div");
      modal.className = "mu-modal";
      modal.hidden = true;
      modal.innerHTML = `<div class="mu-dialog" role="dialog" aria-modal="true" aria-labelledby="omniTurnInTitle"><div class="mu-dialog-header"><div class="mu-dialog-heading"><span class="mu-icon-circle"><span class="mu-icon" aria-hidden="true">assignment_turned_in</span></span><h2 id="omniTurnInTitle"></h2></div></div><p></p><div class="mu-dialog-actions"><button type="button" class="mu-btn" data-mu-close></button><button type="button" class="mu-btn mu-btn-primary" data-ok></button></div></div>`;
      modal.querySelector("h2").textContent = CONFIRM_TITLE;
      modal.querySelector("p").textContent = CONFIRM_TEXT;
      modal.querySelector("[data-mu-close]").textContent = CANCEL;
      modal.querySelector("[data-ok]").textContent = TURN_IN;
      let ok = false;
      modal.querySelector("[data-ok]").addEventListener("click", () => { ok = true; window.MunetiosUI.closeModal(modal); });
      const observer = new MutationObserver(() => { if (!modal.isConnected || modal.hidden) { observer.disconnect(); resolve(ok); } });
      window.MunetiosUI.openModal(modal);
      observer.observe(document.body, { childList: true });
      observer.observe(modal, { attributes: true });
    });
  }

  async function turnIn(event) {
    const button = event.currentTarget;
    const binding = currentDocument();
    if (!binding) return;
    button.disabled = true;
    if (!(await confirmTurnIn())) { button.disabled = false; return; }
    button.querySelector("span:last-child").textContent = SAVING;
    try {
      const { driveId, accountId } = binding;
      if (currentDocument()?.driveId !== driveId || !(await binding.flush()) || currentDocument()?.driveId !== driveId) throw new Error("saveFailed");
      const attachments = state.submission.attachments || [];
      const attachedHere = attachments.some(item => item.type === "drive" && item.itemId === driveId);
      // A teacher-made copy is already the student's work; it's linked from the assignment, not attached again.
      const ownCopy = (state.post.attachments || []).some(item => item.copies?.[accountId] === driveId);
      if (!attachedHere && !ownCopy) {
        const response = await fetch(`/api/drive/v1/items/${driveId}`, { credentials: "same-origin", cache: "no-store", headers: { "x-munetios-drive-account": accountId } });
        if (!response.ok) throw new Error("attachmentFailed");
        const { item } = await response.json();
        const saved = await api("PUT", `/classes/${classId}/posts/${postId}/submission`, { attachments: [...attachments, { type: "drive", itemId: driveId, name: item.name, mime: item.mime || "" }] });
        state.submission = saved.submission;
      }
      const teacherId = state.post.author?.id;
      if (teacherId) {
        const itemUrl = `/api/drive/v1/items/${driveId}`;
        const headers = { "x-munetios-drive-account": accountId };
        const response = await fetch(itemUrl + "/sharing", { cache: "no-store", headers });
        if (!response.ok) throw new Error("sharingFailed");
        const { owner, people, inherited } = await response.json();
        const canComment = person => person.id === teacherId && ["commenter", "editor", "owner"].includes(person.role);
        if (owner?.id !== teacherId && !people.some(canComment) && !inherited.some(canComment)) {
          const members = await api("GET", `/classes/${classId}/people`);
          const teacher = members.teachers.find(person => person.id === teacherId);
          if (!teacher?.email) throw new Error("sharingFailed");
          const shared = await fetch(itemUrl + "/permissions", { method: "POST", headers: { ...headers, "Content-Type": "application/json" },
            body: JSON.stringify({ email: teacher.email, role: "commenter", notify: false }) });
          if (!shared.ok) throw new Error("sharingFailed");
        }
      }
      const result = await api("POST", `/classes/${classId}/posts/${postId}/submission/turn-in`, {});
      state.submission = result.submission;
      toast(DONE, "success");
    } catch (error) {
      toast(FAILED, "error");
    }
    render();
  }

  async function unsubmit(event) {
    event.currentTarget.disabled = true;
    try {
      const result = await api("POST", `/classes/${classId}/posts/${postId}/submission/unsubmit`, {});
      state.submission = result.submission;
      toast(UNSUBMITTED, "info");
    } catch { toast(UNSUBMIT_FAILED, "error"); }
    render();
  }

  async function start() {
    try {
      const data = await api("GET", `/classes/${classId}/posts/${postId}`);
      if (!data.submission) return; // teachers and anyone else: no button
      state = data;
      window.addEventListener("omni-drive-status", syncVisibility);
      render();
    } catch { /* not signed in, not in the class, or offline: OmniWrite works as usual */ }
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start); else start();
})();
