/*!
 * New SuperVidPlayer posts, on a channel's page: text, pictures, polls, quizzes, notes, videos and reposts, with
 * likes and comments. A channel's owner can also write, edit, pin and delete them here: a new post is Text, Image, Poll,
 * Quiz or Video. openPostFromVideo() writes one about a video, from Share.
 * What people wrote is always drawn as text, never as HTML.
 */
import { postVoter } from "./svp-follow.js";
import { createChannel, fullDate, menuButton, myChannel, openComments, richText } from "./svp-comments.js";
import { IMAGE_TYPES, chooseVideo, openPhotos, readImage } from "./svp-post-media.js";
import { openDialog, request, timeAgo, whatFailed } from "./svp-search.js";
import { keptChannel, lost } from "./svp-session.js";
import { avatar, channelLink, clock, confirm, count, el, field, openReport, openShare, own, picture, safeMedia, textButton, verified, watch, watchLink, wordsOf } from "./svp-videos.js";
import { vote as saveVote } from "./svp-votes.js";

const ui = window.MunetiosExpressive;
const settings = window.SVPSettings;
const t = (key, vars) => ui.t(key, vars);
const number = (value) => new Intl.NumberFormat(ui.locale).format(value);
const compact = (value) => new Intl.NumberFormat(ui.locale, { notation: "compact", maximumFractionDigits: 1 }).format(value);
const safeImage = (url) => /^data:image\/(png|jpeg|webp|gif);base64,/i.test(url || "") || Boolean(safeMedia(url));
const imagesOf = (post) => [post.image, ...(post.images || [])].filter(safeImage);
function failed(what, error, key = "svpErrSave") {
  console.error(`SuperVidPlayer could not ${what}`, error);
  ui.toast(whatFailed(key, error), { type: "error" });
}
export function askSignIn(title, returnTo) {
  const signIn = el("a", "mx-btn mx-btn-filled", t("signIn"));
  signIn.href = window.SVPPages.signin({ continue: location.pathname + location.search });
  openDialog("svpSignInModal", "log-in", title, [], [signIn], returnTo, { keep: true });
}

export async function loadPosts(channelId, signal) {
  const { posts } = await request(`/posts?${new URLSearchParams({ channel: channelId })}`, { headers: postVoter(), signal });
  return posts || [];
}
export const postAddress = (post) => window.SVPPages.channel({ c: post.channel?.username ? `@${post.channel.username}` : post.channelId, tab: "posts", post: post.id });

/* ------------------------------------------------------------- pictures */
function viewImages(images, start, returnTo) {
  let at = start;
  const image = el("img");
  const place = el("p", "svp-viewer-count");
  place.setAttribute("role", "status");
  const round = (icon, key, act) => {
    const button = el("button", "mx-icon-btn liquid-glass", ui.icon(icon));
    button.type = "button";
    button.setAttribute("aria-label", t(key));
    button.addEventListener("click", act);
    return button;
  };
  const show = (index) => {
    at = (index + images.length) % images.length;
    image.src = images[at];
    image.alt = place.textContent = t("svpPostImageOf", { n: number(at + 1), total: number(images.length) });
  };
  const close = round("x", "close", () => window.MunetiosUI.closeModal(modal));
  close.classList.add("is-close");
  const many = images.length > 1;
  const box = el("div", "svp-viewer", [image, close, ...(many ? [round("chevron-left", "previous", () => show(at - 1)), round("chevron-right", "next", () => show(at + 1)), place] : [])]);
  box.setAttribute("role", "dialog");
  box.setAttribute("aria-modal", "true");
  box.setAttribute("aria-label", t("svpPostImage"));
  if (many) {
    box.addEventListener("keydown", (event) => {
      const step = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
      if (step) show(at + step * (getComputedStyle(box).direction === "rtl" ? -1 : 1));
    });
  }
  const modal = el("div", "mu-modal svp-viewer-modal", box);
  modal.id = "svpImageModal";
  modal.hidden = true;
  show(start);
  returnTo.focus({ preventScroll: true });
  window.MunetiosUI.openModal(modal);
}
function gallery(images) {
  if (!images.length) return null;
  const tiles = images.length > 4 ? images.slice(0, 4) : images; // the last one says how many more there are
  return el("div", `svp-post-images is-${tiles.length}`, tiles.map((source, index) => {
    const image = el("img");
    image.src = source;
    image.alt = "";
    image.loading = "lazy";
    const tile = el("button", "", [image, index === 3 && images.length > 4 ? el("span", "svp-post-more", `+${number(images.length - 4)}`) : null]);
    tile.type = "button";
    tile.setAttribute("aria-label", t("svpPostImageOf", { n: number(index + 1), total: number(images.length) }));
    tile.addEventListener("click", () => viewImages(images, index, tile));
    return tile;
  }));
}

