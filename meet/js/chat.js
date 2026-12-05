// Meeting chat panel. Every message is rendered with textContent; links are rebuilt as safe anchors
// (http and https only). Link previews never contact the linked site from the browser: they show the
// address and an icon fetched by the Munetios favicon proxy.
import { t, formatTime, formatBytes } from "./i18n.js";
import { el, icon, iconButton, button, menu, toast, avatar, downloadBlob, safeFileName, confirmDialog, announce } from "./ui.js";
import { sounds } from "./sounds.js";
import { app } from "./app.js";

const URL_PATTERN = /\bhttps?:\/\/[^\s<>"']+[^\s<>"'.,;:!?)\]]/gi;
const CHAT_REACTIONS = { thumbsUp: "thumb_up", heart: "favorite", laugh: "sentiment_very_satisfied", celebrate: "celebration", wow: "sentiment_excited", sad: "sentiment_dissatisfied", check: "check_circle", question: "help" };

export function createChatPanel(meeting) {
  const list = el("div", { class: "meet-chat-list mu-scroll", role: "log", "aria-live": "off", "aria-label": t("chatMessages"), tabindex: "0" });
  const pinnedBar = el("div", { class: "meet-chat-pinned", hidden: true });
  const notice = el("p", { class: "meet-chat-notice mu-muted" });
  const textarea = el("textarea", { class: "mu-textarea meet-chat-input", rows: "1", maxlength: "4000", placeholder: t("messageEveryone"), "aria-label": t("writeMessage") });
  const fileInput = el("input", { type: "file", hidden: true, multiple: true, accept: "image/png,image/jpeg,image/gif,image/webp,application/pdf,text/plain,text/csv,application/zip,.docx,.xlsx,.pptx" });
  const attachmentsTray = el("div", { class: "meet-chat-attachments", hidden: true });
  const replyBar = el("div", { class: "meet-chat-reply", hidden: true });
  const mentionList = el("div", { class: "mu-menu mu-menu-floating meet-mention-list", role: "listbox", hidden: true });
  const recipientButton = el("button", { type: "button", class: "meet-chip-btn mu-btn meet-chat-recipient", "aria-haspopup": "menu" });
  const announceToggle = el("button", { type: "button", class: "mu-icon-btn meet-chat-announce", "aria-pressed": "false", "aria-label": t("sendAsAnnouncement"), "data-tooltip": t("sendAsAnnouncement") }, icon("campaign"));
  const sendButton = iconButton("send", t("send"), () => void send(), { class: "mu-icon-btn-primary meet-chat-send" });
  const attachButton = iconButton("attach_file", t("attachFile"), () => fileInput.click());
  const exportButton = iconButton("download", t("exportChat"), () => void exportChat());
  let to = null, replyTo = null, editing = null, pending = [], mentions = new Map(), announcement = false;
  const objectUrls = new Set();
  const rendered = new Map();

  const node = el("section", { class: "meet-panel-inner meet-chat", "aria-labelledby": "chatTitle" },
    el("div", { class: "mu-side-panel-header meet-panel-header" }, el("span", { class: "mu-icon-circle" }, icon("chat")), el("h2", { id: "chatTitle", text: t("chat") }), exportButton, iconButton("close", t("close"), () => meeting.closePanel(), { class: "mu-icon-btn-soft" })),
    pinnedBar, notice, list,
    el("div", { class: "meet-chat-composer" },
      replyBar, attachmentsTray,
      el("div", { class: "meet-chat-composer-row" }, recipientButton, announceToggle),
      el("div", { class: "meet-chat-composer-row" }, attachButton, textarea, sendButton),
      fileInput, mentionList));

  function canChat() { return meeting.isModerator || meeting.state.settings.chat === "everyone"; }
  function updateComposer() {
    const allowed = canChat();
    textarea.disabled = !allowed;
    sendButton.disabled = !allowed;
    attachButton.disabled = !allowed;
    textarea.placeholder = !allowed ? t(meeting.state.settings.chat === "off" ? "chatOff" : "chatHostsOnly") : to ? t("messagePrivately", { name: meeting.nameOf(to) }) : t("messageEveryone");
    const privateAllowed = meeting.state.settings.privateChat || meeting.isModerator;
    recipientButton.hidden = !privateAllowed && !to;
    recipientButton.replaceChildren(icon(to ? "lock" : "groups"), el("span", { text: to ? t("toName", { name: meeting.nameOf(to) }) : t("toEveryone") }), icon("expand_more"));
    announceToggle.hidden = !meeting.isModerator || Boolean(to);
    announceToggle.setAttribute("aria-pressed", String(announcement));
    exportButton.hidden = !(meeting.isModerator || meeting.state.settings.chatExport === "everyone");
    notice.textContent = meeting.state.settings.chatHistory === "30days" ? t("chatKept30") : t("chatDeletedAtEnd");
  }
  recipientButton.addEventListener("click", () => {
    const people = [...meeting.state.participants.values()].filter(p => meeting.state.settings.privateChat || meeting.isModerator || p.role !== "participant");
    menu(recipientButton, [
      { icon: "groups", label: t("everyone"), checked: !to, action: () => { to = null; updateComposer(); textarea.focus(); } },
      ...people.map(p => ({ icon: "person", label: p.name, checked: to === p.pid, action: () => { to = p.pid; announcement = false; updateComposer(); textarea.focus(); } })),
    ], { label: t("sendTo") });
  });
  announceToggle.addEventListener("click", () => { announcement = !announcement; updateComposer(); });

  /* ---------------------------------------------------------------- rendering */
  function linkify(text, mentionNames) {
    const frag = document.createDocumentFragment();
    let last = 0;
    for (const match of text.matchAll(URL_PATTERN)) {
      appendText(frag, text.slice(last, match.index), mentionNames);
      let href = null;
      try { const url = new URL(match[0]); if (url.protocol === "http:" || url.protocol === "https:") href = url.href; } catch { href = null; }
      frag.append(href ? el("a", { href, target: "_blank", rel: "noopener noreferrer nofollow", referrerpolicy: "no-referrer", text: match[0] }) : document.createTextNode(match[0]));
      last = match.index + match[0].length;
    }
    appendText(frag, text.slice(last), mentionNames);
    return frag;
  }
  function appendText(frag, text, names) {
    if (!names.length) { frag.append(text); return; }
    const pattern = new RegExp(`@(${names.map(n => n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})`, "g");
    let last = 0;
    for (const match of text.matchAll(pattern)) {
      frag.append(text.slice(last, match.index), el("span", { class: "meet-mention", text: match[0] }));
      last = match.index + match[0].length;
    }
    frag.append(text.slice(last));
  }
  function preview(text) {
    const match = text.match(URL_PATTERN);
    if (!match) return null;
    let url;
    try { url = new URL(match[0]); } catch { return null; }
    if (!/^https?:$/.test(url.protocol)) return null;
    return el("a", { class: "meet-link-preview", href: url.href, target: "_blank", rel: "noopener noreferrer nofollow", referrerpolicy: "no-referrer" },
      el("img", { src: `/api/favicon?domain=${encodeURIComponent(url.hostname)}`, alt: "", width: "32", height: "32", loading: "lazy", referrerpolicy: "no-referrer" }),
      el("span", { class: "meet-link-preview-text" }, el("span", { class: "meet-link-host", text: url.hostname }), el("span", { class: "mu-muted", text: (url.pathname + url.search).slice(0, 80) || "/" })));
  }
  function renderMessage(m) {
    const mine = m.from === meeting.selfPid;
    const mentionNames = (m.mentions || []).map(pid => meeting.state.participants.get(pid)?.name || (pid === meeting.selfPid ? meeting.self?.name : null)).filter(Boolean);
    const body = el("div", { class: "meet-msg-body" });
    if (m.deleted) body.append(el("span", { class: "meet-msg-deleted mu-muted" }, icon("block"), el("span", { text: t(m.deletedBy === "moderator" ? "deletedByHost" : "messageDeleted") })));
    else {
      if (m.replyTo) body.append(el("blockquote", { class: "meet-msg-quote" }, el("span", { class: "meet-msg-quote-name", text: m.replyTo.name }), el("span", { text: m.replyTo.text || t("messageDeleted") })));
      if (m.text) body.append(el("p", { class: "meet-msg-text" }, linkify(m.text, mentionNames)));
      const card = m.text ? preview(m.text) : null;
      if (card) body.append(card);
      for (const a of m.attachments || []) body.append(attachmentNode(a));
    }
    const reactions = el("div", { class: "meet-msg-reactions" }, Object.entries(m.reactions || {}).map(([kind, pids]) => el("button", {
      type: "button", class: "meet-reaction-chip" + (pids.includes(meeting.selfPid) ? " is-mine" : ""), "aria-pressed": String(pids.includes(meeting.selfPid)),
      "aria-label": t("reactionCount", { reaction: t("chatReaction_" + kind), count: pids.length }), "data-tooltip": (m.reactionNames?.[kind] || []).join(", "),
      onclick: () => void react(m, kind),
    }, icon(CHAT_REACTIONS[kind] || "favorite", true), el("span", { text: String(pids.length) }))));
    const node = el("article", { class: `meet-msg${mine ? " is-mine" : ""}${m.announcement ? " is-announcement" : ""}${m.to ? " is-private" : ""}${m.mentions?.includes(meeting.selfPid) ? " is-mention" : ""}`, "data-id": m.id, "aria-label": `${m.name}, ${formatTime(m.at)}` },
      avatar(m.name, { size: 40 }),
      el("div", { class: "meet-msg-main" },
        el("div", { class: "meet-msg-meta" },
          el("span", { class: "meet-msg-name", text: mine ? t("you") : m.name }),
          m.role && m.role !== "participant" ? el("span", { class: "meet-badge", text: t(m.role) }) : null,
          m.announcement ? el("span", { class: "meet-badge is-accent" }, icon("campaign"), el("span", { text: t("announcement") })) : null,
          m.to ? el("span", { class: "meet-badge is-private" }, icon("lock"), el("span", { text: mine ? t("privateTo", { name: m.toName }) : t("privateToYou") })) : null,
          el("time", { class: "mu-muted", datetime: new Date(m.at).toISOString(), text: formatTime(m.at) }),
          m.edited && !m.deleted ? el("span", { class: "mu-muted", text: t("edited") }) : null,
          m.restored ? el("span", { class: "mu-muted", text: t("fromEarlier") }) : null),
        body, reactions),
      !m.deleted && !m.restored ? iconButton("more_horiz", t("messageActions"), event => messageMenu(event.currentTarget, m), { class: "meet-msg-more mu-icon-btn-sm", "aria-haspopup": "menu" }) : null);
    return node;
  }
  function attachmentNode(a) {
    if (a.type.startsWith("image/")) {
      const img = el("img", { class: "meet-msg-image", alt: a.name, loading: "lazy" });
      const holder = el("button", { type: "button", class: "meet-msg-image-btn", "aria-label": t("openImage", { name: a.name }) }, img);
      meeting.session.attachmentUrl(a.id).then(url => { objectUrls.add(url); img.src = url; holder.onclick = () => window.open(url, "_blank", "noopener"); }).catch(() => { holder.replaceWith(el("span", { class: "mu-muted", text: t("attachmentUnavailable") })); });
      return holder;
    }
    return el("div", { class: "mu-file meet-msg-file" }, icon("description"), el("div", { class: "mu-file-info" }, el("span", { class: "mu-file-name", text: a.name }), el("span", { class: "mu-file-meta", text: formatBytes(a.size) })),
      iconButton("download", t("downloadName", { name: a.name }), async () => {
        try { const url = await meeting.session.attachmentUrl(a.id); const blob = await (await fetch(url)).blob(); URL.revokeObjectURL(url); downloadBlob(blob, safeFileName(a.name)); }
        catch { toast(t("attachmentUnavailable"), "error"); }
      }));
  }
  function renderPinned() {
    const pinned = meeting.state.pinned.map(id => meeting.state.chat.find(m => m.id === id)).filter(m => m && !m.deleted);
    pinnedBar.hidden = !pinned.length;
    pinnedBar.replaceChildren(...pinned.map(m => el("button", { type: "button", class: "meet-pinned-item", onclick: () => list.querySelector(`[data-id="${CSS.escape(m.id)}"]`)?.scrollIntoView({ block: "center", behavior: "smooth" }) },
      icon("push_pin", true), el("span", { class: "meet-pinned-name", text: m.name }), el("span", { class: "meet-pinned-text", text: m.text || t("attachment") }))));
  }
  function renderAll() {
    const atBottom = list.scrollHeight - list.scrollTop - list.clientHeight < 80;
    rendered.clear();
    const nodes = meeting.state.chat.map(m => { const n = renderMessage(m); rendered.set(m.id, n); return n; });
    list.replaceChildren(...(nodes.length ? nodes : [el("div", { class: "meet-empty mu-empty" }, el("span", { class: "mu-icon-circle" }, icon("forum")), el("p", { text: t("noMessages") }), el("p", { class: "mu-muted", text: t("noMessagesDetail") }))]));
    renderPinned();
    if (atBottom || !list.dataset.scrolled) { list.scrollTop = list.scrollHeight; list.dataset.scrolled = "1"; }
  }
  function onEvent(event) {
    if (event.type === "chat") {
      const atBottom = list.scrollHeight - list.scrollTop - list.clientHeight < 120;
      if (!rendered.size) { renderAll(); return; }
      const n = renderMessage(event.message);
      rendered.set(event.message.id, n);
      list.append(n);
      if (atBottom || event.message.from === meeting.selfPid) list.scrollTop = list.scrollHeight;
    } else if (event.type === "chatUpdated") {
      const old = rendered.get(event.message.id);
      if (old) { const n = renderMessage(event.message); old.replaceWith(n); rendered.set(event.message.id, n); }
      renderPinned();
    } else if (event.type === "pinned") renderPinned();
  }

  /* ---------------------------------------------------------------- actions */
  function messageMenu(anchor, m) {
    const mine = m.from === meeting.selfPid;
    menu(anchor, [
      { icon: "reply", label: t("reply"), action: () => setReply(m) },
      ...Object.entries(CHAT_REACTIONS).map(([kind, iconName]) => ({ icon: iconName, label: t("chatReaction_" + kind), action: () => void react(m, kind) })),
      "sep",
      m.text ? { icon: "content_copy", label: t("copyText"), action: () => navigator.clipboard.writeText(m.text).then(() => toast(t("copied"), "success"), () => toast(t("errCopy"), "error")) } : null,
      mine && m.text ? { icon: "edit", label: t("edit"), action: () => startEdit(m) } : null,
      meeting.isModerator && !m.to ? { icon: meeting.state.pinned.includes(m.id) ? "keep_off" : "push_pin", label: t(meeting.state.pinned.includes(m.id) ? "unpin" : "pin"), action: () => void post({ action: meeting.state.pinned.includes(m.id) ? "unpin" : "pin", id: m.id }) } : null,
      mine || meeting.isModerator ? { icon: "delete", label: t("delete"), danger: true, action: () => void remove(m) } : null,
    ].filter(Boolean), { label: t("messageActions") });
  }
  function setReply(m) {
    replyTo = m;
    editing = null;
    replyBar.hidden = false;
    replyBar.replaceChildren(icon("reply"), el("span", { class: "meet-chat-reply-text", text: t("replyingTo", { name: m.name }) + ": " + (m.text || t("attachment")).slice(0, 80) }), iconButton("close", t("cancelReply"), () => { replyTo = null; replyBar.hidden = true; }));
    textarea.focus();
  }
  function startEdit(m) {
    editing = m;
    replyTo = null;
    textarea.value = m.text;
    replyBar.hidden = false;
    replyBar.replaceChildren(icon("edit"), el("span", { class: "meet-chat-reply-text", text: t("editingMessage") }), iconButton("close", t("cancelEdit"), () => { editing = null; textarea.value = ""; replyBar.hidden = true; }));
    textarea.focus();
    autosize();
  }
  async function remove(m) {
    const ok = await confirmDialog({ title: t("deleteMessageTitle"), message: t("deleteMessageText"), confirm: t("delete"), danger: true, iconName: "delete" });
    if (ok) await post({ action: "delete", id: m.id });
  }
  async function react(m, kind) { await post({ action: "react", id: m.id, kind }); }
  async function post(body) {
    try { return await meeting.session.post("/chat", body); }
    catch (error) { void sounds.play("error"); meeting.errorToast(error, "errSendMessage"); return null; }
  }
  async function send() {
    const text = textarea.value.trim();
    if (!text && !pending.length) return;
    if (editing) {
      const result = await post({ action: "edit", id: editing.id, text });
      if (result) { editing = null; textarea.value = ""; replyBar.hidden = true; autosize(); }
      return;
    }
    sendButton.disabled = true;
    const usedMentions = [...mentions.entries()].filter(([name]) => text.includes("@" + name)).map(([, pid]) => pid);
    const result = await post({ action: "send", text, to: to || undefined, replyTo: replyTo?.id, attachments: pending.map(a => a.id), mentions: usedMentions, announcement: announcement || undefined });
    sendButton.disabled = false;
    if (!result) {
      toast(t("errSendMessage"), "error", { actions: [{ label: t("tryAgain"), onClick: () => void send() }] });
      return;
    }
    textarea.value = "";
    pending = [];
    mentions.clear();
    replyTo = null;
    replyBar.hidden = true;
    renderAttachments();
    autosize();
    announce(t("messageSent"));
  }
  fileInput.addEventListener("change", async () => {
    const files = [...fileInput.files];
    fileInput.value = "";
    const max = app.config?.attachmentMaxBytes || 25 * 1024 * 1024;
    for (const file of files) {
      if (file.size > max) { toast(t("errFileTooLarge", { size: formatBytes(max) }), "error"); continue; }
      const entry = { id: null, name: file.name, size: file.size, uploading: true };
      pending.push(entry);
      renderAttachments();
      try { Object.assign(entry, await meeting.session.upload(file), { uploading: false }); }
      catch (error) { pending = pending.filter(p => p !== entry); meeting.errorToast(error, "errUpload"); }
      renderAttachments();
    }
  });
  function renderAttachments() {
    attachmentsTray.hidden = !pending.length;
    attachmentsTray.replaceChildren(...pending.map(a => el("span", { class: "mu-chip meet-attachment-chip" }, icon(a.uploading ? "upload" : "attach_file"), el("span", { text: a.name }), iconButton("close", t("removeAttachment"), () => { pending = pending.filter(p => p !== a); renderAttachments(); }, { class: "mu-icon-btn-sm" }))));
    sendButton.disabled = pending.some(a => a.uploading);
  }
  function autosize() { textarea.style.height = "auto"; textarea.style.height = Math.min(200, textarea.scrollHeight) + "px"; }

  /* ---------------------------------------------------------------- mentions */
  let mentionIndex = 0, mentionMatches = [];
  function updateMentions() {
    const before = textarea.value.slice(0, textarea.selectionStart);
    const match = before.match(/@([\p{L}\p{N} ._-]{0,30})$/u);
    if (!match) { mentionList.hidden = true; return; }
    const query = match[1].toLowerCase();
    mentionMatches = [...meeting.state.participants.values()].filter(p => (!to || p.pid === to) && p.name.toLowerCase().startsWith(query)).slice(0, 8);
    if (!mentionMatches.length) { mentionList.hidden = true; return; }
    mentionIndex = Math.min(mentionIndex, mentionMatches.length - 1);
    mentionList.replaceChildren(...mentionMatches.map((p, i) => el("div", { class: "mu-menu-item" + (i === mentionIndex ? " is-selected" : ""), role: "option", "aria-selected": String(i === mentionIndex), onmousedown: event => { event.preventDefault(); insertMention(p); } }, avatar(p.name, { size: 28 }), el("span", { text: p.name }))));
    mentionList.hidden = false;
  }
  function insertMention(p) {
    const pos = textarea.selectionStart;
    const before = textarea.value.slice(0, pos).replace(/@([\p{L}\p{N} ._-]{0,30})$/u, `@${p.name} `);
    textarea.value = before + textarea.value.slice(pos);
    textarea.selectionStart = textarea.selectionEnd = before.length;
    mentions.set(p.name, p.pid);
    mentionList.hidden = true;
    textarea.focus();
  }
  textarea.addEventListener("input", () => { autosize(); updateMentions(); });
  textarea.addEventListener("keydown", event => {
    if (!mentionList.hidden) {
      if (event.key === "ArrowDown") { event.preventDefault(); mentionIndex = (mentionIndex + 1) % mentionMatches.length; updateMentions(); return; }
      if (event.key === "ArrowUp") { event.preventDefault(); mentionIndex = (mentionIndex - 1 + mentionMatches.length) % mentionMatches.length; updateMentions(); return; }
      if (event.key === "Enter" || event.key === "Tab") { event.preventDefault(); insertMention(mentionMatches[mentionIndex]); return; }
      if (event.key === "Escape") { event.preventDefault(); mentionList.hidden = true; return; }
    }
    if (event.key === "Enter" && !event.shiftKey && !event.isComposing) { event.preventDefault(); void send(); }
    if (event.key === "Escape" && (replyTo || editing)) { replyTo = null; editing = null; replyBar.hidden = true; }
  });

  async function exportChat() {
    try {
      const data = await meeting.session.get("/chat/export");
      const lines = data.messages.map(m => `[${new Date(m.at).toLocaleString()}] ${m.name}${m.to ? ` → ${m.to}` : ""}${m.announcement ? ` (${t("announcement")})` : ""}: ${m.text}${m.attachments.length ? ` [${m.attachments.join(", ")}]` : ""}`);
      downloadBlob(new Blob([`${data.title || t("untitledMeeting")} · ${data.code}\n${data.exportedAt}\n\n${lines.join("\n")}\n`], { type: "text/plain;charset=utf-8" }), `${safeFileName(data.title || "Munetios Meet")} chat.txt`);
      toast(t("chatExported"), "success");
    } catch (error) { meeting.errorToast(error, "errExportChat"); }
  }

  return {
    node,
    show(options = {}) {
      if (options.to) { to = options.to; announcement = false; }
      updateComposer();
      renderAll();
      setTimeout(() => textarea.focus(), 50);
    },
    hide() { mentionList.hidden = true; },
    onEvent,
    update() { updateComposer(); },
    destroy() { for (const url of objectUrls) URL.revokeObjectURL(url); objectUrls.clear(); },
  };
}
