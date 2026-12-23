/*
 * Ask Munetios AI in Munetios Tasks and Munetios Calendar: a field that turns plain words into tasks and calendar events.
 *
 * The request goes to /api/ai/assist (task "plan": GPT-OSS with safety filters) with only the text, the date and time,
 * the time zone, the language, and the day open in Calendar. Existing tasks and events are never sent.
 * The reply is JSON; normalize() checks every field before an app saves it.
 *
 * Things for the app that's open are added right away and can be undone. A task made in Calendar, or an event made in
 * Tasks, opens in the other app through a link whose #fragment holds it (never sent to a server), because each app
 * keeps its own encrypted storage. Nothing is saved there until the person confirms it.
 */
(() => {
  "use strict";
  const HANDOFF = "askAi";
  const FREQUENCIES = ["daily", "weekdays", "weekly", "monthly", "yearly"];
  const WEEKDAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
  const PRIORITIES = ["none", "low", "medium", "high", "urgent"];
  const APP_OF = { task: "tasks", event: "calendar" };

  /* ------------------------------------------------------------ checking what the model returned */
  const text = (value) => (typeof value === "string" ? value.replace(/\r\n?/g, "\n").trim() : "");
  const line = (value) => text(value).replace(/\s+/g, " ");
  const list = (value) => (Array.isArray(value) ? value : []);
  const count = (value) => (Number.isFinite(Number(value)) && Number(value) > 0 ? Math.round(Number(value)) : 0);
  function day(value) {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(line(value));
    if (!match) return "";
    const date = new Date(Date.UTC(+match[1], +match[2] - 1, +match[3]));
    return date.toISOString().slice(0, 10) === match[0] ? match[0] : "";
  }
  function time(value) {
    const match = /^(\d{1,2}):(\d{2})$/.exec(line(value));
    return match && +match[1] < 24 && +match[2] < 60 ? match[1].padStart(2, "0") + ":" + match[2] : "";
  }
  function zone(value) {
    const name = line(value);
    if (!name) return "";
    try { new Intl.DateTimeFormat("en", { timeZone: name }); return name; } catch { return ""; }
  }
  const addDays = (value, days) => {
    const date = new Date(value + "T00:00:00Z");
    date.setUTCDate(date.getUTCDate() + days);
    return date.toISOString().slice(0, 10);
  };
  const weekday = (value) => new Date(value + "T00:00:00Z").getUTCDay();
  const localDay = (date = new Date()) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
  const frequency = (value) => (FREQUENCIES.includes(value) ? value : "none");
  // A repeating item starts on a day it repeats on.
  function firstDay(start, days) {
    let date = start;
    if (days.length) while (!days.includes(weekday(date))) date = addDays(date, 1);
    return date;
  }

  function normalizeItem(raw, today) {
    const title = line(raw?.title);
    if (!title) return null;
    if (raw.type === "task") {
      const repeat = frequency(raw.repeat);
      const at = time(raw.time);
      let date = day(raw.date) || (at || repeat !== "none" ? today : "");
      if (repeat === "weekdays") date = firstDay(date, [1, 2, 3, 4, 5]);
      return {
        type: "task", title, notes: text(raw.notes), date, time: at,
        priority: PRIORITIES.includes(raw.priority) ? raw.priority : "none",
        tags: list(raw.tags).map(line).filter(Boolean), category: line(raw.category),
        repeat, estimateMinutes: count(raw.estimateMinutes), checklist: list(raw.checklist).map(line).filter(Boolean),
      };
    }
    if (raw.type !== "event") return null;
    const every = frequency(raw.repeat?.every);
    const days = every === "weekly" ? [...new Set(list(raw.repeat?.days).map((name) => WEEKDAYS.indexOf(line(name).toLowerCase().slice(0, 3))).filter((index) => index >= 0))].sort() : [];
    const given = day(raw.date) || today;
    const date = firstDay(given, every === "weekdays" ? [1, 2, 3, 4, 5] : days);
    const startTime = raw.allDay === true ? "" : time(raw.startTime);
    const endTime = startTime ? time(raw.endTime) : "";
    // Moving the first day moves the last day with it.
    let endDate = day(raw.endDate);
    let until = every === "none" ? "" : day(raw.repeat?.until);
    // "Every Tuesday until March" is a last day to repeat, not one event that lasts until March.
    if (every !== "none" && endDate > addDays(given, 1)) { until = until || endDate; endDate = ""; }
    endDate = endDate > given ? addDays(endDate, Math.round((Date.parse(date) - Date.parse(given)) / 86400000)) : date;
    if (endDate === date && endTime && endTime <= startTime) endDate = addDays(date, 1);
    return {
      type: "event", title, date, endDate, startTime, endTime, allDay: !startTime,
      timeZone: startTime ? zone(raw.timeZone) : "", location: line(raw.location), notes: text(raw.notes),
      kind: ["focus", "outOfOffice"].includes(raw.kind) ? raw.kind : "event",
      reminderMinutes: [...new Set(list(raw.reminderMinutes).filter((value) => Number.isFinite(value) && value >= 0).map(Math.round))],
      repeat: { every, interval: every === "none" ? 1 : count(raw.repeat?.interval) || 1, days, until: until >= date ? until : "", count: every === "none" ? 0 : count(raw.repeat?.count) },
    };
  }
  function normalize(plan, today = localDay()) {
    return { items: list(plan?.items).map((item) => normalizeItem(item, today)).filter(Boolean), message: text(plan?.message) };
  }

  /* ------------------------------------------------------------ passing an item to the other app */
  function handoffUrl(item) {
    const bytes = new TextEncoder().encode(JSON.stringify(item));
    let binary = "";
    for (const byte of bytes) binary += String.fromCharCode(byte);
    const code = btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    return window.MunetiosAppLinks.url(APP_OF[item.type], `#${HANDOFF}=${code}`);
  }
  // The item in this page's address, if there is one of this type. The address is cleaned either way.
  function takeHandoff(type) {
    const match = new RegExp(`^#${HANDOFF}=([A-Za-z0-9_-]+)$`).exec(location.hash);
    if (!match) return null;
    history.replaceState(history.state, "", location.pathname + location.search);
    try {
      const binary = atob(match[1].replace(/-/g, "+").replace(/_/g, "/"));
      const item = normalizeItem(JSON.parse(new TextDecoder().decode(Uint8Array.from(binary, (char) => char.charCodeAt(0)))), localDay());
      return item?.type === type ? item : null;
    } catch { return null; }
  }

  /* ------------------------------------------------------------ the field and its results */
  function h(tag, attrs = {}, ...children) {
    const node = document.createElement(tag);
    for (const [key, value] of Object.entries(attrs)) {
      if (value === undefined || value === null || value === false) continue;
      if (key === "class") node.className = value;
      else if (key === "text") node.textContent = value;
      else if (key.startsWith("on")) node.addEventListener(key.slice(2), value);
      else node.setAttribute(key, value === true ? "" : value);
    }
    node.append(...children.flat().filter(Boolean));
    return node;
  }
  const icon = (name) => h("span", { class: "mu-icon", "aria-hidden": "true", text: name });

  /*
   * mount(options) returns { element, input, propose(item), relabel() }.
   *   app                 "tasks" or "calendar"
   *   locale()            the app's language
   *   selectedDate()      the day open in Calendar (optional)
   *   add(item)           saves an item of this app's type; resolves with { undo(), open() }
   *   formatDay(date), formatTime(time), repeatLabel(frequency), details(item)   wording for the results
   *   withoutAi(text)     adds it with the app's own date and time reader; resolves true when it was added
   */
  function mount(options) {
    const t = (key, vars) => {
      const all = window.MunetiosAskAIStrings || {};
      let value = all[window.MunetiosLocales?.resolve(options.locale()) || "en-US"]?.[key] ?? all["en-US"]?.[key] ?? key;
      for (const [name, replacement] of Object.entries(vars || {})) value = value.split(`{${name}}`).join(replacement);
      return value;
    };
    const ownType = options.app === "calendar" ? "event" : "task";
    const id = "munetiosAsk";
    let controller = null;

    const input = h("input", { id: id + "Input", type: "text", dir: "auto", autocomplete: "off", "aria-describedby": id + "Help" });
    const submitLabel = h("span");
    const submit = h("button", { type: "submit", class: "mu-btn mu-btn-primary" }, icon("auto_awesome"), submitLabel);
    const form = h("form", { class: "ask-ai-form", novalidate: true }, h("label", { class: "mu-search ask-ai-field" }, icon("auto_awesome"), input), submit);
    const help = h("p", { id: id + "Help", class: "mu-muted ask-ai-help" });
    const status = h("p", { class: "ask-ai-status", role: "status", "aria-live": "polite" });
    const close = h("button", { type: "button", class: "mu-icon-btn mu-icon-btn-soft", onclick: () => reset(true) }, icon("close"));
    const rows = h("div", { class: "ask-ai-items" });
    const actions = h("div", { class: "ask-ai-actions" });
    const card = h("section", { class: "ask-ai-card mu-glass", hidden: true }, h("div", { class: "ask-ai-card-head" }, status, close), rows, actions);
    const element = h("div", { class: "ask-ai", "data-app": options.app }, form, help, card);

    function relabel() {
      input.placeholder = t(options.app === "calendar" ? "placeholderCalendar" : "placeholderTasks");
      input.setAttribute("aria-label", t("ask"));
      // Calendar already has a Create button right above.
      submitLabel.textContent = t(options.app === "calendar" ? "ask" : "create");
      help.textContent = t("help");
      card.setAttribute("aria-label", t("ask"));
      close.setAttribute("aria-label", t("close"));
      close.setAttribute("data-tooltip", t("close"));
    }
    function reset(focus) {
      controller?.abort();
      controller = null;
      card.hidden = true;
      rows.replaceChildren(); actions.replaceChildren(); status.textContent = "";
      busy(false);
      if (focus) input.focus();
    }
    function busy(on) {
      submit.disabled = on;
      input.readOnly = on;
      form.setAttribute("aria-busy", String(on));
    }
    function show(message, type = "") {
      card.hidden = false;
      card.dataset.state = type;
      status.textContent = message;
      rows.replaceChildren(); actions.replaceChildren();
    }

    function when(item) {
      const repeat = item.type === "event" ? item.repeat.every : item.repeat;
      const span = item.type === "event" && item.endDate > item.date && (item.allDay || item.endDate > addDays(item.date, 1));
      const start = item.startTime || item.time;
      return [
        item.date ? options.formatDay(item.date) + (span ? " – " + options.formatDay(item.endDate) : "") : "",
        start ? options.formatTime(start) + (item.endTime ? " – " + options.formatTime(item.endTime) : "") : "",
        repeat === "none" ? "" : options.repeatLabel(repeat),
        item.location, ...(item.type === ownType ? options.details?.(item) || [] : []),
      ].filter(Boolean).join(" · ");
    }
    function row(item, ...buttons) {
      const about = when(item);
      return h("div", { class: "ask-ai-item" },
        h("span", { class: "mu-icon-circle", "aria-hidden": "true" }, icon(item.type === "event" ? "event" : "task_alt")),
        h("div", { class: "ask-ai-item-text" },
          h("span", { class: "mu-row-title", dir: "auto", text: item.title }),
          h("span", { class: "mu-muted", text: t(item.type) + (about ? " · " + about : "") })),
        h("div", { class: "ask-ai-item-actions" }, buttons));
    }
    const button = (name, label, run, extra = "", title = "") => h("button", { type: "button", class: "mu-btn " + extra, "aria-label": title ? `${label}: ${title}` : undefined, onclick: run }, icon(name), h("span", { text: label }));

    function savedRow(item, saved) {
      const undo = button("undo", t("undo"), async () => {
        undo.disabled = true;
        try { await saved.undo(); } catch { undo.disabled = false; status.textContent = t("errSave", { title: item.title }); return; }
        node.remove();
        status.textContent = t("undone", { title: item.title });
      }, "", item.title);
      const node = row(item, button("edit", t("edit"), () => saved.open(), "mu-btn-ghost", item.title), undo);
      return node;
    }
    function otherAppRow(item) {
      const label = t(item.type === "event" ? "openCalendar" : "openTasks");
      return row(item, h("a", { class: "mu-btn mu-btn-primary", href: handoffUrl(item), target: "_blank", rel: "noopener", "aria-label": `${label}: ${item.title}` }, icon("open_in_new"), h("span", { text: label })));
    }
    // An item that came from the other app: saved only when the person presses Add.
    function propose(item) {
      show(t("review"), "review");
      const add = button("add", t("add"), async () => {
        add.disabled = true;
        try { rows.replaceChildren(savedRow(item, await options.add(item))); status.textContent = t("added"); card.dataset.state = "done"; }
        catch { add.disabled = false; status.textContent = t("errSave", { title: item.title }); }
      }, "mu-btn-primary", item.title);
      rows.append(row(item, add));
      card.scrollIntoView({ block: "nearest" });
      add.focus({ preventScroll: true });
    }

    function fail(error, request) {
      const blocked = error?.code === "blocked";
      const key = blocked ? (error.stage === "request" ? "errBlockedRequest" : "errBlockedReply")
        : { safetyUnavailable: "errSafety", offline: "errOffline", aiBusy: "errBusy", emptyReply: "errNothing" }[error?.code] || "errUnavailable";
      show(t(key), "error");
      if (!blocked) offerWithoutAi(request);
    }
    function offerWithoutAi(request) {
      actions.append(button(ownType === "event" ? "event" : "add_task", t("withoutAi"), async () => {
        if (await options.withoutAi(request)) { input.value = ""; reset(true); }
      }));
    }

    async function ask() {
      const request = input.value.trim();
      if (!request) { show(t("errEmpty"), "error"); input.focus(); return; }
      controller?.abort();
      const mine = controller = new AbortController();
      busy(true);
      show(t("working"), "busy");
      rows.append(h("div", { class: "ask-ai-skeleton", "aria-hidden": "true" }, h("span", { class: "mu-skeleton is-text" }), h("span", { class: "mu-skeleton is-text" })));
      const now = new Date();
      const today = localDay(now);
      let plan;
      try {
        const reply = await window.MunetiosAIAssist.stream({
          app: options.app, task: "plan", prompt: request, locale: options.locale(),
          context: {
            now: `${today}T${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`,
            timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || "", selectedDate: options.selectedDate?.() || "",
          },
        }, { signal: mine.signal, onStatus: (stage) => { if (mine === controller && stage === "checking") status.textContent = t("checking"); } });
        plan = normalize(JSON.parse(reply), options.selectedDate?.() || today);
      } catch (error) {
        if (mine !== controller) return;
        busy(false);
        fail(error instanceof SyntaxError ? { code: "emptyReply" } : error, request);
        return;
      }
      if (mine !== controller) return;
      if (!plan.items.length) {
        busy(false);
        show(plan.message || t("errNothing"), "error");
        return;
      }
      const nodes = [], failed = [];
      let added = 0;
      for (const item of plan.items) {
        if (item.type !== ownType) { nodes.push(otherAppRow(item)); continue; }
        try { nodes.push(savedRow(item, await options.add(item))); added++; }
        catch { failed.push(item.title); }
      }
      busy(false);
      controller = null;
      show(failed.length ? t("errSave", { title: failed.join(", ") }) : t(added ? "added" : "review"), failed.length ? "error" : "done");
      rows.append(...nodes);
      if (nodes.length) actions.append(h("p", { class: "mu-muted", text: t("disclaimer") }));
      if (!failed.length) input.value = "";
    }

    form.addEventListener("submit", (event) => { event.preventDefault(); if (!submit.disabled) ask(); });
    form.addEventListener("keydown", (event) => { if (event.key === "Escape" && !card.hidden) { event.stopPropagation(); reset(true); } });
    relabel();
    return { element, input, propose, relabel };
  }

  window.MunetiosAskAI = Object.freeze({ mount, normalize, takeHandoff, handoffUrl });
})();