/* ------------------------------------------------------------- one post */
const badge = (icon, key) => el("span", "svp-result-badge", [ui.icon(icon), el("span", "", t(key))]);
/** Long text shows a few lines first. */
function longText(value) {
  const text = el("div", "svp-post-text", richText(value, null));
  text.dir = "auto";
  const more = textButton("mx-btn mx-btn-text", "chevron-down", t("watchShowMore"));
  more.hidden = true;
  more.setAttribute("aria-expanded", "false");
  more.addEventListener("click", () => {
    const open = text.classList.toggle("is-open");
    more.setAttribute("aria-expanded", String(open));
    wordsOf(more).textContent = t(open ? "watchShowLess" : "watchShowMore");
  });
  // Measured once it's on the page
  new ResizeObserver((_, observer) => { if (!text.offsetWidth) return; observer.disconnect(); more.hidden = text.scrollHeight <= text.clientHeight + 2; }).observe(text);
  return el("div", "svp-post-words", [text, more]);
}
function noteOf(post) {
  if (!post.note) return null;
  const title = post.note.title ? el("h4", "", own(post.note.title)) : null;
  return el("section", "svp-post-note", [badge("notebook-pen", "svpPostFromSupaNotes"), title, post.note.text ? longText(post.note.text) : null]);
}
function videoOf(video) {
  const link = el("a", "svp-post-video", [
    el("span", "svp-result-thumb", picture(safeMedia(video.thumbnail), () => el("span", "svp-result-blank", ui.icon("play")))),
    el("span", "svp-post-video-name", [ui.icon("play"), own(video.title)]),
  ]);
  link.href = watchLink(video.id);
  link.addEventListener("click", (event) => {
    if (event.button || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return; // a new tab or window
    event.preventDefault();
    watch(video.id);
  });
  return link;
}
function repostOf(original) {
  if (!original) return el("div", "svp-post-embed is-missing", [ui.icon("eye-off"), el("span", "", t("svpPostUnavailable"))]);
  return el("div", "svp-post-embed", [
    el("div", "svp-post-by", [avatar(original.channel?.name, original.channel?.profilePictureUrl, "mx-avatar-sm"), channelLink(original.channelId, original.channel?.name, original.channel?.username), original.channel?.verified ? verified() : null]),
    original.content ? longText(original.content) : null,
    gallery(imagesOf(original)),
    noteOf(original),
    ...(original.videos || []).map(videoOf),
    ["poll", "quiz"].includes(original.type) ? badge(original.type === "quiz" ? "circle-help" : "chart-bar", original.type === "quiz" ? "svpPostQuiz" : "svpPostPoll") : null,
  ]);
}

function pollOf(post) {
  const quiz = post.type === "quiz";
  const box = el("div", "svp-poll");
  box.setAttribute("role", "group");
  box.setAttribute("aria-label", t(quiz ? "svpPostQuiz" : "svpPostPoll"));
  const pictures = post.options.map((_, index) => (safeImage(post.optionImages?.[index]) ? post.optionImages[index] : ""));
  const pictured = pictures.some(Boolean); // the answers are cards with a picture then
  box.classList.toggle("has-images", pictured);
  const foot = el("p", "svp-result-facts");
  foot.setAttribute("role", "status");
  let busy = false;
  function draw() {
    const chosen = Number.isInteger(post.selectedOption) ? post.selectedOption : null;
    const right = Number.isInteger(post.correctOption) ? post.correctOption : null;
    const votes = post.options.map((_, index) => Number(post.votes?.[index]) || 0);
    const total = votes.reduce((sum, value) => sum + value, 0);
    const focused = [...box.children].indexOf(document.activeElement);
    box.replaceChildren(...post.options.map((label, index) => {
      const share = chosen !== null && total ? votes[index] / total : 0;
      const mark = chosen === null ? null : quiz && index === right ? "circle-check" : index === chosen ? (quiz && right !== null ? "circle-x" : "check") : null;
      const words = [mark && ui.icon(mark), own(label), chosen === null ? null : el("span", "svp-poll-share", new Intl.NumberFormat(ui.locale, { style: "percent" }).format(share))];
      const image = pictures[index] ? el("img") : pictured ? el("span", "svp-poll-blank", ui.icon("image")) : null;
      if (pictures[index]) Object.assign(image, { src: pictures[index], alt: "", loading: "lazy" });
      const option = el("button", "svp-poll-option", [el("span", "svp-poll-fill"), ...(pictured ? [image, el("span", "svp-poll-words", words)] : words)]);
      option.type = "button";
      option.style.setProperty("--share", `${share * 100}%`);
      option.setAttribute("aria-pressed", String(index === chosen));
      option.classList.toggle("is-right", quiz && chosen !== null && index === right);
      option.classList.toggle("is-wrong", quiz && index === chosen && right !== null && index !== right);
      option.disabled = quiz && chosen !== null;
      option.addEventListener("click", () => void vote(index));
      return option;
    }));
    if (focused >= 0) box.children[focused].focus({ preventScroll: true });
    foot.textContent = [count(total, "svpPostVotesOne", "svpPostVotesOther"), quiz && chosen !== null && right !== null ? t(chosen === right ? "svpPostCorrect" : "svpPostIncorrect") : ""].filter(Boolean).join(" · ");
  }
  async function vote(index) {
    if (busy || post.selectedOption === index) return;
    busy = true;
    const before = { votes: post.votes, selectedOption: post.selectedOption };
    post.votes = post.options.map((_, at) => (Number(before.votes?.[at]) || 0) + Number(at === index) - Number(at === before.selectedOption));
    post.selectedOption = index;
    draw();
    try {
      const { post: next } = await request("/posts", { method: "PATCH", headers: postVoter(true), body: { postId: post.id, action: "answer", optionIndex: index } });
      Object.assign(post, { votes: next.votes || post.votes, correctOption: next.correctOption ?? post.correctOption, selectedOption: next.selectedOption ?? index });
    } catch (error) {
      Object.assign(post, before);
      failed("save the vote", error, "svpPostVoteFailed");
    }
    busy = false;
    draw();
  }
  draw();
  return el("div", "svp-poll-box", [box, foot]);
}

/**
 * `signal` ends what the card is doing. `changed(kind)` runs after "pin" or "delete".
 * `preview` leaves out comments and the owner's choices: the card opens the post on the Posts tab.
 */
export function postCard(post, { signal, changed, preview = false }) {
  const item = el("li", "svp-post liquid-glass");
  item.dataset.post = post.id;
  item.dataset.channel = post.channelId || "";
  const date = post.publishedAt || post.createdAt;
  const when = el("a", "svp-post-when", timeAgo(date));
  when.href = postAddress(post);
  when.title = fullDate(date);
  when.addEventListener("click", (event) => {
    if (event.button || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    window.SVPPages.go(when.href.slice(location.origin.length));
  });
  const edited = el("span", "", `(${t("commentEdited")})`);
  edited.hidden = !post.editedAt;
  const words = el("div", "svp-post-content");
  const drawWords = () => words.replaceChildren(...(post.content ? [longText(post.content)] : []));
  drawWords();

  const rate = (value, icon, key) => {
    const button = textButton("svp-vote", icon, "");
    const draw = () => {
      const amount = Number(post[`${value}Count`]) || 0;
      button.setAttribute("aria-pressed", String(post.selectedReaction === value));
      wordsOf(button).textContent = compact(amount);
      button.setAttribute("aria-label", `${t(key)}: ${compact(amount)}`);
    };
    button.addEventListener("click", () => {
      post.likeCount = Number(post.likeCount) || 0;
      post.dislikeCount = Number(post.dislikeCount) || 0;
      void saveVote(post, value, {
        fields: { like: "likeCount", dislike: "dislikeCount" }, message: "SuperVidPlayer could not rate the post", paint: () => rates.forEach((other) => other.draw()),
        async send(reaction) { await request("/posts", { method: "PATCH", headers: postVoter(true), body: { postId: post.id, action: "react", reaction, exact: true } }); },
      });
    });
    draw();
    return { button, draw };
  };
  const rates = [rate("like", "thumbs-up", "watchLike"), rate("dislike", "thumbs-down", "watchDislike")];

  const box = el("section", "svp-post-comments");
  box.hidden = true;
  box.setAttribute("aria-label", t("watchComments"));
  const talk = textButton("svp-vote", "message-square", "");
  const drawTalk = () => { wordsOf(talk).textContent = compact(Number(post.commentCount) || 0); talk.setAttribute("aria-label", `${t("watchComments")}: ${compact(Number(post.commentCount) || 0)}`); };
  drawTalk();
  talk.dataset.svpTalk = "";
  item.openComments = (on = true, comment = "") => {
    if (settings.managed().comments) return;
    if (comment) box.replaceChildren();
    box.hidden = !on;
    talk.setAttribute("aria-expanded", String(on));
    if (on && !box.childElementCount) openComments(box, post, { target: "post", signal, comment, onCount: (total) => { post.commentCount = total; drawTalk(); } });
  };
  talk.setAttribute("aria-expanded", "false");
  talk.addEventListener("click", () => (preview ? window.SVPPages.go(`${postAddress(post)}&comments=1`) : item.openComments(box.hidden)));
  const share = textButton("svp-vote", "share-2", t("share"));
  share.addEventListener("click", () => openShare(null, share, 0, {
    link: new URL(postAddress(post), location.origin).href, title: post.content?.split("\n")[0].slice(0, 120) || post.note?.title || post.channel?.name, by: post.channel?.name,
    art: avatar(post.channel?.name, post.channel?.profilePictureUrl, "mx-avatar-lg"),
  }));

  function edit() {
    const input = field("textarea", t("svpPostText"), post.content);
    const save = textButton("mx-btn mx-btn-filled", "check", t("save"));
    const cancel = el("button", "mx-btn", t("svpCancel"));
    cancel.type = "button";
    cancel.addEventListener("click", drawWords);
    save.addEventListener("click", async () => {
      const content = input.input.value.trim();
      if (!content && ["text", "idea"].includes(post.type)) return input.input.focus();
      save.disabled = true;
      try {
        await request("/posts", { method: "PATCH", body: { postId: post.id, action: "edit", content } });
        post.content = content;
        edited.hidden = false;
        drawWords();
      } catch (error) { failed("edit the post", error); save.disabled = false; }
    });
    words.replaceChildren(input.box, el("div", "svp-cover-actions", [cancel, save]));
    input.input.focus();
  }
  const pin = async () => {
    try { await request("/posts", { method: "PATCH", body: { postId: post.id, action: post.pinned ? "unpin" : "pin" } }); post.pinned = !post.pinned; changed?.("pin"); }
    catch (error) { failed("pin the post", error, "svpErrPin"); }
  };
  const manage = post.isOwner || post.canManage;
  const more = menuButton(t("playerMoreOptions"), () => [
    ["copy", t("svpChCopyLink"), async () => { try { await navigator.clipboard.writeText(new URL(postAddress(post), location.origin).href); ui.toast(t("linkCopied"), { icon: "link" }); } catch (error) { failed("copy the link", error, "couldNotCopy"); } }],
    preview ? null : ["repeat-2", t("svpPostRepost"), (button) => void openRepost(post, button)],
    manage && [post.pinned ? "pin-off" : "pin", t(post.pinned ? "commentUnpin" : "commentPin"), pin],
    manage && ["pencil", t("svpEdit"), edit],
    manage && ["trash-2", t("svpDelete"), (button) => confirm({
      id: "svpPostModal", icon: "trash-2", title: t("svpPostDeleteTitle"), body: t("svpPostDeleteBody"), action: t("svpDelete"), returnTo: button, fail: "svpErrDelPost",
      async act() { await request(`/posts?${new URLSearchParams({ postId: post.id })}`, { method: "DELETE" }); ui.toast(t("svpPostDeleted"), { icon: "trash-2" }); changed?.("delete"); },
    })],
    !manage && ["flag", t("menuReport"), (button) => openReport(null, button, (reason, explanation) => request("/posts", { method: "PATCH", body: { postId: post.id, action: "report", reason, explanation } }))],
  ]);

  item.append(...[
    post.pinned ? badge("pin", "commentPinned") : null,
    el("header", "svp-post-head", [
      avatar(post.channel?.name, post.channel?.profilePictureUrl, "mx-avatar-md"),
      el("div", "svp-result-text", [el("div", "svp-post-by", [own(post.channel?.name), post.channel?.verified ? verified() : null]), el("p", "svp-result-facts", [when, " ", edited])]),
      preview ? null : more,
    ]),
    words,
    gallery(imagesOf(post)),
    noteOf(post),
    ...(post.videos || []).map(videoOf),
    post.type === "repost" ? repostOf(post.repost) : null,
    ["poll", "quiz"].includes(post.type) && post.options?.length ? pollOf(post) : null,
    el("div", "svp-post-actions", [...rates.map(({ button }) => button), talk, share]),
    box,
  ].filter(Boolean));
  return item;
}

/* ------------------------------------------------------------- writing one, on your own channel */
const KINDS = [["text", "type", "svpPostText"], ["image", "image", "svpPostImage"], ["poll", "chart-bar", "svpPostPoll"], ["quiz", "circle-help", "svpPostQuiz"], ["video", "clapperboard", "svpPostVideo"]];
const round = (icon, label, act) => {
  const button = el("button", "mx-icon-btn", ui.icon(icon));
  button.type = "button";
  button.setAttribute("aria-label", label);
  if (act) button.addEventListener("click", act);
  return button;
};
/** The video a post is about, before it's shared. */
const chosenVideo = (video, actions = []) => {
  const thumb = el("span", "svp-result-thumb", picture(safeMedia(video.thumbnail), () => el("span", "svp-result-blank", ui.icon("play"))));
  if (video.durationSeconds) thumb.append(el("span", "svp-result-time", clock(video.durationSeconds)));
  const box = el("div", "svp-post-chosen", [thumb, el("div", "svp-result-text", [el("h3", "", own(video.title)), video.channelName ? el("p", "svp-result-facts", own(video.channelName)) : null, actions.length ? el("div", "svp-post-tools", actions) : null])]);
  box.dataset.video = video.id;
  return box;
};
let composers = 0;
/**
 * `about` is a video the post is for: there are no other kinds to choose then. `start` is the kind that's chosen first.
 * With `refuse`, everything works except posting, which always fails and sends nothing (see hiddenComposer).
 */
export function postComposer(channel, posted, { about = null, start = "text", refuse = false } = {}) {
  const id = `svpPostWrite${++composers}`;
  let kind = about ? "video" : start;
  let images = []; // for Image, and with a poll's or quiz's question
  let options = ["poll", "quiz"].includes(kind) ? [{ text: "", image: "" }, { text: "", image: "" }] : []; // a poll's or quiz's answers: { text, image }
  let right = -1; // a quiz's correct answer
  let video = about;
  const { box, input } = field("textarea", t("svpPostPlaceholder"));
  const tray = el("div", "svp-post-tray");
  const answers = el("div", "svp-post-poll");
  const clip = el("div", "svp-post-clip");
  const hint = el("p", "svp-search-explain");
  const error = el("p", "svp-dialog-error");
  error.setAttribute("role", "alert");
  const send = textButton("mx-btn mx-btn-filled", "send", t("svpPostPublish"));

  /* Pictures, from this device or from Munetios Photos */
  let give = null; // what gets the chosen files
  const picker = el("input");
  picker.type = "file";
  picker.accept = IMAGE_TYPES;
  picker.hidden = true;
  const take = async (files, use) => {
    const read = await Promise.allSettled(files.map(readImage));
    const lost = read.find((one) => one.status === "rejected");
    if (lost) failed("read the image", lost.reason, "svpYcImageFailed");
    use(read.filter((one) => one.status === "fulfilled").map((one) => one.value));
    draw();
  };
  picker.addEventListener("change", () => { const files = [...picker.files]; picker.value = ""; if (files.length) void take(files, give); });
  const fromDevice = (many, use) => { give = use; picker.multiple = many; picker.click(); };
  const fromPhotos = (button, use) => openPhotos(button, (blob) => void take([blob], use));
  const addImages = (list) => images.push(...list);
  const add = textButton("mx-btn", "image-plus", t("svpPostAddImage"));
  add.addEventListener("click", () => fromDevice(true, addImages));
  const photos = textButton("mx-btn", "images", t("svpPostFromPhotos"));
  photos.addEventListener("click", () => fromPhotos(photos, addImages));
  const choose = textButton("mx-btn", "clapperboard", t("svpPostChooseVideo"));
  const openChooser = (button) => chooseVideo(channel.id, button, (next) => { video = next; draw(); (clip.querySelector("button") || input).focus({ preventScroll: true }); });
  choose.addEventListener("click", () => openChooser(choose));

  const asks = () => ["poll", "quiz"].includes(kind);
  const filled = () => options.filter((option) => option.text.trim());
  function ready() {
    error.textContent = "";
    const words = input.value.trim();
    const answered = asks() && filled().length > 1 && words;
    hint.textContent = kind === "quiz" && !options[right]?.text.trim() ? t("svpPostPickCorrect") : "";
    send.disabled = !refuse && !({ text: words, image: images.length, poll: answered, quiz: answered && options[right]?.text.trim(), video })[kind];
  }

  function answer(option, index) {
    const n = number(index + 1);
    const words = field("input", t("svpPostOption", { n }), option.text);
    words.input.addEventListener("input", () => { option.text = words.input.value; ready(); });
    const use = ([image]) => { if (image) option.image = image; };
    const art = menuButton(t("svpPostOptionImage", { n }), () => [
      ["image-plus", t("svpPostAddImage"), () => fromDevice(false, use)],
      ["images", t("svpPostFromPhotos"), (button) => fromPhotos(button, use)],
      option.image && ["trash-2", t("svpChRemoveImage"), () => { option.image = ""; draw(); }],
    ]);
    const image = option.image ? el("img") : ui.icon("image-plus");
    if (option.image) Object.assign(image, { src: option.image, alt: "" });
    art.replaceChildren(image);
    art.classList.add("svp-post-option-image");
    let correct = null;
    if (kind === "quiz") {
      correct = round(index === right ? "circle-check" : "circle", t("svpPostMarkCorrect", { n }), () => { right = index; draw(); answers.querySelectorAll("[role=radio]")[index].focus({ preventScroll: true }); });
      correct.classList.add("svp-post-correct");
      correct.setAttribute("role", "radio");
      correct.setAttribute("aria-checked", String(index === right));
      correct.title = t("svpPostMarkCorrect", { n });
    }
    const remove = options.length > 2 ? round("x", t("svpPostRemoveOption", { n }), () => {
      options.splice(index, 1);
      if (right === index) right = -1;
      else if (right > index) right--;
      draw();
      answers.querySelectorAll("input")[Math.min(index, options.length - 1)].focus({ preventScroll: true });
    }) : null;
    return el("div", `svp-post-option${kind === "quiz" && index === right ? " is-right" : ""}`, [correct, words.box, art, remove]);
  }

  const tabs = el("div", "mx-tabs svp-post-kinds", [el("span", "mx-tabs-indicator"), ...KINDS.map(([value, icon, key]) => {
    const tab = textButton("", icon, t(key));
    tab.value = value;
    tab.setAttribute("role", "tab");
    tab.setAttribute("aria-controls", id);
    tab.setAttribute("aria-selected", String(value === kind));
    return tab;
  })]);
  tabs.setAttribute("role", "tablist");
  tabs.setAttribute("aria-label", t("svpPostKind"));
  const follow = () => { // Expressive UI marks the chosen tab, by click or arrow key
    const next = tabs.querySelector('[aria-selected="true"]')?.value;
    if (!next || next === kind) return;
    kind = next;
    if (asks() && !options.length) options = [{ text: "", image: "" }, { text: "", image: "" }];
    draw();
  };
  new MutationObserver(follow).observe(tabs, { subtree: true, attributes: true, attributeFilter: ["aria-selected"] });

  function draw() {
    box.querySelector(".mx-field-label").textContent = t(asks() ? "svpPostQuestion" : "svpPostPlaceholder");
    const pictures = asks() || kind === "image";
    tray.hidden = !pictures || !images.length;
    tray.replaceChildren(...images.map((source, index) => {
      const image = el("img");
      image.src = source;
      image.alt = t("svpPostImageOf", { n: number(index + 1), total: number(images.length) });
      return el("span", "", [image, round("x", t("svpChRemoveImage"), () => { images.splice(index, 1); draw(); add.focus({ preventScroll: true }); })]);
    }));
    add.hidden = photos.hidden = !pictures;
    answers.hidden = !asks();
    if (asks()) {
      const more = textButton("mx-btn", "plus", t("svpPostAddOption"));
      more.addEventListener("click", () => { options.push({ text: "", image: "" }); draw(); answers.querySelectorAll("input")[options.length - 1].focus(); });
      const list = el("div", "svp-post-options", options.map(answer));
      if (kind === "quiz") { list.setAttribute("role", "radiogroup"); list.setAttribute("aria-label", t("svpPostCorrectAnswer")); }
      answers.replaceChildren(list, hint, more);
    }
    clip.hidden = kind !== "video" || !video;
    choose.hidden = kind !== "video" || Boolean(video);
    if (!clip.hidden) {
      const change = textButton("mx-btn", "repeat", t("svpPostChangeVideo"));
      change.addEventListener("click", () => openChooser(change));
      const remove = round("x", t("svpPostRemoveVideo"), () => { video = null; draw(); choose.focus({ preventScroll: true }); });
      clip.replaceChildren(chosenVideo(video, about ? [] : [change, remove]));
    }
    ui.enhance(answers);
    ui.enhance(clip);
    ready();
  }
  input.addEventListener("input", ready);
  send.addEventListener("click", async () => {
    if (refuse) {
      error.textContent = t("svpPostUploadFailed");
      ui.toast(t("svpPostUploadFailed"), { type: "error" }); // the words above are hidden with the rest
      return;
    }
    const list = asks() ? filled() : null;
    const type = kind === "image" && images.length > 1 ? "images" : kind;
    const pictures = asks() || kind === "image" ? images : [];
    send.disabled = true;
    try {
      await request("/posts", { method: "POST", signal: AbortSignal.timeout(120000), body: {
        channelId: channel.id, type, content: input.value.trim(), visibility: "public",
        ...(list && { options: list.map((option) => option.text.trim()), ...(list.some((option) => option.image) && { optionImages: list.map((option) => option.image || null) }) }),
        ...(kind === "quiz" && { correctOption: list.indexOf(options[right]) }),
        ...(type === "images" ? { images: pictures } : pictures.length && { image: pictures[0], ...(pictures.length > 1 && { images: pictures.slice(1) }) }),
        ...(kind === "video" && { videos: [String(video.id)] }),
      } });
      input.value = "";
      images = [];
      options = asks() ? [{ text: "", image: "" }, { text: "", image: "" }] : [];
      right = -1;
      video = about;
      draw();
      ui.toast(t("svpPostPublished"), { icon: "check" });
      posted();
    } catch (problem) {
      console.error("SuperVidPlayer could not share the post", problem);
      error.textContent = t("svpPostUploadFailed");
      send.disabled = false;
    }
  });
  const body = el("div", "svp-post-body", [el("div", "svp-post-write-row", [avatar(channel.name, channel.profilePictureUrl, "mx-avatar-md"), box]), tray, answers, clip, error, el("div", "svp-post-tools", [add, photos, choose, send]), picker]);
  body.id = id;
  draw();
  return el("section", `svp-post-write${about ? "" : " svp-post liquid-glass"}`, [about ? null : tabs, body]);
}

/**
 * Your Channel and every channel's page keep a hidden place to write a post, also signed out and on someone else's channel.
 * Its buttons work, so Munetios Photos opens from it, but posting always gives an error.
 */
export function hiddenComposer() {
  const writer = postComposer({}, null, { refuse: true });
  writer.hidden = true;
  writer.dataset.svpHiddenPost = "";
  ui.enhance(writer);
  return writer;
}

/** Shares someone's post on your own channel. A repost of a repost shares the first one. */
async function openRepost(post, returnTo) {
  await settings.ready;
  if (!settings.signedIn()) return askSignIn(t("svpPostSignIn"), returnTo);
  let channel;
  try { channel = await myChannel(); } catch (error) { return failed("load your channel", error); }
  if (!channel) return createChannel(returnTo);
  const original = post.type === "repost" && post.repost ? post.repost : post;
  const words = field("textarea", t("svpPostRepostComment"));
  const error = el("p", "svp-dialog-error");
  error.setAttribute("role", "alert");
  const send = textButton("mx-btn mx-btn-filled", "repeat-2", t("svpPostRepost"));
  const modal = openDialog("svpRepostModal", "repeat-2", t("svpPostRepostTitle"), [repostOf(original), words.box, error], [send], returnTo);
  send.addEventListener("click", async () => {
    send.disabled = true;
    error.textContent = "";
    try {
      await request("/posts", { method: "POST", body: { channelId: channel.id, type: "repost", repostOf: original.id, content: words.input.value.trim() } });
      window.MunetiosUI.closeModal(modal);
      document.dispatchEvent(new Event("svp-channel-saved"));
      ui.toast(t("svpPostRepostDone"), { icon: "repeat-2" });
    } catch (problem) {
      console.error("SuperVidPlayer could not repost", problem);
      error.textContent = t("svpPostUploadFailed");
      send.disabled = false;
    }
  });
}

/** "Create post" in Share: a post with this video in it. */
export const openPostFromVideo = (video, returnTo) => writePost(returnTo, { about: video });
/** The Create menu: a new post of this kind, on any page. */
export const openNewPost = (start, returnTo) => writePost(returnTo, { start });
async function writePost(returnTo, { about = null, start } = {}) {
  await settings.ready;
  if (!settings.signedIn() && !lost()) return askSignIn(t("svpPostSignIn"), returnTo);
  let channel, refuse = false;
  try { channel = await myChannel(); } catch (error) { // it still opens, but nothing can be posted
    console.error("SuperVidPlayer could not load your channel", error);
    channel = keptChannel() || {};
    refuse = true;
  }
  if (!channel) return createChannel(returnTo);
  const writer = postComposer(channel, () => {
    window.MunetiosUI.closeModal(modal);
    document.dispatchEvent(new Event("svp-channel-saved")); // the channel's pages show it the next time
  }, { about, start, refuse });
  writer.classList.remove("svp-post", "liquid-glass"); // the dialog is the glass
  const modal = openDialog(about ? "svpPostVideoModal" : "svpPostNewModal", "square-pen", t(about ? "svpPostFromVideo" : "svpCreatePost"), [writer], [], returnTo);
  modal.querySelector(".mu-dialog").classList.add("svp-post-dialog");
  modal.querySelector(".mu-dialog-actions [data-mu-close]").textContent = t("svpCancel");
  ui.enhance(modal);
  writer.querySelector("textarea").focus({ preventScroll: true });
}
