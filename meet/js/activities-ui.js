// Munetios Meet activities: start, join, leave, end, live synchronization, moderation, and export.
// The server holds each activity's state (meet-server/activities.js); this module renders it and sends changes.
import { preferences } from "./prefs.js";
import { t, formatTime, formatDuration } from "./i18n.js";
import { el, icon, iconButton, button, dialog, toast, field, select, switchControl, settingRow, confirmDialog, promptDialog, avatar, downloadBlob, safeFileName, announce, copyText } from "./ui.js";
import { sounds } from "./sounds.js";
import { isWordGame, configureWordGame, createWordGameView, wordGameResults } from "./word-games.js";

export const ACTIVITIES = {
  whiteboard: { icon: "draw", stage: true },
  drawing: { icon: "brush", stage: true },
  poll: { icon: "ballot" },
  qa: { icon: "contact_support" },
  notes: { icon: "edit_note" },
  breakout: { icon: "meeting_room", hostOnly: true },
  timer: { icon: "timer" },
  stopwatch: { icon: "avg_pace" },
  picker: { icon: "casino" },
  presentation: { icon: "slideshow", stage: true },
  agenda: { icon: "checklist" },
  brainstorm: { icon: "lightbulb" },
  wordhunt: { icon: "grid_on", stage: true },
  anagrams: { icon: "spellcheck", stage: true },
};
const COLORS = ["#8f5cff", "#d16bff", "#ff5c8a", "#ff9f43", "#ffd84a", "#43d9a0", "#4ab8ff", "#1b1530", "#ffffff"];

/* ================================================================ events from the server */
const views = new Map();     // activity id -> open view controller
let openId = null;

export function onSnapshot(meeting) {
  // After joining or reconnecting: refresh open views silently, close views of activities that ended.
  for (const [id, view] of views) {
    const activity = meeting.state.activities.get(id);
    if (!activity) { view.destroy(); views.delete(id); if (openId === id) closeView(meeting); }
    else view.update(activity);
  }
  meeting.panels.activities?.update();
  meeting.renderControls();
}

export function onActivityEvent(meeting, event) {
  const prefsOn = () => Promise.resolve(preferences.get().notifications.activities);
  switch (event.event) {
    case "started": {
      meeting.state.activities.set(event.activity.id, event.activity);
      void prefsOn().then(on => { if (on) void sounds.play("activityStarted", { key: event.activity.id }); });
      const mine = event.activity.startedBy === meeting.selfPid;
      announce(t("activityStartedBy", { name: mine ? t("you") : event.activity.startedByName, activity: t("activity_" + event.activity.type) }));
      if (!mine) toast(t("activityStartedBy", { name: event.activity.startedByName, activity: t("activity_" + event.activity.type) }), "info", { actions: [{ label: t("open"), onClick: () => void openActivity(meeting, event.activity.id) }] });
      else void openActivity(meeting, event.activity.id);
      meeting.visualEvent(ACTIVITIES[event.activity.type]?.icon || "interests", t("activity_" + event.activity.type));
      break;
    }
    case "updated": {
      meeting.state.activities.set(event.activity.id, event.activity);
      views.get(event.activity.id)?.update(event.activity);
      break;
    }
    case "delta": {
      views.get(event.id)?.delta?.(event.delta);
      break;
    }
    case "joined":
    case "left": {
      const activity = meeting.state.activities.get(event.id);
      if (!activity) break;
      if (event.event === "joined" && !activity.participants.some(p => p.pid === event.pid)) activity.participants.push({ pid: event.pid, name: event.name });
      if (event.event === "left") activity.participants = activity.participants.filter(p => p.pid !== event.pid);
      if (event.pid === meeting.selfPid) activity.joined = event.event === "joined";
      else if (activity.joined) void prefsOn().then(on => { if (on) void sounds.play(event.event === "joined" ? "activityUserJoined" : "activityUserLeft", { key: event.id + event.pid }); });
      views.get(event.id)?.people?.(activity);
      break;
    }
    case "ended": {
      meeting.state.activities.delete(event.activity.id);
      void prefsOn().then(on => { if (on) void sounds.play("activityEnded", { key: event.activity.id }); });
      announce(t("activityEnded", { activity: t("activity_" + event.activity.type) }));
      const view = views.get(event.activity.id);
      if (view) { view.ended?.(event.activity); views.delete(event.activity.id); }
      if (openId === event.activity.id) offerResults(meeting, event.activity);
      break;
    }
    default: break;
  }
  meeting.panels.activities?.update();
  meeting.renderControls();
}

export function onBreakoutPasses(meeting) { meeting.panels.activities?.update(); for (const view of views.values()) view.passes?.(); }

/* ================================================================ server calls */
async function call(meeting, body, { errorKey = "errActivityAction" } = {}) {
  try { return await meeting.session.post("/activities", body); }
  catch (error) {
    void sounds.play("activityError");
    const key = { activitiesRestricted: "errActivitiesRestricted", notAllowed: "errNotAllowed", closed: "errActivityClosed", empty: "errPickerEmpty", tooLong: "errTooLong", rateLimited: "errRateLimited", notFound: "errActivityGone" }[error.code] || errorKey;
    toast(t(key), "error");
    throw error;
  }
}
const op = (meeting, id, operation) => call(meeting, { action: "op", id, op: operation });

/* ================================================================ panel */
export function createActivitiesPanel(meeting) {
  const list = el("div", { class: "meet-activity-list mu-scroll" });
  const detail = el("div", { class: "meet-activity-detail", hidden: true });
  const node = el("section", { class: "meet-panel-inner meet-activities", "aria-labelledby": "activitiesTitle" },
    el("div", { class: "mu-side-panel-header meet-panel-header" }, el("span", { class: "mu-icon-circle" }, icon("interests")), el("h2", { id: "activitiesTitle", text: t("activities") }), iconButton("close", t("close"), () => meeting.closePanel(), { class: "mu-icon-btn-soft" })),
    list, detail);

  function update() {
    if (openId && !ACTIVITIES[meeting.state.activities.get(openId)?.type]?.stage && views.has(openId)) { list.hidden = true; detail.hidden = false; return; }
    list.hidden = false;
    detail.hidden = true;
    const restricted = meeting.state.settings.activities === "hosts" && !meeting.isModerator;
    const running = [...meeting.state.activities.values()];
    list.replaceChildren(
      running.length ? el("h3", { class: "meet-section-title", text: t("runningActivities") }) : null,
      ...running.map(a => el("div", { class: "meet-activity-card mu-card" },
        el("span", { class: "mu-icon-circle" }, icon(ACTIVITIES[a.type].icon)),
        el("div", { class: "meet-activity-card-info" }, el("span", { class: "meet-activity-card-title", text: t("activity_" + a.type) }), el("span", { class: "mu-muted", text: t("startedByAt", { name: a.startedBy === meeting.selfPid ? t("you") : a.startedByName, time: formatTime(a.startedAt) }) + " · " + t("peopleCount", { count: a.participants.length }) })),
        el("div", { class: "meet-activity-card-actions" },
          button(a.joined || isWordGame(a.type) ? t("open") : t("joinActivity"),
            () => void openActivity(meeting, a.id, { join: !a.joined && !isWordGame(a.type) }), { primary: !a.joined }),
          a.joined ? button(t("leaveActivity"), () => void leaveActivity(meeting, a.id)) : null,
          a.startedBy === meeting.selfPid || meeting.isModerator ? iconButton("stop_circle", t("endActivity"), () => void endActivity(meeting, a)) : null))),
      el("h3", { class: "meet-section-title", text: t("startActivity") }),
      restricted ? el("p", { class: "mu-muted", text: t("activitiesHostsOnly") }) : null,
      el("div", { class: "meet-activity-grid" }, Object.entries(ACTIVITIES).map(([type, info]) => el("button", {
        type: "button", class: "meet-activity-tile", disabled: restricted || (info.hostOnly && !meeting.isModerator) || undefined,
        onclick: () => void startDialog(meeting, type),
      }, el("span", { class: "mu-icon-circle" }, icon(info.icon)), el("span", { class: "meet-activity-tile-title", text: t("activity_" + type) }), el("span", { class: "meet-activity-tile-sub mu-muted", text: t("activityHelp_" + type) })))));
  }
  return {
    node, detail,
    show() { update(); },
    hide() {},
    update,
    destroy() { for (const view of views.values()) view.destroy(); views.clear(); openId = null; },
  };
}

