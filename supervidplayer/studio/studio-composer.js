/*!
 * SuperVidPlayer Studio post composer (studio-composer.js): text, image, poll, quiz and SupaNote posts with a live
 * preview, visibility and scheduling. A draft is kept on this device for each channel, so nothing typed is lost when
 * publishing fails or the dialog closes. Editing an existing post changes its text, image, visibility and timing.
 */
(() => {
  "use strict";
  const S = window.Studio;
  const { h, icon, t, fmt, api, errorText } = S;
  const TYPES = [
    { value: "text", key: "stPostText", icon: "type" },
    { value: "image", key: "stPostImage", icon: "image" },
    { value: "poll", key: "stPostPoll", icon: "list-checks" },
    { value: "quiz", key: "stPostQuiz", icon: "circle-help" },
    { value: "supanote", key: "stPostSupaNote", icon: "notebook-pen" },
  ];
  const draftKey = (channelId) => "svp-studio-post-draft:" + channelId;
  const emptyDraft = () => ({ type: "text", content: "", image: "", options: ["", ""], correctOption: 0, noteTitle: "", noteText: "", visibility: "public", publishAt: "" });
  function readDraft(channelId) { try { return { ...emptyDraft(), ...JSON.parse(localStorage.getItem(draftKey(channelId)) || "{}") }; } catch { return emptyDraft(); } }
  function writeDraft(channelId, draft) { try { localStorage.setItem(draftKey(channelId), JSON.stringify(draft)); } catch { /* storage full: the draft stays in the dialog */ } }
  function clearDraft(channelId) { try { localStorage.removeItem(draftKey(channelId)); } catch { /* optional */ } }

  function open(existing) {
    const channelId = existing?.channelId || S.state.channelId;
    if (!S.can("publish")) { S.toast(t("stErrForbidden"), "error"); return; }
    const editing = Boolean(existing);
    const channel = S.channel();
    const draft = editing ? { ...emptyDraft(), type: existing.type, content: existing.content || "", image: existing.image || "", options: existing.options?.length ? existing.options.slice() : ["", ""], correctOption: existing.correctOption ?? 0, noteTitle: existing.note?.title || "", noteText: existing.note?.text || "", visibility: existing.visibility || "public", publishAt: existing.publishAt ? S.localDateTime(existing.publishAt) : "" } : readDraft(channelId);
    const keep = () => { if (!editing) writeDraft(channelId, draft); };
    const form = h("div", { class: "st-form" });
    const preview = h("div", { class: "st-post-preview", "aria-live": "polite" });
    const status = h("span", { class: "st-save-status", role: "status" });
    const submit = h("button", { type: "button", class: "mx-btn mx-btn-filled" });
    const cancel = h("button", { type: "button", class: "mx-btn mx-btn-glass" }, [h("span", { i18n: "stCancel" })]);
    const d = S.dialog({
      title: editing ? "stEditPost" : "stCreatePost", sub: t("stPostingAs", { channel: channel?.name || "" }), icon: "square-pen", narrow: false,
      body: [h("div", { class: "st-wizard" }, [form, h("aside", { class: "st-stack", "aria-label": t("stPreview") }, [h("h3", { i18n: "stPreview", style: "margin:0;font-size:22px" }), preview])])],
      foot: [status, h("div", { class: "st-row" }, [cancel, submit])],
    });
    cancel.addEventListener("click", () => d.close());

    function paintSubmit() {
      const scheduled = draft.visibility === "scheduled";
      submit.replaceChildren(...[icon(scheduled ? "calendar-clock" : editing ? "save" : "send"), h("span", { i18n: editing ? "stSaveChanges" : scheduled ? "stSchedule" : "stPost" })].filter(Boolean));
    }
    function paintPreview() {
      const head = h("div", { class: "st-post-preview-head" }, [S.avatar(channel?.name, channel?.profilePictureUrl, "md"), h("span", { class: "st-list-text" }, [h("bdi", { class: "st-list-title", text: channel?.name || "" }), h("span", { class: "st-list-sub", text: draft.visibility === "scheduled" && draft.publishAt ? t("stScheduledFor", { date: window.MunetiosUI.formatPickerValue("datetime", draft.publishAt, window.MunetiosExpressive.locale) }) : t(S.visibilityKey(draft.visibility)) })])]);
      const parts = [head];
      if (draft.type === "supanote") {
        parts.push(h("h4", { dir: "auto", style: "margin:0;font-size:24px;font-weight:300", text: draft.noteTitle || t("stNoteTitlePlaceholder") }), h("p", { dir: "auto", text: draft.noteText }));
      } else if (draft.content) parts.push(h("p", { dir: "auto", text: draft.content }));
      if (draft.type === "image" && draft.image) parts.push(h("img", { src: draft.image, alt: "" }));
      if (draft.type === "poll" || draft.type === "quiz") parts.push(h("div", { class: "st-stack", style: "gap:8px" }, draft.options.map((option, index) => h("div", { class: "st-poll-option" + (draft.type === "quiz" && index === draft.correctOption ? " is-correct" : ""), dir: "auto", text: option || t("stOptionN", { n: fmt.number(index + 1) }) }))));
      if (parts.length === 1) parts.push(h("p", { class: "st-muted", i18n: "stPreviewEmpty" }));
      preview.replaceChildren(...parts);
    }
    function optionsEditor() {
      const holder = h("div", { class: "st-repeat" });
      const correctName = S.id("correct");
      const paintOptions = () => {
        holder.replaceChildren(...[...draft.options.map((option, index) => {
          const input = h("input", { class: "st-input", type: "text", maxlength: 200, dir: "auto", value: option, "aria-label": t("stOptionN", { n: fmt.number(index + 1) }) });
          input.addEventListener("input", () => { draft.options[index] = input.value; keep(); paintPreview(); });
          const remove = h("button", { type: "button", class: "mx-icon-btn", "aria-label": t("stRemoveOption", { n: fmt.number(index + 1) }), disabled: draft.options.length <= 2 }, [icon("trash-2")]);
          remove.addEventListener("click", () => { draft.options.splice(index, 1); if (draft.correctOption >= draft.options.length) draft.correctOption = 0; keep(); paintOptions(); paintPreview(); });
          const correct = draft.type === "quiz" ? h("label", { class: "st-row", style: "gap:6px;flex-wrap:nowrap" }, [h("input", { type: "radio", name: correctName, class: "st-check-input", checked: index === draft.correctOption, "aria-label": t("stCorrectAnswerN", { n: fmt.number(index + 1) }), onChange: () => { draft.correctOption = index; keep(); paintPreview(); } }), h("span", { class: "st-muted", i18n: "stCorrect" })]) : h("span", { class: "st-muted", text: fmt.number(index + 1) });
          return h("div", { class: "st-repeat-row" }, [correct, input, remove]);
        }), h("button", { type: "button", class: "mx-btn mx-btn-glass", style: "justify-self:start", onClick: () => { draft.options.push(""); keep(); paintOptions(); holder.querySelectorAll("input.st-input")[draft.options.length - 1]?.focus(); } }, [icon("plus"), h("span", { i18n: "stAddOption" })])].filter(Boolean));
      };
      paintOptions();
      return S.field(draft.type === "quiz" ? "stQuizOptions" : "stPollOptions", holder, { labelId: S.id("opt") });
    }
    function paintForm() {
      const parts = [];
      if (!editing) {
        const types = h("div", { class: "mx-segmented", role: "group", "aria-label": t("stPostType") }, TYPES.map((type) => h("button", { type: "button", "aria-pressed": String(type.value === draft.type), onClick: () => { draft.type = type.value; keep(); paintForm(); paintPreview(); } }, [icon(type.icon), h("span", { i18n: type.key })])));
        parts.push(h("div", { class: "st-tabs-scroll" }, [types]));
      } else parts.push(h("p", { class: "st-muted", style: "margin:0", text: t("stEditingType", { type: t(TYPES.find((type) => type.value === draft.type)?.key || "stPostText") }) }));
      if (draft.type === "supanote") {
        parts.push(S.textInput("stNoteTitle", { value: draft.noteTitle, max: 300, onInput: (value) => { draft.noteTitle = value; keep(); paintPreview(); } }));
        parts.push(S.textInput("stNoteText", { value: draft.noteText, multiline: true, rows: 10, max: 200000, onInput: (value) => { draft.noteText = value; keep(); paintPreview(); } }));
      } else {
        parts.push(S.textInput(draft.type === "poll" || draft.type === "quiz" ? "stQuestion" : "stPostBody", { value: draft.content, multiline: true, rows: 5, max: 10000, onInput: (value) => { draft.content = value; keep(); paintPreview(); } }));
      }
      if (draft.type === "image") parts.push(S.imageInput("stPostImageLabel", { value: draft.image, maxSide: 2048, onChange: (value) => { draft.image = value; keep(); paintPreview(); } }));
      if ((draft.type === "poll" || draft.type === "quiz") && !editing) parts.push(optionsEditor());
      const when = S.picker("stPublishAt", { kind: "datetime", value: draft.publishAt, onChange: (value) => { draft.publishAt = value; when.setError(""); keep(); paintPreview(); } });
      when.hidden = draft.visibility !== "scheduled";
      parts.push(S.select("stVisibility", { value: draft.visibility, items: [{ value: "public", key: "stVisPublic", icon: "globe" }, { value: "followers_only", key: "stVisFollowers", icon: "users" }, { value: "unlisted", key: "stVisUnlisted", icon: "link" }, { value: "private", key: "stVisPrivate", icon: "lock" }, { value: "scheduled", key: "stVisScheduled", icon: "calendar-clock" }], onChange: (value) => { draft.visibility = value; when.hidden = value !== "scheduled"; keep(); paintSubmit(); paintPreview(); } }), when);
      form.replaceChildren(...parts);
      form.when = when;
      window.MunetiosExpressive.enhance(form);
    }
    function validate() {
      if (draft.type === "supanote" && !draft.noteTitle.trim() && !draft.noteText.trim()) return "stErrNoteEmpty";
      if (["text"].includes(draft.type) && !draft.content.trim()) return "stErrPostEmpty";
      if (draft.type === "image" && !draft.image) return "stErrPostImage";
      if ((draft.type === "poll" || draft.type === "quiz") && !editing && (draft.options.length < 2 || draft.options.some((option) => !option.trim()))) return "stErrPollOptions";
      if (draft.visibility === "scheduled") {
        const at = S.fromLocalDateTime(draft.publishAt);
        if (!at || Date.parse(at) <= Date.now()) { form.when?.setError(t("stErrPublishDate")); return "stErrPublishDate"; }
      }
      return "";
    }
    submit.addEventListener("click", async () => {
      const problem = validate();
      if (problem) { status.textContent = t(problem); status.classList.add("is-error"); return; }
      submit.disabled = true;
      status.classList.remove("is-error");
      status.textContent = t(editing ? "stSaving" : "stPublishing");
      const publishAt = draft.visibility === "scheduled" ? S.fromLocalDateTime(draft.publishAt) : null;
      try {
        if (editing) {
          const body = { postId: existing.id, action: "edit", content: draft.type === "supanote" ? undefined : draft.content, visibility: draft.visibility, publishAt };
          if (draft.type === "image" && draft.image !== existing.image) body.image = draft.image;
          await api("posts", { method: "PATCH", body });
          S.toast(t("stPostSaved"), "success");
        } else {
          const body = { channelId, type: draft.type, visibility: draft.visibility, publishAt };
          if (draft.type === "supanote") body.note = { title: draft.noteTitle, text: draft.noteText };
          else body.content = draft.content;
          if (draft.type === "image") body.image = draft.image;
          if (draft.type === "poll" || draft.type === "quiz") body.options = draft.options.map((option) => option.trim());
          if (draft.type === "quiz") body.correctOption = draft.correctOption;
          await api("posts", { method: "POST", body });
          clearDraft(channelId);
          S.toast(t(draft.visibility === "scheduled" ? "stPostScheduled" : "stPostPublished"), "success");
        }
        S.emit("posts-changed", channelId);
        d.close();
      } catch (error) {
        // The draft stays in the dialog (and on this device), so the creator can try again
        status.textContent = errorText(error, editing ? "stErrPostSave" : "stErrPostPublish") + " " + (editing ? "" : t("stDraftKept"));
        status.classList.add("is-error");
      } finally { submit.disabled = false; }
    });
    paintForm();
    paintSubmit();
    paintPreview();
    d.open();
    if (!editing && (draft.content || draft.noteText || draft.image)) status.textContent = t("stDraftRestored");
  }
  S.composer = { open };
})();
