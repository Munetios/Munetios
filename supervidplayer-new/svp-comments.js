/*!
 * New SuperVidPlayer comments, and the chat of a premiere. svp-watch.js opens each one in its tab, and svp-posts.js under a post.
 *
 * Both are written with a channel. Someone without one can create it here. The server decides what's visible.
 * **bold**, *italic*, __underline__, ~~strikethrough~~, `code` and ||spoiler|| are drawn piece by piece, never as HTML.
 */
import { closeLayer, near, openLayer, toggle } from "./svp-popover.js";
import { vote as saveVote } from "./svp-votes.js";
import { commentName } from "./svp-comment-card.js";
import { emojiButton } from "./svp-emoji.js";
import { ownChannels, openDialog, request, search, timeAgo, whatFailed } from "./svp-search.js";
import { keepChannel, keptChannel } from "./svp-session.js";
import { avatar, bone, channelAddress, channelPicture, choiceChips, confirm, count, el, field, goes, openReport, own, textButton, verified, wordsOf } from "./svp-videos.js";

const ui = window.MunetiosExpressive;
const settings = window.SVPSettings;
const t = (key, vars) => ui.t(key, vars);
export const fullDate = (value) => new Intl.DateTimeFormat(ui.locale, { dateStyle: "long", timeStyle: "short", hour12: true }).format(new Date(value));
const compact = (value) => new Intl.NumberFormat(ui.locale, { notation: "compact", maximumFractionDigits: 1 }).format(value);

/** Signed out, votes are kept for this visit under a random id, like in the current SuperVidPlayer. */
export function voter() {
  if (settings.signedIn()) return {};
  let id = null;
  try { id = sessionStorage.getItem("svp-watch-guest"); } catch { /* storage is blocked */ }
  if (!/^guest:[a-z0-9-]{8,80}$/i.test(id || "")) id = voter.id ||= `guest:${crypto.randomUUID()}`;
  try { sessionStorage.setItem("svp-watch-guest", id); } catch { /* it still counts until the page closes */ }
  return { "X-SVP-Guest-Id": id };
}
function failed(what, error, key = "svpErrSave") {
  console.error(`SuperVidPlayer could not ${what}`, error);
  ui.toast(whatFailed(key, error), { type: "error" });
}