async function leaveActivity(meeting, id) {
  try { await call(meeting, { action: "leave", id }); } catch { return; }
  const activity = meeting.state.activities.get(id);
  if (activity) activity.joined = false;
  if (openId === id) closeView(meeting);
  meeting.panels.activities?.update();
}
async function endActivity(meeting, activity) {
  const ok = await confirmDialog({
    title: t("endActivityTitle", { activity: t("activity_" + activity.type) }),
    message: t(isWordGame(activity.type) ? "wordGameEnd" : "endActivityText"),
    confirm: t("endActivity"), danger: true, iconName: "stop_circle",
  });
  if (!ok) return;
  try { await call(meeting, { action: "end", id: activity.id }); } catch { /* toast shown */ }
}

export async function openActivity(meeting, id, { join = false } = {}) {
  let activity = meeting.state.activities.get(id);
  if (!activity) return;
  if (join || !activity.joined || isWordGame(activity.type)) {
    const action = isWordGame(activity.type) && !join ? "view" : "join";
    try {
      const result = await call(meeting, { action, id });
      if (!meeting.state.activities.has(id)) return;
      activity = result.activity;
      meeting.state.activities.set(id, activity);
    } catch { return; }
  }
  if (openId && openId !== id) closeView(meeting);
  openId = id;
  const info = ACTIVITIES[activity.type];
  let view = views.get(id);
  if (!view) { view = RENDERERS[activity.type](meeting, activity); views.set(id, view); }
  const shell = el("div", { class: "meet-activity-view" },
    el("div", { class: "meet-activity-view-head" },
      iconButton(info.stage ? "close" : "arrow_back", t(info.stage ? "closeActivity" : "backToActivities"), () => closeView(meeting)),
      el("span", { class: "mu-icon-circle" }, icon(info.icon)),
      el("h3", { text: t("activity_" + activity.type) }),
      el("span", { class: "mu-badge", "data-tooltip": activity.participants.map(p => p.name).join(", "), text: String(activity.participants.length) }),
      view.exportItems ? iconButton("ios_share", t("saveResults"), event => resultsMenu(meeting, event.currentTarget, view)) : null,
      activity.startedBy === meeting.selfPid || meeting.isModerator ? iconButton("stop_circle", t("endActivity"), () => void endActivity(meeting, meeting.state.activities.get(id) || activity)) : null),
    view.node);
  if (info.stage) {
    meeting.activityStage.replaceChildren(shell);
    meeting.activityStage.hidden = false;
    meeting.renderLayout();
    if (meeting.panelName === "activities") meeting.closePanel();
  } else {
    if (meeting.panelName !== "activities") await meeting.openPanel("activities");
    const panel = meeting.panels.activities;
    panel.detail.replaceChildren(shell);
    panel.update();
  }
  view.update(activity);
  view.shown?.();
}
function closeView(meeting) {
  const id = openId;
  openId = null;
  const activity = meeting.state.activities.get(id);
  if (activity && ACTIVITIES[activity.type]?.stage || !activity) {
    meeting.activityStage.hidden = true;
    meeting.activityStage.replaceChildren();
    meeting.renderLayout();
  }
  if (views.has(id) && (!activity || isWordGame(activity.type))) { views.get(id).destroy(); views.delete(id); }
  meeting.panels.activities?.update();
}
function offerResults(meeting, activity) {
  if (isWordGame(activity.type)) {
    closeView(meeting);
    const d = dialog({
      title: t("activityEndedTitle", { activity: t("activity_" + activity.type) }), iconName: ACTIVITIES[activity.type].icon,
      content: [wordGameResults(activity.view)],
      actions: [button(t("close"), () => d.close(), { primary: true })],
    });
    return;
  }
  const view = RENDERERS[activity.type](meeting, activity);
  view.update(activity);
  closeView(meeting);
  if (!view.exportItems) { view.destroy(); return; }
  const d = dialog({
    title: t("activityEndedTitle", { activity: t("activity_" + activity.type) }), iconName: "task_alt", size: "md",
    content: [el("p", { class: "meet-dialog-text", text: t("activityEndedText") })],
    actions: [...view.exportItems().map(item => button(item.label, () => { item.action(); }, { iconName: item.icon })), button(t("close"), () => d.close(), { primary: true })],
    onClose: () => view.destroy(),
  });
}
function resultsMenu(meeting, anchor, view) {
  import("./ui.js").then(({ menu }) => menu(anchor, view.exportItems().map(item => ({ icon: item.icon, label: item.label, action: item.action })), { label: t("saveResults") }));
}
function exportFile(name, content, type) { downloadBlob(new Blob([content], { type }), safeFileName(name)); toast(t("resultsSaved"), "success"); }
function csv(rows) { return rows.map(row => row.map(value => `"${String(value ?? "").replace(/"/g, '""')}"`).join(",")).join("\r\n"); }
// Munetios Tasks and SupaNotes are end-to-end encrypted and local-first, with no import API:
// results are copied and the app opens, so the person pastes them there.
function handoff(text, app, path) {
  void copyText(text, t("copiedFor", { app }));
  window.open(path, "_blank", "noopener,noreferrer");
}

/* ================================================================ start dialogs */
async function startDialog(meeting, type) {
  const start = async params => {
    try { await call(meeting, { action: "start", type, params }, { errorKey: "errStartActivity" }); return true; }
    catch { return false; }
  };
  const simple = () => void start({});
  switch (type) {
    case "wordhunt": case "anagrams": return configureWordGame(type, ACTIVITIES[type].icon, start);
    case "whiteboard": case "drawing": case "stopwatch": return simple();
    case "timer": {
      let minutes = 5, seconds = 0;
      const d = dialog({ title: t("activity_timer"), iconName: "timer", size: "sm", content: [
        el("div", { class: "meet-field-row" },
          field(t("minutes"), numberInput(minutes, 0, 1440, v => { minutes = v; })),
          field(t("seconds"), numberInput(seconds, 0, 59, v => { seconds = v; })))],
      actions: [button(t("cancel"), () => d.close()), button(t("start"), async () => { if (await start({ durationMs: Math.max(1, minutes * 60 + seconds) * 1000 })) d.close(); }, { primary: true, iconName: "play_arrow" })] });
      return;
    }
    case "poll": {
      const question = el("input", { class: "mu-input", maxlength: "300", placeholder: t("pollQuestionPlaceholder") });
      const options = el("div", { class: "meet-poll-options-edit" });
      const addOption = (value = "") => {
        const input = el("input", { class: "mu-input", maxlength: "200", value, placeholder: t("optionNumber", { number: options.children.length + 1 }) });
        options.append(el("div", { class: "meet-option-row" }, input, iconButton("delete", t("removeOption"), event => { if (options.children.length > 2) event.currentTarget.parentElement.remove(); })));
        return input;
      };
      addOption(); addOption();
      let multiple = false, anonymous = true, showResults = true;
      const d = dialog({ title: t("createPoll"), iconName: "ballot", size: "md", content: [
        field(t("question"), question), el("div", { class: "mu-field" }, el("span", { class: "mu-field-label", text: t("options") }), options),
        button(t("addOption"), () => addOption().focus(), { iconName: "add", ghost: true }),
        settingRow(t("allowMultiple"), null, switchControl(t("allowMultiple"), multiple, v => { multiple = v; })),
        settingRow(t("anonymousVotes"), t("anonymousVotesHelp"), switchControl(t("anonymousVotes"), anonymous, v => { anonymous = v; })),
        settingRow(t("showResultsLive"), null, switchControl(t("showResultsLive"), showResults, v => { showResults = v; }))],
      actions: [button(t("cancel"), () => d.close()), button(t("launchPoll"), async () => {
        const opts = [...options.querySelectorAll("input")].map(i => i.value.trim()).filter(Boolean);
        if (!question.value.trim() || opts.length < 2) { toast(t("errPollIncomplete"), "error"); return; }
        if (await start({ question: question.value.trim(), options: opts, multiple, anonymous, showResults })) d.close();
      }, { primary: true, iconName: "send" })] });
      setTimeout(() => question.focus(), 60);
      return;
    }
    case "qa": {
      let allowAnonymous = true, moderated = false;
      const d = dialog({ title: t("activity_qa"), iconName: "contact_support", size: "sm", content: [
        settingRow(t("allowAnonymousQuestions"), null, switchControl(t("allowAnonymousQuestions"), allowAnonymous, v => { allowAnonymous = v; })),
        settingRow(t("moderateQuestions"), t("moderateQuestionsHelp"), switchControl(t("moderateQuestions"), moderated, v => { moderated = v; }))],
      actions: [button(t("cancel"), () => d.close()), button(t("start"), async () => { if (await start({ allowAnonymous, moderated })) d.close(); }, { primary: true })] });
      return;
    }
    case "notes": {
      const title = await promptDialog({ title: t("activity_notes"), label: t("notesTitle"), iconName: "edit_note", confirm: t("start"), value: t("meetingNotesDefault") });
      if (title !== null) await start({ title, editors: "everyone" });
      return;
    }
    case "picker": {
      let excludePicked = true;
      const d = dialog({ title: t("activity_picker"), iconName: "casino", size: "sm", content: [settingRow(t("excludePicked"), null, switchControl(t("excludePicked"), excludePicked, v => { excludePicked = v; }))],
        actions: [button(t("cancel"), () => d.close()), button(t("start"), async () => { if (await start({ excludePicked })) d.close(); }, { primary: true })] });
      return;
    }
    case "agenda": {
      const items = el("textarea", { class: "mu-textarea", rows: "6", placeholder: t("agendaPlaceholder") });
      let editors = "moderators";
      const d = dialog({ title: t("activity_agenda"), iconName: "checklist", size: "md", content: [field(t("agendaItems"), items, t("agendaHelp")),
        settingRow(t("whoCanEdit"), null, select(t("whoCanEdit"), [{ value: "moderators", label: t("hostsAndStarter") }, { value: "everyone", label: t("everyone") }], editors, v => { editors = v; }))],
      actions: [button(t("cancel"), () => d.close()), button(t("start"), async () => {
        const list = items.value.split("\n").map(line => line.trim()).filter(Boolean).map(line => { const m = line.match(/^(.*?)(?:\s+[-–—]\s*(\d{1,3}))?$/); return { text: m[1].slice(0, 300), minutes: m[2] ? Number(m[2]) : 0 }; });
        if (await start({ items: list, editors })) d.close();
      }, { primary: true })] });
      return;
    }
    case "brainstorm": {
      const prompt = el("input", { class: "mu-input", maxlength: "300", placeholder: t("brainstormPromptPlaceholder") });
      let anonymous = false;
      const d = dialog({ title: t("activity_brainstorm"), iconName: "lightbulb", size: "sm", content: [field(t("brainstormPrompt"), prompt), settingRow(t("anonymousIdeas"), null, switchControl(t("anonymousIdeas"), anonymous, v => { anonymous = v; }))],
        actions: [button(t("cancel"), () => d.close()), button(t("start"), async () => { if (await start({ prompt: prompt.value.trim(), anonymous })) d.close(); }, { primary: true })] });
      return;
    }
    case "presentation": {
      const files = el("input", { type: "file", accept: "image/png,image/jpeg,image/webp,image/gif", multiple: true, class: "mu-input" });
      const title = el("input", { class: "mu-input", maxlength: "200", placeholder: t("presentationTitlePlaceholder") });
      const status = el("p", { class: "mu-muted", role: "status" });
      const d = dialog({ title: t("activity_presentation"), iconName: "slideshow", size: "md", content: [field(t("title"), title), field(t("slideImages"), files, t("slideImagesHelp")), status],
        actions: [button(t("cancel"), () => d.close()), button(t("start"), async () => {
          const chosen = [...files.files];
          if (!chosen.length) { toast(t("errNoSlides"), "error"); return; }
          const ids = [];
          for (const [index, file] of chosen.entries()) {
            status.textContent = t("uploadingSlide", { number: index + 1, count: chosen.length });
            try { ids.push((await meeting.session.upload(file)).id); } catch (error) { meeting.errorToast(error, "errUpload"); return; }
          }
          if (await start({ title: title.value.trim(), slides: ids })) d.close();
        }, { primary: true })] });
      return;
    }
    case "breakout": {
      let rooms = 2, allowChoose = false;
      const d = dialog({ title: t("activity_breakout"), iconName: "meeting_room", size: "sm", content: [
        field(t("numberOfRooms"), numberInput(rooms, 1, 1000, v => { rooms = v; })),
        settingRow(t("letPeopleChoose"), null, switchControl(t("letPeopleChoose"), allowChoose, v => { allowChoose = v; })),
        el("p", { class: "mu-muted", text: t("breakoutHelp") })],
      actions: [button(t("cancel"), () => d.close()), button(t("createRooms"), async () => { if (await start({ rooms, allowChoose, names: Array.from({ length: rooms }, (_, i) => t("roomNumber", { number: i + 1 })) })) d.close(); }, { primary: true })] });
      return;
    }
    default: return simple();
  }
}
function numberInput(value, min, max, onChange) {
  const input = el("input", { class: "mu-input", type: "number", inputmode: "numeric", min: String(min), max: String(max), value: String(value) });
  input.addEventListener("input", () => { const n = Math.max(min, Math.min(max, Math.round(Number(input.value) || 0))); onChange(n); });
  return input;
}
const canModerate = (meeting, activity) => meeting.isModerator || activity.startedBy === meeting.selfPid;

/* ================================================================ renderers */
const RENDERERS = {
  whiteboard: (m, a) => drawingView(m, a, false),
  drawing: (m, a) => drawingView(m, a, true),
  poll: pollView, qa: qaView, notes: notesView, timer: timerView, stopwatch: stopwatchView,
  picker: pickerView, presentation: presentationView, agenda: agendaView, brainstorm: brainstormView, breakout: breakoutView,
  wordhunt: wordGameView, anagrams: wordGameView,
};

function wordGameView(meeting, activity) {
  const id = activity.id;
  return createWordGameView(activity, {
    active: () => meeting.active,
    join: async () => (await call(meeting, { action: "join", id })).activity,
    refresh: async () => (await meeting.session.post("/activities", { action: "view", id })).activity,
    play: move => op(meeting, id, { action: "submit", ...move }),
  });
}