/* ------------------------------------------------------------- text */
const MARKS = [
  ["**", "strong", "svpFmtBold", "bold", "b"], ["*", "em", "svpFmtItalic", "italic", "i"], ["__", "u", "svpFmtUnderline", "underline", "u"],
  ["~~", "s", "svpFmtStrike", "strikethrough", ""], ["`", "code", "svpFmtCode", "code", "e"], ["||", "span", "svpFmtSpoiler", "eye-off", ""],
];
// Links, times that seek, hashtags that search, and names that open their channel
const LINKS = /(https?:\/\/[^\s<>"]+[^\s<>".,;:!?)\]'’])|(?<![\d:])((?:\d{1,2}:)?\d{1,2}:\d{2})(?![\d:])|(?<![\p{L}\p{N}_&])(#[\p{L}\p{N}\p{M}_]{2,60})|(?<![\w.])(@[\w.-]{3,30})/gu;
function linkText(text, seek) {
  const nodes = [];
  let last = 0;
  for (const match of text.matchAll(LINKS)) {
    nodes.push(text.slice(last, match.index));
    last = match.index + match[0].length;
    const [whole, link, time, tag] = match;
    if (link) {
      const node = el("a", "svp-text-link", link);
      node.href = link;
      node.target = "_blank";
      node.rel = "noopener noreferrer nofollow";
      nodes.push(node);
    } else if (time && seek || tag) {
      const node = el("button", "svp-text-link", whole);
      node.type = "button";
      if (time) { node.dir = "ltr"; node.addEventListener("click", () => seek(time.split(":").reduce((total, part) => total * 60 + Number(part), 0))); }
      else node.addEventListener("click", () => search(tag));
      nodes.push(node);
    } else if (whole.startsWith("@")) nodes.push(goes(el("a", "svp-text-link", whole), channelAddress("", whole.slice(1).replace(/[.-]+$/, ""))));
    else nodes.push(whole);
  }
  nodes.push(text.slice(last));
  return nodes.filter((node) => node !== "");
}
function closing(text, mark, from) {
  for (let at = text.indexOf(mark, from); at !== -1; at = text.indexOf(mark, at + 1)) {
    if (text[at - 1] !== "\\" && !(mark.length === 1 && (text[at + 1] === mark || text[at - 1] === mark))) {
      while (at > from && mark.length === 2 && text[at + 2] === mark[0]) at++; // "***both***": the last two are this mark's
      return at;
    }
  }
  return -1;
}
/** Nodes for what someone wrote. `format` also draws bold and the other marks. */
export function richText(text, seek, format = true, depth = 0) {
  if (!format) return linkText(text, seek);
  const nodes = [];
  let plain = "";
  const flush = () => { if (plain) nodes.push(...linkText(plain, seek)); plain = ""; };
  for (let index = 0; index < text.length;) {
    if (text[index] === "\\" && "*_~`|\\".includes(text[index + 1] || " ")) { plain += text[index + 1]; index += 2; continue; }
    const mark = depth < 6 && MARKS.find(([sign]) => text.startsWith(sign, index) && !(sign.length === 1 && text[index + 1] === sign));
    const from = mark && index + mark[0].length;
    const end = mark ? closing(text, mark[0], from) : -1;
    const inner = end > from ? text.slice(from, end) : "";
    if (!inner || /^\s|\s$/.test(inner)) { plain += text[index++]; continue; }
    flush();
    const node = el(mark[1], `svp-text-${mark[3]}`, mark[1] === "code" ? inner : richText(inner, seek, true, depth + 1));
    if (mark[0] === "||") {
      node.tabIndex = 0;
      node.setAttribute("role", "button");
      node.setAttribute("aria-label", t("svpFmtReveal"));
      const reveal = (event) => {
        if (node.classList.contains("is-shown") || event.type === "keydown" && !["Enter", " "].includes(event.key)) return;
        event.preventDefault();
        event.stopPropagation();
        node.classList.add("is-shown");
        for (const name of ["role", "tabindex", "aria-label"]) node.removeAttribute(name);
      };
      node.addEventListener("click", reveal, true);
      node.addEventListener("keydown", reveal);
    }
    nodes.push(node);
    index = end + mark[0].length;
  }
  flush();
  return nodes;
}
/** Puts a mark around what's selected, or takes it away if it's already there. */
function applyMark(input, sign) {
  const { selectionStart: start, selectionEnd: end, value } = input;
  // How many of the mark's character are at the end of a text. "***" is bold and italic, so "*" and "**" are both there.
  const has = (text, last) => {
    const all = [...text];
    if (last) all.reverse();
    const found = all.findIndex((letter) => letter !== sign[0]);
    const amount = found < 0 ? all.length : found;
    return sign === "*" ? amount % 2 === 1 : amount >= sign.length;
  };
  const [before, inside, after] = [value.slice(0, start), value.slice(start, end), value.slice(end)];
  const undo = (from, to, text, at) => {
    input.setRangeText(text, from, to, "end");
    input.setSelectionRange(at, at + text.length);
    input.focus();
    input.dispatchEvent(new Event("input", { bubbles: true }));
  };
  if (has(before, true) && has(after, false)) return undo(start - sign.length, end + sign.length, inside, start - sign.length);
  if (inside.length > sign.length * 2 && has(inside, false) && has(inside, true)) return undo(start, end, inside.slice(sign.length, -sign.length), start);
  const chosen = value.slice(start, end);
  const core = chosen.trim();
  const lead = chosen.indexOf(core);
  input.setRangeText(chosen.slice(0, lead) + sign + core + sign + chosen.slice(lead + core.length), start, end, "end");
  input.setSelectionRange(start + lead + sign.length, start + lead + sign.length + core.length);
  input.focus();
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

/* ------------------------------------------------------------- the channel someone writes with */
let mine = null;
document.addEventListener("svp-settings-change", () => { if (mine && mine.account !== settings.accountId()) mine = null; });
/** Their active channel, or null. */
export function myChannel() {
  const account = settings.accountId();
  if (mine?.account !== account) {
    const load = Promise.all([ownChannels(), request("/settings").catch(() => null)]).then(([channels, saved]) =>
      channels.find((channel) => channel.id === saved?.settings?.activeChannelId) || channels[0] || null);
    mine = { account, load };
    load.then((channel) => { if (!channel || channel.isOwner) keepChannel(channel); }, () => { mine = null; });
  }
  return mine.load;
}
/** Uses this channel from now on, for comments, posts and chat. */
export function useChannel(channel) {
  mine = { account: settings.accountId(), load: Promise.resolve(channel) };
  document.dispatchEvent(new Event("svp-channel-change"));
}
export function createChannel(returnTo) {
  const title = field("input", t("svpChName"));
  const handle = field("input", t("svpChUsername"), "", t("svpChUsernameFormat"));
  handle.input.dir = "ltr";
  handle.input.autocapitalize = "none";
  const error = el("p", "svp-dialog-error");
  error.setAttribute("role", "alert");
  const make = textButton("mx-btn mx-btn-filled", "user-plus", t("svpChCreate"));
  const modal = openDialog("svpChannelModal", "user-round-plus", t("svpChCreateTitle"), [title.box, handle.box, error], [make], returnTo);
  make.addEventListener("click", async () => {
    const [name, username] = [title.input.value.trim(), handle.input.value.trim().replace(/^@/, "")];
    if (!name) { error.textContent = t("svpNeedName"); return title.input.focus(); }
    if (!/^[\w.-]{3,30}$/.test(username)) { error.textContent = t("svpChUsernameFormat"); return handle.input.focus(); }
    make.disabled = true;
    try {
      const { channel } = await request("/channels", { method: "POST", body: { name, username } });
      mine = { account: settings.accountId(), load: Promise.resolve(channel) };
      window.MunetiosUI.closeModal(modal);
      ui.toast(t("svpChCreated"), { icon: "check" });
      document.dispatchEvent(new Event("svp-channel-change"));
    } catch (problem) {
      console.error("SuperVidPlayer could not create the channel", problem);
      error.textContent = t(problem.status === 409 ? "svpChUsernameTaken" : "svpChCreateFailed");
      make.disabled = false;
    }
  });
}

/**
 * Where someone writes. It asks a guest to sign in, and someone without a channel to create one.
 * send(text, channel) may throw; what was typed stays then. After their session ended, the button still works, and says it failed.
 */
function composer({ label, signIn, create, action, send, format = false, value = "", limit, cancel, signal, enter = false }) {
  const box = el("div", "svp-write");
  let blocked = ""; // why nothing can be sent now
  let broken = false; // their channel didn't load
  let ended = false; // their session ended
  let refit = () => {};
  /** The box stays and keeps what's typed, but sends nothing while `why` is set. */
  box.block = (why) => {
    blocked = why;
    if (!why && broken) void start();
    refit();
  };
  function draw(channel) { // without a channel, they can only type
    const input = el("textarea");
    input.rows = 1;
    input.dir = "auto";
    input.value = value;
    input.placeholder = label;
    input.setAttribute("aria-label", label);
    if (limit) input.maxLength = limit; // what the server takes
    const go = textButton("mx-btn mx-btn-filled", "send", action);
    const error = el("p", "svp-dialog-error");
    error.setAttribute("role", "alert");
    const fit = () => { input.style.height = "auto"; input.style.height = `${input.scrollHeight}px`; go.disabled = !ended && (Boolean(blocked) || !channel || !input.value.trim()); go.title = ended ? "" : blocked; };
    refit = fit;
    const submit = async () => {
      const text = input.value.trim();
      if (go.disabled) return;
      if (ended && (!text || !channel)) return void (error.textContent = t("errCommentProcess")); // their session ended
      if (!text) return;
      go.disabled = true;
      error.textContent = "";
      try {
        await send(text, channel);
        input.value = "";
        value = "";
      } catch (problem) {
        console.error("SuperVidPlayer could not send it", problem);
        error.textContent = t(problem.code === "duplicate_comment" || problem.status === 429 ? "errCommentProcess" : problem.code === "comments_disabled" ? "commentsOff" : "errCommentProcess");
      }
      fit();
    };
    input.addEventListener("input", () => { value = input.value; fit(); });
    input.addEventListener("keydown", (event) => {
      if (event.isComposing) return;
      const mark = format && (event.ctrlKey || event.metaKey) && !event.altKey && MARKS.find(([, , , , key]) => key && key === event.key.toLowerCase());
      if (mark) { event.preventDefault(); applyMark(input, mark[0]); }
      else if (event.key === "Enter" && (enter ? !event.shiftKey : event.ctrlKey || event.metaKey)) { event.preventDefault(); void submit(); }
      else if (event.key === "Escape" && cancel) { event.preventDefault(); cancel(); }
    });
    go.addEventListener("mousedown", (event) => event.preventDefault()); // the formatting tools come and go with the focus, which would move it away from the pointer
    go.addEventListener("click", submit);
    const stop = cancel && el("button", "mx-btn", t("svpCancel"));
    if (stop) { stop.type = "button"; stop.addEventListener("click", cancel); }
    const tools = format && el("div", "svp-write-tools", MARKS.map(([sign, , key, icon]) => {
      const button = el("button", "mx-icon-btn", ui.icon(icon));
      button.type = "button";
      button.title = t(key);
      button.setAttribute("aria-label", t(key));
      button.addEventListener("pointerdown", (event) => event.preventDefault()); // keeps what's selected
      button.addEventListener("click", () => applyMark(input, sign));
      return button;
    }));
    if (tools) { tools.setAttribute("role", "group"); tools.setAttribute("aria-label", t("svpFmtToolbar")); }
    box.replaceChildren(el("div", "svp-write-box", [channel ? avatar(channel.name, channel.profilePictureUrl, "mx-avatar-sm") : avatar("", "", "mx-avatar-sm"), input, emojiButton(input)]), el("div", "svp-write-end", [tools || null, el("span", "svp-player-space"), stop || null, go]), error);
    requestAnimationFrame(fit);
    return input;
  }
  async function start() {
    if (!broken) box.replaceChildren(bone("svp-write-bone"));
    broken = false;
    await settings.ready;
    ended = settings.invalid();
    if (ended) return void draw(keptChannel()); // it stays as signed in, and sending fails
    if (!settings.signedIn()) {
      const link = el("a", "mx-btn mx-btn-filled", [ui.icon("log-in"), el("span", "", signIn)]);
      link.href = window.SVPPages.signin({ continue: location.pathname + location.search });
      return void box.replaceChildren(link);
    }
    try {
      const channel = await myChannel();
      if (channel) return void draw(channel);
      const make = textButton("mx-btn mx-btn-filled", "user-round-plus", create);
      make.addEventListener("click", () => createChannel(make));
      box.replaceChildren(make);
    } catch (error) {
      console.error("SuperVidPlayer could not load the channel", error);
      const retry = textButton("mx-btn", "refresh-cw", t("svpRetry"));
      retry.addEventListener("click", () => { retry.disabled = true; void start(); });
      broken = true;
      draw(null);
      box.append(retry);
    }
  }
  document.addEventListener("svp-channel-change", start, { signal });
  document.addEventListener("svp-settings-change", () => { if (ended !== settings.invalid()) void start(); }, { signal }); // their session can end, or come back, while they write
  void start().then(() => { if (cancel) box.querySelector("textarea")?.focus({ preventScroll: true }); });
  return box;
}

/* ------------------------------------------------------------- a small menu */
/** items: [[icon, text, act]] */
export function menuButton(label, items) {
  const button = el("button", "mx-icon-btn svp-small-more", ui.icon("more-vertical"));
  button.type = "button";
  button.dataset.svpOpens = "";
  button.setAttribute("aria-label", label);
  button.setAttribute("aria-haspopup", "menu");
  button.setAttribute("aria-expanded", "false");
  button.addEventListener("click", (event) => toggle(event, button, (focus) => {
    const panel = el("div", "mx-menu svp-topbar-menu svp-card-menu");
    panel.setAttribute("role", "menu");
    panel.setAttribute("aria-label", label);
    let layer;
    panel.append(...items().filter(Boolean).map(([icon, text, act]) => {
      const item = textButton("mx-menu-item", icon, text);
      item.setAttribute("role", "menuitem");
      item.dataset.value = icon;
      item.addEventListener("click", () => { closeLayer(layer, true); void act(button); });
      return item;
    }));
    layer = openLayer({ anchor: () => button, panel, place: near, focus, keep: true });
  }));
  return button;
}
export function note(icon, title, body, action) {
  const mark = el("span", "mx-shape mx-shape-cookie", ui.icon(icon));
  mark.setAttribute("aria-hidden", "true");
  return el("div", "mx-empty svp-watch-note", [mark, el("h3", "", title), body ? el("p", "", body) : null, action || null]);
}

/* ------------------------------------------------------------- comments */
/** Fills `panel` with the comments of a video, or of a post. With `comment` (an id), only that one and its replies show first. */
export function openComments(panel, video, { seek = null, signal, target = "video", onCount, comment: linked = "" }) {
  const [path, name] = target === "post" ? ["/comments", "postId"] : ["/video-comments", "videoId"];
  let sort = "top";
  let cursor = null;
  let loading = null;
  let total = 0;
  let alone = false; // only the linked comment shows
  const heading = el("h2", "", t("watchComments"));
  heading.setAttribute("role", "status");
  const sorts = choiceChips(t("commentsSort"), ["top", "newest", "oldest"].map((value) => [value, t(`commentsSort_${value}`)]), sort, (value) => { sort = value; void reload(); });
  const all = textButton("mx-btn svp-comments-all", "messages-square", t("svpCommentsAll"));
  all.hidden = true;
  all.addEventListener("click", () => { void reload(); heading.tabIndex = -1; heading.focus({ preventScroll: true }); });
  const list = el("ul", "svp-comments");
  const end = el("div", "svp-comments-end");
  const post = async (text, channel, parent) => {
    const { comment } = await request(path, { method: "POST", body: { [name]: video.id, channelId: channel.id, content: text, ...(parent && { parentId: parent.id }) } });
    if (comment.held) ui.toast(t("commentHeldNotice"), { icon: "clock" });
    return comment;
  };
  const say = () => { if (alone) return; heading.textContent = total ? count(total, "svpCommentsOne", "commentsCount") : t("watchComments"); onCount?.(total); };
  const off = () => panel.replaceChildren(note("message-square-off", t("commentsOff")));
  if (video.commentsEnabled === false || settings.managed().comments) return void off();
  const write = composer({
    label: t("commentAdd"), signIn: t("commentSignIn"), create: t("commentCreateChannel"), action: t("commentPost"), format: true, limit: 10000, signal,
    async send(text, channel) {
      const comment = await post(text, channel);
      list.querySelector(".svp-watch-note")?.closest("li").remove();
      list.prepend(thread(comment, []));
      total++;
      say();
    },
  });
  panel.replaceChildren(el("div", "svp-tab-head", [heading, sorts]), write, all, list, end);

  function row(comment, root) {
    const item = el("li", "svp-comment");
    item.dataset.comment = comment.id;
    const text = el("div", "svp-comment-text", richText(comment.content || "", seek));
    text.dir = "auto";
    const when = el("time", "svp-comment-when", timeAgo(comment.createdAt));
    when.dateTime = comment.createdAt;
    when.title = fullDate(comment.createdAt);
    const flags = el("div", "svp-result-badges");
    const flag = (icon, key) => el("span", "svp-result-badge", [ui.icon(icon), el("span", "", t(key))]);
    const drawFlags = () => {
      flags.replaceChildren(...[comment.pinned && flag("pin", "commentPinned"), comment.hearted && flag("heart", "commentHearted"), comment.held && flag("clock", "commentHeld"), comment.hidden && flag("eye-off", "commentHidden")].filter(Boolean));
      flags.hidden = !flags.childElementCount;
    };
    drawFlags();
    const vote = (value, icon, key, amount) => {
      const button = el("button", "svp-vote", [ui.icon(icon), el("span", "", "")]);
      button.type = "button";
      const draw = () => {
        button.setAttribute("aria-pressed", String(comment.selectedReaction === value));
        wordsOf(button).textContent = compact(comment[amount] || 0);
        button.setAttribute("aria-label", `${t(key)}: ${compact(comment[amount] || 0)}`);
      };
      draw();
      button.addEventListener("click", () => {
        comment.likes ||= 0;
        comment.dislikes ||= 0;
        void saveVote(comment, value, {
          fields: { 1: "likes", [-1]: "dislikes" }, message: "SuperVidPlayer could not rate the comment", paint: () => votes.forEach((other) => other.draw()),
          async send(reaction) { await request(path, { method: "PATCH", headers: voter(), body: { commentId: comment.id, action: "react", reaction } }); },
        });
      });
      return { button, draw };
    };
    const votes = [vote(1, "thumbs-up", "watchLike", "likes"), vote(-1, "thumbs-down", "watchDislike", "dislikes")];
    const place = el("div", "svp-comment-place");
    const reply = textButton("svp-vote", "reply", t("commentReply"));
    reply.addEventListener("click", () => {
      if (place.childElementCount) return place.replaceChildren();
      place.replaceChildren(composer({
        label: t("commentReplyPlaceholder"), signIn: t("commentSignIn"), create: t("commentCreateChannel"), action: t("commentReply"), format: true, limit: 10000, signal,
        value: comment.id !== root.id && comment.authorHandle ? `@${comment.authorHandle} ` : "", cancel: () => { place.replaceChildren(); reply.focus({ preventScroll: true }); },
        async send(content, channel) {
          const answer = await post(content, channel, comment);
          place.replaceChildren();
          const holder = list.querySelector(`[data-thread="${CSS.escape(root.id)}"]`);
          holder.add(answer);
        },
      }));
    });
    const patch = (action, extra) => request(path, { method: "PATCH", body: { commentId: comment.id, action, ...extra } });
    const moderate = (action, change) => async () => {
      try {
        await patch(action);
        Object.assign(comment, change);
        if (change.pinned) for (const other of list.querySelectorAll(".svp-comment")) if (other !== item) other.unpin?.();
        drawFlags();
      } catch (error) { failed("change the comment", error); }
    };
    item.unpin = () => { comment.pinned = false; drawFlags(); };
    function edit() {
      const input = field("textarea", t("commentPost"), comment.content);
      const save = textButton("mx-btn mx-btn-filled", "check", t("save"));
      const cancel = el("button", "mx-btn", t("svpCancel"));
      cancel.type = "button";
      const stop = () => { text.replaceChildren(...richText(comment.content, seek)); };
      cancel.addEventListener("click", stop);
      save.addEventListener("click", async () => {
        const content = input.input.value.trim();
        if (!content) return input.input.focus();
        save.disabled = true;
        try { await patch("edit", { content }); comment.content = content; edited.hidden = false; stop(); } catch (error) { failed("edit the comment", error, "errCommentEdit"); save.disabled = false; }
      });
      text.replaceChildren(input.box, el("div", "svp-cover-actions", [cancel, save]));
      input.input.focus();
    }
    const edited = el("span", "svp-comment-when", `(${t("commentEdited")})`);
    edited.hidden = !comment.edited;
    const remove = (button) => confirm({
      id: "svpCommentModal", icon: "trash-2", title: t("commentDeleteTitle"), body: t("commentDeleteBody"), action: t("svpDelete"), returnTo: button, fail: "svpErrDelComment",
      async act() {
        await request(`${path}?${new URLSearchParams({ commentId: comment.id })}`, { method: "DELETE" });
        if (comment.id === root.id) { item.closest("[data-thread]").remove(); total = Math.max(0, total - 1); say(); if (!list.childElementCount) empty(); }
        else item.closest("[data-thread]").drop(comment.id);
      },
    });
    const more = menuButton(t("playerMoreOptions"), () => [
      comment.canModerate && comment.id === root.id && [comment.pinned ? "pin-off" : "pin", t(comment.pinned ? "commentUnpin" : "commentPin"), moderate(comment.pinned ? "unpin" : "pin", { pinned: !comment.pinned })],
      comment.canModerate && [comment.hearted ? "heart-off" : "heart", t(comment.hearted ? "commentUnheart" : "commentHeart"), moderate(comment.hearted ? "unheart" : "heart", { hearted: !comment.hearted })],
      comment.canModerate && !comment.isOwner && [comment.hidden ? "eye" : "eye-off", t(comment.hidden ? "svpCommentShow" : "commentHide"), moderate(comment.hidden ? "unhide" : "hide", { hidden: !comment.hidden })],
      ["copy", t("svpShareCopy"), async () => { try { await navigator.clipboard.writeText(comment.content); ui.toast(t("svpShareCopied"), { icon: "check" }); } catch (error) { failed("copy the comment", error, "couldNotCopy"); } }],
      comment.isOwner && ["pencil", t("svpEdit"), edit],
      (comment.isOwner || comment.canModerate) && ["trash-2", t("svpDelete"), remove],
      !comment.isOwner && ["flag", t("menuReport"), (button) => openReport(video, button, (reason, explanation) => patch("report", { reason, explanation }))],
    ]);
    item.append(
      channelPicture(comment.authorChannelId, comment.authorName, comment.authorHandle, comment.authorAvatar, "mx-avatar-sm"),
      el("div", "svp-comment-body", [
        el("div", "svp-comment-head", [commentName(comment, { channelId: video.channelId, channelName: video.channelName || video.channel?.name, target: video.id }), comment.authorVerified ? verified() : null, comment.creator ? el("span", "svp-result-badge is-creator", t("svpChatCreator")) : null, when, edited]),
        flags, text,
        el("div", "svp-comment-actions", [...votes.map(({ button }) => button), reply]),
        place,
      ]),
      more,
    );
    return item;
  }
  // A comment and its replies
  function thread(comment, replies) {
    const holder = el("li", "svp-thread");
    holder.dataset.thread = comment.id;
    const answers = el("ul", "svp-comments is-replies");
    answers.hidden = true;
    const open = textButton("mx-btn mx-btn-text", "chevron-down", "");
    open.setAttribute("aria-expanded", "false");
    const draw = () => {
      open.hidden = !replies.length;
      wordsOf(open).textContent = t(answers.hidden ? "commentShowReplies" : "commentHideReplies", { n: compact(replies.length) });
      open.setAttribute("aria-expanded", String(!answers.hidden));
    };
    const show = (on) => {
      answers.hidden = !on;
      if (on && !answers.childElementCount) answers.append(...replies.map((reply) => row(reply, comment)));
      draw();
    };
    open.addEventListener("click", () => show(answers.hidden));
    holder.add = (reply) => { if (answers.childElementCount || !replies.length) answers.append(row(reply, comment)); replies.push(reply); show(true); };
    holder.show = () => show(true);
    holder.drop = (id) => { replies = replies.filter((reply) => reply.id !== id); answers.querySelector(`[data-comment="${CSS.escape(id)}"]`)?.remove(); draw(); };
    draw();
    const top = el("ul", "svp-comments", row(comment, comment));
    holder.append(top, open, answers);
    return holder;
  }
  const empty = () => list.replaceChildren(el("li", "", note("message-square", t("commentsEmpty"))));
  async function more() {
    if (loading) return;
    const own = loading = new AbortController();
    const from = cursor;
    end.replaceChildren(...Array.from({ length: from ? 1 : 3 }, () => el("div", "svp-comment", [bone("mx-skeleton-circle svp-comment-bone"), el("div", "svp-result-text", [bone("svp-bone is-name"), bone("svp-bone")])])));
    try {
      const params = new URLSearchParams({ [name]: video.id, sort, ...(from && { cursor: from }), ...(linked && { comment: linked }) });
      const data = await request(`${path}?${settings.comments(params)}`, { headers: voter(), signal: AbortSignal.any([signal, own.signal, AbortSignal.timeout(20000)]) });
      if (loading !== own) return;
      write.block("");
      cursor = data.nextCursor;
      total = data.total;
      const found = data.highlighted;
      linked = "";
      alone = Boolean(found);
      all.hidden = !alone;
      say();
      const roots = data.comments.filter((comment) => !comment.parentId);
      const ids = new Map(data.comments.map((comment) => [comment.id, comment]));
      const rootOf = (comment) => { const seen = new Set(); while (comment?.parentId && !seen.has(comment.id)) { seen.add(comment.id); comment = ids.get(comment.parentId); } return comment; };
      list.append(...roots.map((root) => thread(root, data.comments.filter((comment) => comment.parentId && rootOf(comment)?.id === root.id))));
      if (!list.childElementCount) empty();
      end.replaceChildren();
      loading = null;
      if (found) reach(found);
      watcher.disconnect();
      if (cursor) watcher.observe(end);
    } catch (error) {
      if (signal.aborted || loading !== own) return;
      loading = null;
      if (linked && error.status === 404) { linked = ""; return void more(); } // it was removed: the others show
      if (error.code === "comments_disabled") return off();
      if (["comments_blocked", "organization_blocked"].includes(error.code)) { void settings.refresh(); return off(); } // turned off since the page opened
      console.error("SuperVidPlayer could not load the comments", error);
      if (!from) write.block(t("svpCommentsFailed")); // the box stays, but nothing is posted until they load
      const retry = textButton("mx-btn mx-btn-filled", "refresh-cw", t("svpRetry"));
      retry.addEventListener("click", () => void more());
      end.replaceChildren(note("cloud-off", t("svpCommentsFailed"), t("svpCheckConnection"), retry));
    }
  }
  function reach(id) {
    const find = () => list.querySelector(`[data-comment="${CSS.escape(id)}"]`);
    if (!find()) list.firstElementChild?.show(); // it's a reply
    const item = find();
    item?.classList.add("is-found");
    item?.scrollIntoView({ block: "nearest", behavior: "instant" });
  }
  const watcher = new IntersectionObserver((entries) => { if (entries.some((entry) => entry.isIntersecting) && cursor) void more(); }, { rootMargin: "500px" });
  signal.addEventListener("abort", () => watcher.disconnect());
  function reload() {
    loading?.abort();
    loading = null;
    cursor = null;
    list.replaceChildren();
    return more();
  }
  void settings.ready.then(() => (settings.managed().comments ? off() : more()));
}

/* ------------------------------------------------------------- the chat of a premiere */
const EMOJIS = ["❤️", "🎉", "🔥", "😂"];
/** Fills `panel` with the live chat. `visible()` says whether the tab shows, since it only asks for messages then. */
export function openChat(panel, video, { seek, visible, watching, signal }) {
  const messages = new Map(); // id -> its row
  let last = "";
  let timer = 0;
  let first = true;
  let totals = null;
  let moderator = false;
  const watchers = el("p", "svp-result-facts");
  const pinned = el("div", "svp-chat-pinned");
  pinned.hidden = true;
  const list = el("ul", "svp-chat-list");
  list.tabIndex = 0;
  list.setAttribute("role", "log");
  list.setAttribute("aria-label", t("svpChatTitle"));
  const jump = textButton("mx-btn mx-btn-filled svp-chat-jump", "arrow-down", t("svpChatNewMessages"));
  jump.hidden = true;
  const sky = el("div", "svp-chat-sky");
  sky.setAttribute("aria-hidden", "true");
  const status = el("p", "svp-dialog-error");
  status.setAttribute("role", "status");
  const emojis = el("div", "svp-chat-emojis", EMOJIS.map((emoji) => {
    const button = el("button", "mx-icon-btn", emoji);
    button.type = "button";
    button.setAttribute("aria-label", t("svpChatReactWith", { emoji }));
    button.addEventListener("click", async () => {
      float(emoji);
      try { const data = await request("/live-chat/react", { method: "POST", headers: voter(), body: { videoId: video.id, emoji } }); totals = data.reactions || totals; } catch (error) { failed("send the reaction", error, "svpErrRate"); }
    });
    return button;
  }));
  emojis.setAttribute("role", "group");
  emojis.setAttribute("aria-label", t("svpChatReact"));
  const write = composer({
    label: t("svpChatPlaceholder"), signIn: t("svpChatSignIn"), create: t("svpChatCreateChannel"), action: t("svpChatSend"), limit: 500, signal, enter: true,
    async send(content, channel) {
      const { message } = await request("/live-chat", { method: "POST", body: { videoId: video.id, channelId: channel.id, content } });
      add(message);
      list.scrollTop = list.scrollHeight;
    },
  });
  const foot = el("div", "svp-chat-foot", [status, emojis, write]);
  panel.replaceChildren(el("div", "svp-tab-head", [el("h2", "", t("svpChatPremiereBadge")), watchers]), pinned, el("div", "svp-chat-window", [list, sky, jump]), foot);
  const atEnd = () => list.scrollHeight - list.scrollTop - list.clientHeight < 80;
  jump.addEventListener("click", () => { list.scrollTo({ top: list.scrollHeight, behavior: "smooth" }); jump.hidden = true; });
  list.addEventListener("scroll", () => { if (atEnd()) jump.hidden = true; }, { passive: true });

  function float(emoji) {
    if (window.SVPSettings.calm() || sky.childElementCount > 40) return;
    const node = el("span", "", emoji);
    node.style.left = `${10 + Math.random() * 80}%`;
    node.addEventListener("animationend", () => node.remove());
    sky.append(node);
  }
  function add(message) {
    if (messages.has(message.id)) return;
    if (message.id > last) last = message.id;
    const when = el("time", "svp-comment-when", new Intl.DateTimeFormat(ui.locale, { hour: "numeric", minute: "2-digit", hour12: true }).format(new Date(message.createdAt || message.id.split("~")[0])));
    const row = el("li", "svp-chat-message", [
      avatar(message.authorName, message.authorAvatar, "mx-avatar-sm"),
      el("div", "", [
        el("div", "svp-comment-head", [own(message.authorName), message.authorVerified ? verified() : null, message.creator ? el("span", "svp-result-badge is-creator", t("svpChatCreator")) : null, when, message.held ? el("span", "svp-comment-when", t("svpChatHeld")) : null]),
        (() => { const text = el("div", "svp-comment-text", richText(message.content || "", seek)); text.dir = "auto"; return text; })(),
      ]),
      moderator || message.canDelete || message.isOwner ? menuButton(t("playerMoreOptions"), () => [
        moderator && ["pin", t("svpChatPin"), () => pin(message.id)],
        (message.canDelete || message.isOwner || moderator) && ["trash-2", t("svpChatDelete"), async () => {
          try { await request(`/live-chat?${new URLSearchParams({ videoId: video.id, messageId: message.id })}`, { method: "DELETE" }); drop(message.id); } catch (error) { failed("delete the message", error, "svpErrDelMessage"); }
        }],
      ]) : null,
    ]);
    messages.set(message.id, row);
    list.append(row);
  }
  function drop(id) { messages.get(id)?.remove(); messages.delete(id); }
  async function pin(messageId) {
    try { drawPinned((await request("/live-chat/pin", { method: "POST", body: { videoId: video.id, messageId } })).pinned); } catch (error) { failed("pin the message", error, "svpErrPin"); }
  }
  function drawPinned(message) {
    pinned.hidden = !message;
    if (!message || pinned.dataset.id === message.id) return void (message || delete pinned.dataset.id);
    pinned.dataset.id = message.id;
    const text = el("div", "svp-comment-text", richText(message.content || "", seek));
    text.dir = "auto";
    const off = el("button", "mx-icon-btn", ui.icon("pin-off"));
    off.type = "button";
    off.setAttribute("aria-label", t("svpChatUnpin"));
    off.addEventListener("click", () => pin(null));
    pinned.replaceChildren(ui.icon("pin"), el("div", "", [own(message.authorName), text]), ...(moderator ? [off] : []));
  }
  async function poll() {
    clearTimeout(timer);
    if (signal.aborted) return;
    let wait = 2000;
    if (visible() && !document.hidden) {
      try {
        const data = await request(`/live-chat?${settings.comments(new URLSearchParams({ videoId: video.id, after: last }))}`, { headers: voter(), signal: AbortSignal.any([signal, AbortSignal.timeout(12000)]) });
        if (signal.aborted) return;
        status.textContent = "";
        moderator = data.canModerate;
        const stay = first || atEnd();
        for (const message of data.messages) add(message);
        for (const id of messages.keys()) if (id >= data.visible.from && !data.visible.ids.includes(id) && id < last) drop(id);
        if (data.messages.length) { if (stay) list.scrollTop = list.scrollHeight; else jump.hidden = false; }
        list.classList.toggle("is-empty", !messages.size);
        list.dataset.empty = t("svpChatEmpty");
        if (totals) for (const emoji of EMOJIS) for (let index = Math.min(6, (data.reactions[emoji] || 0) - (totals[emoji] || 0)); index > 0; index--) setTimeout(() => float(emoji), Math.random() * 1500);
        totals = data.reactions;
        drawPinned(data.pinned);
        watchers.textContent = data.watching ? t("svpWtWatching", { n: compact(data.watching) }) : "";
        watching?.(data.watching);
        first = false;
        if (!data.enabled || data.ended) { foot.replaceChildren(el("p", "svp-search-explain", t(data.enabled ? "svpChatEnded" : "svpChatOff"))); wait = 0; }
      } catch (error) {
        if (signal.aborted) return;
        console.error("SuperVidPlayer could not load the chat", error);
        status.textContent = t("svpChatLoadFailed");
        wait = 5000;
      }
    }
    if (wait) timer = setTimeout(poll, wait);
  }
  signal.addEventListener("abort", () => clearTimeout(timer));
  void settings.ready.then(poll);
}