/* ---------------------------------------------------------------- whiteboard and drawing */
function drawingView(meeting, activity, artistic) {
  const tools = artistic ? ["pen", "marker", "spray", "highlighter", "line", "rect", "ellipse"] : ["pen", "highlighter", "line", "arrow", "rect", "ellipse", "text"];
  const toolIcons = { pen: "edit", marker: "ink_marker", spray: "format_paint", highlighter: "ink_highlighter", line: "horizontal_rule", arrow: "arrow_right_alt", rect: "rectangle", ellipse: "circle", text: "title" };
  let tool = "pen", color = artistic ? "#d16bff" : "#1b1530", width = artistic ? 8 : 4;
  let strokes = [], background = artistic ? "#1b0b3a" : "#ffffff", editors = "everyone";
  const canvas = el("canvas", { class: "meet-board-canvas", role: "img", "aria-label": t(artistic ? "drawingCanvas" : "whiteboardCanvas"), tabindex: "0" });
  const ctx = canvas.getContext("2d");
  const toolbar = el("div", { class: "meet-board-toolbar", role: "toolbar", "aria-label": t("drawingTools") });
  const wrap = el("div", { class: "meet-board-wrap" }, canvas);
  const node = el("div", { class: "meet-board" }, toolbar, wrap);
  let drawingStroke = null;
  function renderToolbar() {
    toolbar.replaceChildren(
      ...tools.map(name => el("button", { type: "button", class: "mu-icon-btn" + (tool === name ? " is-active" : ""), "aria-pressed": String(tool === name), "aria-label": t("tool_" + name), "data-tooltip": t("tool_" + name), onclick: () => { tool = name; renderToolbar(); } }, icon(toolIcons[name]))),
      el("span", { class: "mu-divider-v", "aria-hidden": "true" }),
      ...COLORS.map(c => el("button", { type: "button", class: "meet-color" + (color === c ? " is-active" : ""), style: { "--swatch": c }, "aria-pressed": String(color === c), "aria-label": t("colorValue", { color: c }), onclick: () => { color = c; renderToolbar(); } })),
      el("label", { class: "meet-board-width" }, el("span", { class: "mu-visually-hidden", text: t("brushSize") }), (() => { const r = el("input", { type: "range", class: "mu-range", min: "1", max: artistic ? "40" : "20", value: String(width), "aria-label": t("brushSize") }); r.addEventListener("input", () => { width = Number(r.value); }); return r; })()),
      el("span", { class: "mu-divider-v", "aria-hidden": "true" }),
      iconButton("undo", t("undo"), () => void op(meeting, activity.id, { action: "undo" }).catch(() => {})),
      canModerate(meeting, activity) ? iconButton("delete_sweep", t("clearBoard"), async () => { if (await confirmDialog({ title: t("clearBoardTitle"), message: t("clearBoardText"), confirm: t("clear"), danger: true })) void op(meeting, activity.id, { action: "clear" }).catch(() => {}); }) : null,
      iconButton("download", t("exportPng"), () => exportPng()),
      iconButton("fullscreen", t("fullscreen"), () => void node.requestFullscreen?.().catch(() => {})));
  }
  function size() {
    const rect = wrap.getBoundingClientRect();
    const w = Math.max(200, rect.width), h = Math.max(150, Math.min(rect.height || w * 9 / 16, w * 9 / 16 + 1));
    const ratio = devicePixelRatio || 1;
    canvas.width = Math.round(w * ratio); canvas.height = Math.round(w * 9 / 16 * ratio);
    canvas.style.width = w + "px"; canvas.style.height = w * 9 / 16 + "px";
    void h;
    redraw();
  }
  function paint(s, c = ctx) {
    const W = canvas.width, H = canvas.height, p = s.points;
    c.save();
    c.globalAlpha = s.opacity ?? 1;
    c.strokeStyle = s.color; c.fillStyle = s.color;
    c.lineWidth = s.width * (W / 1000) * (s.tool === "marker" ? 1.6 : s.tool === "highlighter" ? 3 : 1);
    c.lineCap = "round"; c.lineJoin = "round";
    const x = i => p[i] * W, y = i => p[i + 1] * H;
    if (s.tool === "text") { c.font = `${Math.max(18, s.width * 6) * (W / 1000)}px "Munetios UI v4 Font", system-ui`; c.fillText(s.text || "", x(0), y(0)); }
    else if (s.tool === "rect") c.strokeRect(x(0), y(0), x(2) - x(0), y(3 - 0) - y(0));
    else if (s.tool === "ellipse") { c.beginPath(); c.ellipse((x(0) + x(2)) / 2, (y(0) + y(2)) / 2, Math.abs(x(2) - x(0)) / 2, Math.abs(y(2) - y(0)) / 2, 0, 0, Math.PI * 2); c.stroke(); }
    else if (s.tool === "spray") { for (let i = 0; i < p.length; i += 2) { for (let k = 0; k < 6; k++) { const a = (i * 7 + k * 53) % 360, r = ((i + k * 13) % 10) / 10 * c.lineWidth * 2; c.fillRect(x(i) + Math.cos(a) * r, y(i) + Math.sin(a) * r, 1.5, 1.5); } } }
    else {
      c.beginPath(); c.moveTo(x(0), y(0));
      if (s.tool === "line" || s.tool === "arrow") c.lineTo(x(p.length - 2), y(p.length - 2));
      else for (let i = 2; i < p.length; i += 2) c.lineTo(x(i), y(i));
      c.stroke();
      if (s.tool === "arrow" && p.length >= 4) {
        const x1 = x(0), y1 = y(0), x2 = x(p.length - 2), y2 = y(p.length - 2), angle = Math.atan2(y2 - y1, x2 - x1), head = c.lineWidth * 4;
        c.beginPath(); c.moveTo(x2, y2); c.lineTo(x2 - head * Math.cos(angle - 0.4), y2 - head * Math.sin(angle - 0.4)); c.lineTo(x2 - head * Math.cos(angle + 0.4), y2 - head * Math.sin(angle + 0.4)); c.closePath(); c.fill();
      }
    }
    c.restore();
  }
  function redraw() {
    ctx.fillStyle = background; ctx.fillRect(0, 0, canvas.width, canvas.height);
    for (const s of strokes) paint(s);
    if (drawingStroke) paint(drawingStroke);
  }
  const point = event => { const r = canvas.getBoundingClientRect(); return [Math.max(0, Math.min(1, (event.clientX - r.left) / r.width)), Math.max(0, Math.min(1, (event.clientY - r.top) / r.height))]; };
  const editable = () => editors === "everyone" || canModerate(meeting, activity);
  canvas.addEventListener("pointerdown", async event => {
    if (!editable()) { toast(t("errNotAllowed"), "error"); return; }
    const [px, py] = point(event);
    if (tool === "text") {
      const text = await promptDialog({ title: t("tool_text"), label: t("text"), iconName: "title", confirm: t("add"), maxLength: 500 });
      if (text) send({ tool, color, width, points: [px, py], text });
      return;
    }
    canvas.setPointerCapture(event.pointerId);
    drawingStroke = { id: crypto.randomUUID().replace(/-/g, "").slice(0, 20), tool, color, width, points: [px, py], opacity: tool === "highlighter" ? 0.35 : 1 };
  });
  canvas.addEventListener("pointermove", event => {
    if (!drawingStroke) return;
    const [px, py] = point(event);
    if (["line", "arrow", "rect", "ellipse"].includes(drawingStroke.tool)) drawingStroke.points = [drawingStroke.points[0], drawingStroke.points[1], px, py];
    else { const p = drawingStroke.points; if (Math.hypot(px - p[p.length - 2], py - p[p.length - 1]) > 0.002) p.push(px, py); }
    redraw();
  });
  const finish = () => {
    if (!drawingStroke) return;
    const stroke = drawingStroke;
    drawingStroke = null;
    if (stroke.points.length < 4) stroke.points.push(stroke.points[0] + 0.001, stroke.points[1] + 0.001);
    // Long strokes are simplified so each change stays small.
    if (stroke.points.length > 2400) stroke.points = stroke.points.filter((_, i) => Math.floor(i / 2) % Math.ceil(stroke.points.length / 2400) === 0 || i >= stroke.points.length - 2);
    strokes.push(stroke);
    redraw();
    send(stroke);
  };
  canvas.addEventListener("pointerup", finish);
  canvas.addEventListener("pointercancel", finish);
  function send(stroke) {
    op(meeting, activity.id, { action: "add", stroke }).catch(() => { strokes = strokes.filter(s => s.id !== stroke.id); redraw(); });
  }
  function exportPng() { canvas.toBlob(blob => { if (blob) { downloadBlob(blob, `${safeFileName(t("activity_" + activity.type))}.png`); toast(t("resultsSaved"), "success"); } }, "image/png"); }
  const resize = new ResizeObserver(() => size());
  return {
    node,
    shown() { resize.observe(wrap); size(); },
    update(a) { activity = a; strokes = a.view.strokes.slice(); background = a.view.background; editors = a.view.editors; renderToolbar(); redraw(); },
    delta(d) {
      if (d.action === "add") { if (!strokes.some(s => s.id === d.stroke.id)) strokes.push(d.stroke); else strokes = strokes.map(s => (s.id === d.stroke.id ? d.stroke : s)); }
      else if (d.action === "remove") strokes = strokes.filter(s => s.id !== d.id);
      else if (d.action === "clear") strokes = [];
      else if (d.action === "background") background = d.color;
      redraw();
    },
    exportItems: () => [{ icon: "image", label: t("exportPng"), action: exportPng }, { icon: "data_object", label: t("exportJson"), action: () => exportFile(`${t("activity_" + activity.type)}.json`, JSON.stringify({ background, strokes }, null, 2), "application/json") }],
    ended() { this.destroy(); },
    destroy() { resize.disconnect(); },
  };
}

/* ---------------------------------------------------------------- polls */
function pollView(meeting, activity) {
  const node = el("div", { class: "meet-poll" });
  let selection = new Set();
  function render() {
    const v = activity.view;
    const total = v.total;
    const choices = v.options.map((option, index) => {
      const count = v.counts?.[index] ?? null;
      const share = count !== null && total ? Math.round((count / Math.max(1, v.counts.reduce((a, b) => a + b, 0))) * 100) : 0;
      const chosen = selection.has(index) || (!selection.size && v.mine.includes(index));
      return el("button", { type: "button", class: "meet-poll-option" + (chosen ? " is-chosen" : ""), role: v.multiple ? "checkbox" : "radio", "aria-checked": String(chosen), disabled: v.closed || undefined, onclick: () => {
        if (v.multiple) { if (!selection.size) selection = new Set(v.mine); selection.has(index) ? selection.delete(index) : selection.add(index); }
        else selection = new Set([index]);
        render();
      } },
      el("span", { class: "meet-poll-check", "aria-hidden": "true" }, icon(chosen ? (v.multiple ? "check_box" : "radio_button_checked") : (v.multiple ? "check_box_outline_blank" : "radio_button_unchecked"))),
      el("span", { class: "meet-poll-label", text: option }),
      count !== null ? el("span", { class: "meet-poll-count", text: `${share}% · ${count}` }) : null,
      count !== null ? el("span", { class: "meet-poll-bar", style: { "--share": share + "%" }, "aria-hidden": "true" }) : null,
      v.voters?.[index]?.length ? el("span", { class: "meet-poll-voters mu-muted", text: v.voters[index].join(", ") }) : null);
    });
    node.replaceChildren(
      el("p", { class: "meet-poll-question", text: v.question }),
      el("p", { class: "mu-muted", text: [v.multiple ? t("chooseAny") : t("chooseOne"), v.anonymous ? t("anonymous") : t("namesVisible"), t("votesCount", { count: total }), v.closed ? t("pollClosed") : null].filter(Boolean).join(" · ") }),
      el("div", { class: "meet-poll-options", role: v.multiple ? "group" : "radiogroup", "aria-label": v.question }, choices),
      el("div", { class: "meet-card-actions" },
        !v.closed ? button(v.mine.length ? t("changeVote") : t("vote"), () => {
          const choicesToSend = [...(selection.size ? selection : new Set(v.mine))];
          if (!choicesToSend.length) { toast(t("errChooseOption"), "error"); return; }
          op(meeting, activity.id, { action: "vote", choices: choicesToSend }).then(() => { selection = new Set(); announce(t("voteRecorded")); }, () => {});
        }, { primary: true, iconName: "how_to_vote" }) : null,
        !v.closed && v.mine.length ? button(t("retractVote"), () => void op(meeting, activity.id, { action: "retract" }).catch(() => {})) : null,
        canModerate(meeting, activity) ? button(v.closed ? t("reopenPoll") : t("closePoll"), () => void op(meeting, activity.id, { action: v.closed ? "reopen" : "close" }).catch(() => {})) : null,
        canModerate(meeting, activity) && !v.closed ? button(v.showResults ? t("hideResults") : t("showResults"), () => void op(meeting, activity.id, { action: "results", show: !v.showResults }).catch(() => {})) : null));
  }
  return {
    node,
    update(a) { activity = a; render(); },
    exportItems: () => [{ icon: "table", label: t("exportCsv"), action: () => exportFile(`${t("activity_poll")}.csv`, csv([[t("question"), activity.view.question], [], [t("option"), t("votes")], ...activity.view.options.map((o, i) => [o, activity.view.counts?.[i] ?? ""])]), "text/csv") }],
    destroy() {},
  };
}

/* ---------------------------------------------------------------- questions and answers */
function qaView(meeting, activity) {
  const input = el("textarea", { class: "mu-textarea", rows: "2", maxlength: "1000", placeholder: t("askQuestionPlaceholder"), "aria-label": t("askQuestion") });
  const anon = el("label", { class: "mu-check" }, el("input", { type: "checkbox" }), t("askAnonymously"));
  const listNode = el("div", { class: "meet-qa-list" });
  const node = el("div", { class: "meet-qa" }, el("div", { class: "meet-qa-ask" }, input, el("div", { class: "meet-card-actions" }, anon, button(t("ask"), () => ask(), { primary: true, iconName: "send" }))), listNode);
  input.addEventListener("keydown", event => { if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); ask(); } });
  function ask() {
    const text = input.value.trim();
    if (!text) return;
    op(meeting, activity.id, { action: "ask", text, anonymous: anon.querySelector("input").checked }).then(() => { input.value = ""; announce(t("questionSent")); }, () => {});
  }
  function render() {
    const v = activity.view;
    anon.hidden = !v.allowAnonymous;
    const sorted = [...v.questions].sort((a, b) => Number(a.answered) - Number(b.answered) || b.votes - a.votes || a.at - b.at);
    listNode.replaceChildren(...(sorted.length ? sorted.map(q => el("article", { class: "meet-qa-item" + (q.answered ? " is-answered" : "") + (q.hidden ? " is-hidden" : "") },
      el("button", { type: "button", class: "meet-qa-vote" + (q.voted ? " is-voted" : ""), "aria-pressed": String(q.voted), "aria-label": t("upvoteQuestion", { count: q.votes }), onclick: () => void op(meeting, activity.id, { action: q.voted ? "unvote" : "upvote", id: q.id }).catch(() => {}) }, icon("arrow_upward"), el("span", { text: String(q.votes) })),
      el("div", { class: "meet-qa-body" },
        el("p", { class: "meet-qa-text", text: q.text }),
        el("p", { class: "mu-muted", text: [q.name || t("anonymous"), formatTime(q.at), q.answered ? t("answered") : null, q.hidden ? (q.approved ? t("hiddenByHost") : t("awaitingApproval")) : null].filter(Boolean).join(" · ") }),
        q.answer ? el("p", { class: "meet-qa-answer" }, icon("reply"), el("span", { text: q.answer })) : null),
      el("div", { class: "meet-qa-actions" },
        canModerate(meeting, activity) ? iconButton(q.answered ? "undo" : "check", t(q.answered ? "markUnanswered" : "markAnswered"), async () => { const answer = q.answered ? "" : await promptDialog({ title: t("answerQuestion"), label: t("answerOptional"), multiline: true, maxLength: 2000, confirm: t("markAnswered") }); if (answer !== null) void op(meeting, activity.id, { action: "answer", id: q.id, answered: !q.answered, answer }).catch(() => {}); }) : null,
        canModerate(meeting, activity) && q.hidden && !q.approved ? iconButton("verified", t("approve"), () => void op(meeting, activity.id, { action: "approve", id: q.id }).catch(() => {})) : null,
        canModerate(meeting, activity) ? iconButton(q.hidden ? "visibility" : "visibility_off", t(q.hidden ? "show" : "hide"), () => void op(meeting, activity.id, { action: "hide", id: q.id, hidden: !q.hidden }).catch(() => {})) : null,
        q.mine || canModerate(meeting, activity) ? iconButton("delete", t("delete"), () => void op(meeting, activity.id, { action: "remove", id: q.id }).catch(() => {})) : null))) : [el("p", { class: "mu-muted", text: t("noQuestions") })]));
  }
  return {
    node, update(a) { activity = a; render(); },
    exportItems: () => {
      const text = activity.view.questions.map(q => `• ${q.text} (${q.votes})${q.answer ? `\n  → ${q.answer}` : ""}`).join("\n");
      return [
        { icon: "description", label: t("exportText"), action: () => exportFile(`${t("activity_qa")}.txt`, text, "text/plain;charset=utf-8") },
        { icon: "sticky_note_2", label: t("copyForSupaNotes"), action: () => handoff(text, "SupaNotes", "/supanotes/") },
      ];
    },
    destroy() {},
  };
}

/* ---------------------------------------------------------------- collaborative notes */
function transformSplice(op, applied) {
  const insLen = applied.ins.length;
  const aEnd = applied.pos + applied.del;
  if (aEnd <= op.pos && !(applied.del === 0 && applied.pos === op.pos && op.del > 0)) {
    if (applied.pos === op.pos && applied.del === 0 && op.del === 0 && op.tie < applied.tie) return op;
    return { ...op, pos: op.pos - applied.del + insLen };
  }
  if (applied.pos >= op.pos + op.del) return op;
  const start = Math.min(op.pos, applied.pos);
  const opEnd = op.pos + op.del;
  const before = Math.max(0, applied.pos - op.pos);
  const after = Math.max(0, opEnd - aEnd);
  return { ...op, pos: op.pos < applied.pos ? op.pos : start + insLen, del: before + after };
}
const apply = (text, s) => text.slice(0, s.pos) + s.ins + text.slice(s.pos + s.del);
function diff(a, b) {
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length, endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) { endA--; endB--; }
  return { pos: start, del: endA - start, ins: b.slice(start, endB) };
}
function notesView(meeting, activity) {
  const title = el("input", { class: "mu-input meet-notes-title", maxlength: "200", "aria-label": t("notesTitle") });
  const area = el("textarea", { class: "mu-textarea meet-notes-area", spellcheck: "true", "aria-label": t("activity_notes") });
  const status = el("p", { class: "mu-muted meet-notes-status", role: "status" });
  const node = el("div", { class: "meet-notes" }, title, area, status);
  const clientId = crypto.randomUUID().slice(0, 12);
  let shadow = "", version = 0, outstanding = null, initialized = false, editors = "everyone";
  function flush() {
    if (outstanding || !initialized) return;
    const local = area.value;
    const base = outstanding ? apply(shadow, outstanding) : shadow;
    if (local === base) { status.textContent = t("allChangesSynced"); return; }
    const change = diff(shadow, local);
    outstanding = { ...change, tie: meeting.selfPid };
    status.textContent = t("syncing");
    op(meeting, activity.id, { action: "splice", base: version, pos: change.pos, del: change.del, ins: change.ins, client: clientId }).catch(error => {
      outstanding = null;
      if (error.code === "resync") { initialized = false; status.textContent = t("resyncing"); call(meeting, { action: "join", id: activity.id }).then(r => view.update(r.activity)).catch(() => {}); }
    });
  }
  let timer = 0;
  area.addEventListener("input", () => { clearTimeout(timer); timer = setTimeout(flush, 120); });
  title.addEventListener("change", () => void op(meeting, activity.id, { action: "title", title: title.value }).catch(() => {}));
  const view = {
    node,
    update(a) {
      activity = a;
      editors = a.view.editors;
      const editable = editors === "everyone" || canModerate(meeting, a);
      area.readOnly = !editable; title.readOnly = !editable;
      if (document.activeElement !== title) title.value = a.view.title || "";
      if (!initialized || (!outstanding && area.value === shadow)) {
        shadow = a.view.text; version = a.view.version; area.value = shadow; initialized = true; outstanding = null;
        status.textContent = editable ? t("allChangesSynced") : t("viewOnly");
      }
    },
    delta(d) {
      if (d.action === "title") { if (document.activeElement !== title) title.value = d.title; return; }
      if (d.action !== "splice" || !initialized) return;
      if (d.version !== version + 1) { initialized = false; call(meeting, { action: "join", id: activity.id }).then(r => view.update(r.activity)).catch(() => {}); return; }
      const remote = { pos: d.pos, del: d.del, ins: d.ins, tie: d.by };
      if (d.client === clientId && outstanding) {
        // Our change, as the server applied it.
        shadow = apply(shadow, remote);
        version = d.version;
        outstanding = null;
        flush();
        return;
      }
      // Someone else's change: apply it to the shared text and rebase what's typed locally.
      const selStart = area.selectionStart, selEnd = area.selectionEnd;
      const localNow = area.value;
      const pendingBase = outstanding ? apply(shadow, outstanding) : shadow;
      const buffer = diff(pendingBase, localNow);
      let r = remote;
      if (outstanding) r = transformSplice(r, outstanding);
      r = transformSplice(r, { ...buffer, tie: meeting.selfPid });
      shadow = apply(shadow, remote);
      version = d.version;
      if (outstanding) outstanding = transformSplice(outstanding, remote);
      const next = apply(localNow, r);
      const shift = pos => (pos <= r.pos ? pos : pos >= r.pos + r.del ? pos - r.del + r.ins.length : r.pos + r.ins.length);
      area.value = next;
      if (document.activeElement === area) area.setSelectionRange(shift(selStart), shift(selEnd));
    },
    exportItems: () => [
      { icon: "description", label: t("exportText"), action: () => exportFile(`${title.value || t("activity_notes")}.txt`, area.value, "text/plain;charset=utf-8") },
      { icon: "markdown", label: t("exportMarkdown"), action: () => exportFile(`${title.value || t("activity_notes")}.md`, `# ${title.value || t("activity_notes")}\n\n${area.value}`, "text/markdown;charset=utf-8") },
      { icon: "sticky_note_2", label: t("copyForSupaNotes"), action: () => handoff(`${title.value}\n\n${area.value}`, "SupaNotes", "/supanotes/") },
      { icon: "article", label: t("copyForOmniWrite"), action: () => handoff(`${title.value}\n\n${area.value}`, "OmniWrite", "/omniwrite/") },
    ],
    destroy() { clearTimeout(timer); },
  };
  return view;
}

/* ---------------------------------------------------------------- timer and stopwatch */
function timerView(meeting, activity) {
  const display = el("div", { class: "meet-timer-display", role: "timer", "aria-live": "off" });
  const controls = el("div", { class: "meet-card-actions" });
  const node = el("div", { class: "meet-timer" }, display, controls);
  let frame = 0, rang = false;
  const remaining = () => { const v = activity.view; return v.running ? Math.max(0, v.endsAt - (Date.now() + meeting.state.serverOffset)) : v.remainingMs; };
  const tick = () => {
    const ms = remaining();
    display.textContent = formatDuration(Math.ceil(ms / 1000) * 1000);
    display.classList.toggle("is-done", ms <= 0);
    if (ms <= 0 && activity.view.running && !rang) { rang = true; void sounds.play("success", { key: activity.id + activity.view.endsAt }); announce(t("timerDone"), true); toast(t("timerDone"), "info"); }
    if (activity.view.running && ms > 0) frame = setTimeout(tick, 250);
  };
  function render() {
    clearTimeout(frame);
    if (activity.view.running) rang = remaining() <= 0 && rang;
    const mod = canModerate(meeting, activity);
    const send = (action, extra = {}) => void op(meeting, activity.id, { action, ...extra }).catch(() => {});
    controls.replaceChildren(...(mod ? [
      activity.view.running ? button(t("pause"), () => send("pause"), { iconName: "pause", primary: true }) : button(t(remaining() < activity.view.durationMs ? "resume" : "start"), () => send("start"), { iconName: "play_arrow", primary: true }),
      button(t("addMinute"), () => send("add", { ms: 60000 }), { iconName: "more_time" }),
      button(t("reset"), () => { rang = false; send("reset"); }, { iconName: "restart_alt" }),
      button(t("setTime"), async () => { const value = await promptDialog({ title: t("setTime"), label: t("minutes"), value: String(Math.round(activity.view.durationMs / 60000)) }); const minutes = Number(value); if (value !== null && minutes > 0) { rang = false; send("set", { durationMs: Math.round(minutes * 60000) }); } }, { iconName: "edit" }),
    ] : [el("p", { class: "mu-muted", text: t("timerControlledBy", { name: activity.startedByName }) })]));
    tick();
  }
  return { node, update(a) { activity = a; render(); }, destroy() { clearTimeout(frame); } };
}
function stopwatchView(meeting, activity) {
  const display = el("div", { class: "meet-timer-display", role: "timer" });
  const laps = el("ol", { class: "meet-laps" });
  const controls = el("div", { class: "meet-card-actions" });
  const node = el("div", { class: "meet-timer" }, display, controls, laps);
  let frame = 0;
  const elapsed = () => { const v = activity.view; return v.running ? v.elapsedMs + (Date.now() + meeting.state.serverOffset - v.serverNow) : v.elapsedMs; };
  const tick = () => { display.textContent = formatDuration(elapsed()); if (activity.view.running) frame = setTimeout(tick, 250); };
  function render() {
    clearTimeout(frame);
    activity.view.serverNow = activity.view.serverNow ?? Date.now() + meeting.state.serverOffset;
    const send = action => void op(meeting, activity.id, { action }).catch(() => {});
    controls.replaceChildren(...(canModerate(meeting, activity) ? [
      activity.view.running ? button(t("pause"), () => send("pause"), { iconName: "pause", primary: true }) : button(t("start"), () => send("start"), { iconName: "play_arrow", primary: true }),
      button(t("lap"), () => send("lap"), { iconName: "flag", disabled: !activity.view.running }),
      button(t("reset"), () => send("reset"), { iconName: "restart_alt" }),
    ] : []));
    laps.replaceChildren(...activity.view.laps.map((ms, i) => el("li", {}, el("span", { text: t("lapNumber", { number: i + 1 }) }), el("span", { text: formatDuration(ms) }))));
    tick();
  }
  return {
    node, update(a) { activity = a; render(); },
    exportItems: () => [{ icon: "table", label: t("exportCsv"), action: () => exportFile(`${t("activity_stopwatch")}.csv`, csv([[t("lap"), t("time")], ...activity.view.laps.map((ms, i) => [i + 1, formatDuration(ms)])]), "text/csv") }],
    destroy() { clearTimeout(frame); },
  };
}

/* ---------------------------------------------------------------- random picker */
function pickerView(meeting, activity) {
  const stage = el("div", { class: "meet-picker-stage", "aria-live": "polite" });
  const history = el("ol", { class: "meet-picker-history" });
  const controls = el("div", { class: "meet-card-actions" });
  const node = el("div", { class: "meet-picker" }, stage, controls, history);
  let lastCount = 0;
  function render() {
    const v = activity.view;
    const latest = v.picks[v.picks.length - 1];
    if (v.picks.length > lastCount && latest) {
      const reduced = document.documentElement.dataset.meetMotion === "reduced";
      stage.replaceChildren(avatar(latest.name, { size: 96 }), el("p", { class: "meet-picker-name" + (reduced ? "" : " is-new"), text: latest.pid === meeting.selfPid ? t("youWerePicked") : latest.name }));
      if (latest.pid === meeting.selfPid) announce(t("youWerePicked"), true);
    } else if (!latest) stage.replaceChildren(el("p", { class: "mu-muted", text: t("noPicksYet") }));
    lastCount = v.picks.length;
    const mod = canModerate(meeting, activity);
    controls.replaceChildren(...(mod ? [
      button(t("pickSomeone"), () => void op(meeting, activity.id, { action: "pick" }).catch(() => {}), { primary: true, iconName: "casino" }),
      button(t("reset"), () => void op(meeting, activity.id, { action: "reset" }).catch(() => {}), { iconName: "restart_alt" }),
      el("label", { class: "mu-check" }, (() => { const c = el("input", { type: "checkbox" }); c.checked = v.excludePicked; c.addEventListener("change", () => void op(meeting, activity.id, { action: "options", excludePicked: c.checked, pool: v.pool }).catch(() => {})); return c; })(), t("excludePicked")),
    ] : []));
    history.replaceChildren(...v.picks.slice().reverse().map(p => el("li", {}, el("span", { text: p.name }), el("span", { class: "mu-muted", text: formatTime(p.at) }))));
  }
  return { node, update(a) { activity = a; render(); }, exportItems: () => [{ icon: "table", label: t("exportCsv"), action: () => exportFile(`${t("activity_picker")}.csv`, csv([[t("name"), t("time")], ...activity.view.picks.map(p => [p.name, new Date(p.at).toISOString()])]), "text/csv") }], destroy() {} };
}

/* ---------------------------------------------------------------- shared presentation */
function presentationView(meeting, activity) {
  const image = el("img", { class: "meet-slide", alt: "" });
  const counter = el("span", { class: "meet-slide-counter" });
  const strip = el("div", { class: "meet-slide-strip", role: "list" });
  const controls = el("div", { class: "meet-slide-controls" });
  const node = el("div", { class: "meet-presentation", tabindex: "0" }, el("div", { class: "meet-slide-stage" }, image), controls, strip);
  const urls = new Map();
  async function urlFor(id) {
    if (!urls.has(id)) urls.set(id, meeting.session.attachmentUrl(id).catch(() => null));
    return urls.get(id);
  }
  const go = index => void op(meeting, activity.id, { action: "goto", index }).catch(() => {});
  node.addEventListener("keydown", event => {
    if (!canModerate(meeting, activity)) return;
    if (event.key === "ArrowRight" || event.key === "PageDown") go(Math.min(activity.view.slides.length - 1, activity.view.index + 1));
    if (event.key === "ArrowLeft" || event.key === "PageUp") go(Math.max(0, activity.view.index - 1));
  });
  async function render() {
    const v = activity.view;
    const slide = v.slides[v.index];
    counter.textContent = v.slides.length ? t("slideOf", { number: v.index + 1, count: v.slides.length }) : t("noSlides");
    image.alt = slide ? t("slideOf", { number: v.index + 1, count: v.slides.length }) + (v.title ? ` · ${v.title}` : "") : "";
    if (slide) { const url = await urlFor(slide.attachmentId); if (activity.view.slides[activity.view.index] === slide || activity.view.slides[activity.view.index]?.attachmentId === slide.attachmentId) image.src = url || ""; }
    else image.removeAttribute("src");
    const mod = canModerate(meeting, activity);
    controls.replaceChildren(
      mod ? iconButton("chevron_left", t("previousSlide"), () => go(Math.max(0, v.index - 1)), { disabled: v.index === 0 }) : null,
      counter,
      mod ? iconButton("chevron_right", t("nextSlide"), () => go(Math.min(v.slides.length - 1, v.index + 1)), { disabled: v.index >= v.slides.length - 1 }) : null,
      iconButton("fullscreen", t("fullscreen"), () => void node.requestFullscreen?.().catch(() => {})),
      mod ? (() => { const input = el("input", { type: "file", accept: "image/png,image/jpeg,image/webp,image/gif", multiple: true, hidden: true }); input.addEventListener("change", async () => { for (const file of input.files) { try { const up = await meeting.session.upload(file); await op(meeting, activity.id, { action: "add", attachmentId: up.id }); } catch (error) { meeting.errorToast(error, "errUpload"); } } input.value = ""; }); return el("span", {}, input, iconButton("add_photo_alternate", t("addSlides"), () => input.click())); })() : null);
    strip.replaceChildren(...v.slides.map((s, i) => {
      const thumb = el("img", { alt: t("slideOf", { number: i + 1, count: v.slides.length }), loading: "lazy" });
      void urlFor(s.attachmentId).then(url => { if (url) thumb.src = url; });
      return el("div", { class: "meet-slide-thumb" + (i === v.index ? " is-current" : ""), role: "listitem" },
        el("button", { type: "button", "aria-current": i === v.index ? "true" : undefined, disabled: !mod || undefined, onclick: () => go(i) }, thumb),
        mod ? iconButton("close", t("removeSlide"), () => void op(meeting, activity.id, { action: "remove", index: i }).catch(() => {}), { class: "mu-icon-btn-sm" }) : null);
    }));
  }
  return {
    node,
    shown() { node.focus(); },
    update(a) { activity = a; void render(); },
    destroy() { for (const promise of urls.values()) void promise.then(url => url && URL.revokeObjectURL(url)); urls.clear(); },
  };
}

/* ---------------------------------------------------------------- agenda */
function agendaView(meeting, activity) {
  const listNode = el("ol", { class: "meet-agenda-list" });
  const input = el("input", { class: "mu-input", maxlength: "300", placeholder: t("addAgendaItem"), "aria-label": t("addAgendaItem") });
  const minutes = el("input", { class: "mu-input meet-agenda-minutes", type: "number", min: "0", max: "600", placeholder: t("min"), "aria-label": t("minutes") });
  const form = el("div", { class: "meet-agenda-add" }, input, minutes, button(t("add"), () => add(), { iconName: "add" }));
  const node = el("div", { class: "meet-agenda" }, listNode, form);
  input.addEventListener("keydown", event => { if (event.key === "Enter") add(); });
  function add() {
    if (!input.value.trim()) return;
    op(meeting, activity.id, { action: "add", text: input.value.trim(), minutes: Number(minutes.value) || 0 }).then(() => { input.value = ""; minutes.value = ""; input.focus(); }, () => {});
  }
  function render() {
    const v = activity.view;
    const editable = v.editors === "everyone" || canModerate(meeting, activity);
    form.hidden = !editable;
    const total = v.items.reduce((sum, i) => sum + (i.minutes || 0), 0);
    listNode.replaceChildren(...v.items.map((item, index) => el("li", { class: "meet-agenda-item" + (item.done ? " is-done" : "") + (v.current === item.id ? " is-current" : ""), "aria-current": v.current === item.id ? "step" : undefined },
      el("label", { class: "mu-check" }, (() => { const c = el("input", { type: "checkbox", disabled: !editable || undefined, "aria-label": item.text }); c.checked = item.done; c.addEventListener("change", () => void op(meeting, activity.id, { action: "toggle", id: item.id }).catch(() => {})); return c; })()),
      el("span", { class: "meet-agenda-text", text: item.text }),
      item.minutes ? el("span", { class: "mu-badge", text: t("minutesShort", { count: item.minutes }) }) : null,
      editable ? el("span", { class: "meet-agenda-tools" },
        v.current !== item.id ? iconButton("play_arrow", t("setCurrent"), () => void op(meeting, activity.id, { action: "current", id: item.id }).catch(() => {}), { class: "mu-icon-btn-sm" }) : null,
        iconButton("arrow_upward", t("moveUp"), () => void op(meeting, activity.id, { action: "move", id: item.id, to: Math.max(0, index - 1) }).catch(() => {}), { class: "mu-icon-btn-sm", disabled: index === 0 }),
        iconButton("arrow_downward", t("moveDown"), () => void op(meeting, activity.id, { action: "move", id: item.id, to: Math.min(v.items.length - 1, index + 1) }).catch(() => {}), { class: "mu-icon-btn-sm", disabled: index === v.items.length - 1 }),
        iconButton("edit", t("edit"), async () => { const text = await promptDialog({ title: t("edit"), label: t("agendaItem"), value: item.text, maxLength: 300 }); if (text) void op(meeting, activity.id, { action: "edit", id: item.id, text }).catch(() => {}); }, { class: "mu-icon-btn-sm" }),
        iconButton("delete", t("delete"), () => void op(meeting, activity.id, { action: "remove", id: item.id }).catch(() => {}), { class: "mu-icon-btn-sm" })) : null)),
    total ? el("li", { class: "meet-agenda-total mu-muted", text: t("agendaTotal", { count: total }) }) : null);
  }
  const text = () => activity.view.items.map(i => `${i.done ? "[x]" : "[ ]"} ${i.text}${i.minutes ? ` (${i.minutes} min)` : ""}`).join("\n");
  return {
    node, update(a) { activity = a; render(); },
    exportItems: () => [
      { icon: "description", label: t("exportText"), action: () => exportFile(`${t("activity_agenda")}.txt`, text(), "text/plain;charset=utf-8") },
      { icon: "task_alt", label: t("copyForTasks"), action: () => handoff(activity.view.items.filter(i => !i.done).map(i => i.text).join("\n"), "Munetios Tasks", "/tasks/") },
    ],
    destroy() {},
  };
}

/* ---------------------------------------------------------------- brainstorming */
function brainstormView(meeting, activity) {
  const input = el("textarea", { class: "mu-textarea", rows: "2", maxlength: "500", placeholder: t("addIdeaPlaceholder"), "aria-label": t("addIdea") });
  const colors = ["purple", "pink", "blue", "green", "yellow", "orange"];
  let color = "purple";
  const swatches = el("div", { class: "meet-note-colors", role: "radiogroup", "aria-label": t("noteColor") });
  const board = el("div", { class: "meet-brainstorm-board" });
  const promptNode = el("p", { class: "meet-brainstorm-prompt" });
  const node = el("div", { class: "meet-brainstorm" }, promptNode, el("div", { class: "meet-brainstorm-add" }, input, swatches, button(t("addIdea"), () => add(), { primary: true, iconName: "add" })), board);
  input.addEventListener("keydown", event => { if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); add(); } });
  function renderSwatches() { swatches.replaceChildren(...colors.map(c => el("button", { type: "button", class: `meet-note-swatch is-${c}` + (color === c ? " is-active" : ""), role: "radio", "aria-checked": String(color === c), "aria-label": t("noteColor_" + c), onclick: () => { color = c; renderSwatches(); } }))); }
  function add() {
    if (!input.value.trim()) return;
    op(meeting, activity.id, { action: "add", text: input.value.trim(), color }).then(() => { input.value = ""; input.focus(); }, () => {});
  }
  function render() {
    const v = activity.view;
    promptNode.textContent = v.prompt || t("brainstormDefaultPrompt");
    const notes = [...v.notes].sort((a, b) => b.votes - a.votes || a.at - b.at);
    board.replaceChildren(...(notes.length ? notes.map(n => el("article", { class: `meet-sticky is-${n.color}` },
      el("p", { class: "meet-sticky-text", text: n.text }),
      el("div", { class: "meet-sticky-foot" },
        el("span", { class: "meet-sticky-name", text: n.mine ? t("you") : n.name || t("anonymous") }),
        el("button", { type: "button", class: "meet-sticky-vote" + (n.voted ? " is-voted" : ""), "aria-pressed": String(n.voted), "aria-label": t("voteIdea", { count: n.votes }), onclick: () => void op(meeting, activity.id, { action: n.voted ? "unvote" : "vote", id: n.id }).catch(() => {}) }, icon("thumb_up", n.voted), el("span", { text: String(n.votes) })),
        n.mine ? iconButton("edit", t("edit"), async () => { const text = await promptDialog({ title: t("edit"), label: t("idea"), value: n.text, multiline: true, maxLength: 500 }); if (text) void op(meeting, activity.id, { action: "edit", id: n.id, text }).catch(() => {}); }, { class: "mu-icon-btn-sm" }) : null,
        n.mine || canModerate(meeting, activity) ? iconButton("delete", t("delete"), () => void op(meeting, activity.id, { action: "remove", id: n.id }).catch(() => {}), { class: "mu-icon-btn-sm" }) : null))) : [el("p", { class: "mu-muted", text: t("noIdeas") })]));
  }
  renderSwatches();
  const text = () => `${activity.view.prompt || t("activity_brainstorm")}\n\n${[...activity.view.notes].sort((a, b) => b.votes - a.votes).map(n => `• ${n.text} (${n.votes})`).join("\n")}`;
  return {
    node, update(a) { activity = a; render(); },
    exportItems: () => [
      { icon: "description", label: t("exportText"), action: () => exportFile(`${t("activity_brainstorm")}.txt`, text(), "text/plain;charset=utf-8") },
      { icon: "sticky_note_2", label: t("copyForSupaNotes"), action: () => handoff(text(), "SupaNotes", "/supanotes/") },
    ],
    destroy() {},
  };
}

/* ---------------------------------------------------------------- breakout rooms */
function breakoutView(meeting, activity) {
  const node = el("div", { class: "meet-breakout" });
  function render() {
    const v = activity.view;
    const mod = meeting.isModerator;
    const people = [...meeting.state.participants.values()].filter(p => p.role === "participant");
    const roomOf = pid => v.rooms.find(r => r.members.includes(pid))?.id || "";
    const send = operation => void op(meeting, activity.id, operation).catch(() => {});
    if (!mod) {
      const mine = v.rooms.find(r => r.id === v.myRoom);
      node.replaceChildren(
        el("p", { class: "meet-dialog-text", text: v.status === "draft" ? t("breakoutPreparing") : v.status === "open" ? (mine ? t("breakoutAssigned", { name: mine.name }) : t("breakoutNotAssigned")) : t("breakoutClosed") }),
        v.status === "open" && v.allowChoose ? el("div", { class: "meet-breakout-rooms" }, v.rooms.map(r => el("div", { class: "mu-row" }, el("div", { class: "mu-row-info" }, el("span", { class: "mu-row-title", text: r.name }), el("span", { class: "mu-row-subtitle", text: t("peopleCount", { count: r.members.length }) })), button(t("joinRoom"), () => send({ action: "choose", roomId: r.id }), { primary: r.id === v.myRoom })))) : null);
      return;
    }
    node.replaceChildren(
      el("p", { class: "mu-muted", text: t("breakoutStatus_" + v.status) + (v.endsAt ? " · " + t("endsAt", { time: formatTime(v.endsAt) }) : "") }),
      el("div", { class: "meet-breakout-rooms" }, v.rooms.map(r => el("section", { class: "meet-breakout-room mu-card" },
        el("div", { class: "meet-card-head" }, el("h4", { text: r.name }), el("span", { class: "mu-badge", text: String(r.members.length) }),
          v.status === "draft" ? iconButton("edit", t("renameRoom"), async () => { const name = await promptDialog({ title: t("renameRoom"), label: t("name"), value: r.name, maxLength: 80 }); if (name) send({ action: "rename", roomId: r.id, name }); }, { class: "mu-icon-btn-sm" }) : null,
          v.status === "draft" && v.rooms.length > 1 ? iconButton("delete", t("removeRoom"), () => send({ action: "removeRoom", roomId: r.id }), { class: "mu-icon-btn-sm" }) : null,
          v.status === "open" && meeting.breakoutPasses ? button(t("visitRoom"), () => { const p = meeting.breakoutPasses.find(x => x.roomId === r.id); if (p) void meeting.switchMeeting(p.code, p.pass); }, { iconName: "login" }) : null),
        el("p", { class: "mu-muted", text: r.members.map(pid => meeting.nameOf(pid)).join(", ") || t("noOneAssigned") })))),
      v.status !== "closed" ? el("div", { class: "meet-breakout-assign" }, people.map(p => settingRow(p.name, null, select(t("roomFor", { name: p.name }), [{ value: "", label: t("mainRoom") }, ...v.rooms.map(r => ({ value: r.id, label: r.name }))], roomOf(p.pid), roomId => send({ action: "assign", pid: p.pid, roomId: roomId || null }))))) : null,
      el("div", { class: "meet-card-actions" },
        v.status === "draft" ? button(t("shuffle"), () => send({ action: "shuffle" }), { iconName: "shuffle" }) : null,
        v.status !== "closed" ? button(t("addRoom"), () => send({ action: "addRoom", name: t("roomNumber", { number: v.rooms.length + 1 }) }), { iconName: "add" }) : null,
        v.status === "draft" ? button(t("setDuration"), async () => { const value = await promptDialog({ title: t("setDuration"), label: t("minutes"), value: "15" }); const n = Number(value); if (n > 0) send({ action: "duration", minutes: Math.round(n) }); }, { iconName: "timer" }) : null,
        v.status === "open" ? button(t("messageAllRooms"), async () => { const text = await promptDialog({ title: t("messageAllRooms"), label: t("message"), multiline: true, maxLength: 1000, confirm: t("send") }); if (text) send({ action: "message", text }); }, { iconName: "campaign" }) : null,
        v.status === "draft" ? button(t("openRooms"), () => send({ action: "open" }), { primary: true, iconName: "meeting_room" }) : null,
        v.status === "open" ? button(t("closeRooms"), () => send({ action: "close" }), { danger: true, iconName: "door_front" }) : null));
  }
  return { node, update(a) { activity = a; render(); }, passes: () => render(), people: () => render(), destroy() {} };
}
