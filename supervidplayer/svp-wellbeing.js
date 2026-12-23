/*
 * SuperVidPlayer Wellbeing (loaded on every page).
 * Sleep timer, break reminders, bedtime reminder, daily watch time (kept only on this device),
 * daily limit nudge, notification quiet hours, grayscale and reduced stimulation.
 * Everything runs locally: nothing here is sent to a server.
 *
 * Events on window:
 *   "svp-wellbeing-sleep"  { reason }  the sleep timer finished; players should pause
 *   "svp-wellbeing-change"             timer or watch-time state changed (Settings re-renders)
 */
(() => {
  "use strict";
  if (window.SVPWellbeing) return;

  const ui = window.MunetiosExpressive;
  const controls = window.MunetiosUI;
  const settings = window.SVPSettings;
  const root = document.documentElement;
  const WATCH_KEY = "svp-watch-time";
  const NUDGE_KEY = "svp-wellbeing-nudges";
  const TIMER_KEY = "svp-sleep-timer";
  const AUTO_KEY = "svp-sleep-timer-auto";
  const SNOOZE_MINUTES = 10;
  const IDLE_RESET_SECONDS = 300;

  const css = document.createElement("link");
  css.rel = "stylesheet";
  css.href = "/supervidplayer/svp-wellbeing.css";
  document.head.append(css);

  const prefs = () => settings?.get?.().wellbeing || window.SVPSettingsValues?.fields.wellbeing || {};
  const t = (key, vars) => ui ? ui.t(key, vars) : key;
  const storage = {
    get(key, fallback, area = window.SVPStorage.local) {
      try { const value = JSON.parse(area.getItem(key)); return value ?? fallback; } catch { return fallback; }
    },
    set(key, value, area = window.SVPStorage.local) {
      if (value === null) area.removeItem(key);
      else area.setItem(key, JSON.stringify(value));
    },
  };
  const emit = () => window.dispatchEvent(new Event("svp-wellbeing-change"));
  const pad = n => String(n).padStart(2, "0");
  const dayKey = (date = new Date()) => date.getFullYear() + "-" + pad(date.getMonth() + 1) + "-" + pad(date.getDate());
  const minutesOf = hhmm => { const [h, m] = String(hhmm).split(":").map(Number); return h * 60 + m; };

  // ------------------------------------------------------------------ formatting
  function formatTime(hhmm) {
    if (controls?.formatPickerValue) return controls.formatPickerValue("time", hhmm, ui?.locale);
    return hhmm;
  }
  function formatDuration(seconds) {
    const total = Math.max(0, Math.round(seconds / 60));
    const hours = Math.floor(total / 60), minutes = total % 60;
    const unit = (value, name) => new Intl.NumberFormat(ui?.locale, { style: "unit", unit: name, unitDisplay: "short" }).format(value);
    if (!hours) return unit(minutes, "minute");
    return minutes ? unit(hours, "hour") + " " + unit(minutes, "minute") : unit(hours, "hour");
  }
  function formatClock(seconds) {
    const s = Math.max(0, Math.ceil(seconds));
    const h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), sec = s % 60;
    return (h ? h + ":" + pad(m) : m) + ":" + pad(sec);
  }
  // Is the current local time inside a "HH:MM"–"HH:MM" range (ranges may cross midnight)?
  function inRange(start, end, date = new Date()) {
    const now = date.getHours() * 60 + date.getMinutes(), a = minutesOf(start), b = minutesOf(end);
    if (a === b) return false;
    return a < b ? now >= a && now < b : now >= a || now < b;
  }

  // ------------------------------------------------------------------ appearance
  function applyAppearance() {
    const value = prefs();
    root.toggleAttribute("data-svp-grayscale", value.grayscale === true);
    root.toggleAttribute("data-svp-reduce-stimulation", value.reduceStimulation === true);
  }

  // ------------------------------------------------------------------ playback helpers
  const isPreview = video => video.hasAttribute("data-svp-preview");
  const playingVideos = () => [...document.querySelectorAll("video")].filter(video => !isPreview(video) && !video.paused && !video.ended && video.readyState > 1);
  function pauseAll(reason) {
    window.dispatchEvent(new CustomEvent("svp-wellbeing-sleep", { detail: { reason } }));
    // Fallback for players that don't listen for the event
    for (const video of document.querySelectorAll("video")) if (!video.paused) { try { video.pause(); } catch { /* ignore */ } }
  }

  // ------------------------------------------------------------------ watch time
  let pendingSeconds = 0;
  let continuousSeconds = 0;
  let idleSeconds = 0;
  let nextBreakAt = 0;
  function readWatch() {
    const value = storage.get(WATCH_KEY, {});
    return value && typeof value === "object" && !Array.isArray(value) ? value : {};
  }
  function flushWatch() {
    if (!pendingSeconds) return;
    const value = readWatch(), today = dayKey();
    value[today] = (Number(value[today]) || 0) + pendingSeconds;
    pendingSeconds = 0;
    storage.set(WATCH_KEY, value);
    emit();
  }
  function watchTime(days = 7) {
    const value = readWatch(), list = [];
    const date = new Date();
    date.setHours(12, 0, 0, 0);
    for (let index = days - 1; index >= 0; index--) {
      const day = new Date(date);
      day.setDate(date.getDate() - index);
      const key = dayKey(day);
      list.push({ date: key, day, seconds: (Number(value[key]) || 0) + (key === dayKey() ? pendingSeconds : 0) });
    }
    return list;
  }
  const todaySeconds = () => watchTime(1)[0].seconds;
  function clearWatchTime() {
    pendingSeconds = 0;
    storage.set(WATCH_KEY, null);
    storage.set(NUDGE_KEY, null);
    emit();
  }

  // ------------------------------------------------------------------ dialogs
  let dialog = null;
  function showDialog({ icon, title, body, actions }) {
    if (!controls?.openModal) { ui?.toast(title + " " + body); return; }
    closeDialog();
    const modal = document.createElement("div");
    modal.className = "mu-modal svp-wb-modal";
    modal.hidden = true;
    const id = "svpWb" + Math.random().toString(36).slice(2);
    modal.innerHTML = `<div class="mu-dialog liquid-glass" role="alertdialog" aria-modal="true" aria-labelledby="${id}T" aria-describedby="${id}B">
      <div class="mx-dialog-hero"><span class="mx-shape mx-shape-cookie" aria-hidden="true"></span><h2 id="${id}T"></h2><p id="${id}B"></p></div>
      <div class="mu-dialog-actions"></div></div>`;
    modal.querySelector(".mx-shape").append(ui.icon(icon));
    modal.querySelector("h2").textContent = title;
    modal.querySelector("p").textContent = body;
    const bar = modal.querySelector(".mu-dialog-actions");
    for (const action of actions) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = action.primary ? "mx-btn mx-btn-filled" : "mx-btn";
      if (action.icon) button.append(ui.icon(action.icon));
      const text = document.createElement("span");
      text.textContent = action.label;
      button.append(text);
      button.addEventListener("click", () => { closeDialog(); action.run?.(); });
      bar.append(button);
    }
    dialog = modal;
    controls.openModal(modal);
    ui.enhance(modal);
  }
  function closeDialog() {
    if (dialog && !dialog.hidden) controls.closeModal(dialog);
    dialog = null;
  }

  // ------------------------------------------------------------------ break reminders
  function breakDue() {
    showDialog({
      icon: "coffee", title: t("svpWbBreakTitle"), body: t("svpWbBreakBody", { time: formatDuration(continuousSeconds) }),
      actions: [
        { label: t("svpWbSnooze", { n: SNOOZE_MINUTES }), icon: "alarm-clock", run: () => { nextBreakAt = continuousSeconds + SNOOZE_MINUTES * 60; } },
        { label: t("svpWbTakeBreak"), icon: "pause", primary: true, run: () => { pauseAll("break"); continuousSeconds = 0; nextBreakAt = 0; } },
      ],
    });
  }

  // ------------------------------------------------------------------ bedtime + daily limit
  function nudges() { const value = storage.get(NUDGE_KEY, {}); return value && typeof value === "object" ? value : {}; }
  function markNudge(name, value) { storage.set(NUDGE_KEY, { ...nudges(), [name]: value }); }
  // Bedtime belongs to the night it started: after midnight it still counts as the previous day.
  function bedtimeNight() {
    const date = new Date();
    if (date.getHours() * 60 + date.getMinutes() < minutesOf(prefs().bedtimeEnd)) date.setDate(date.getDate() - 1);
    return dayKey(date);
  }
  let bedtimeSnoozedUntil = 0;
  function checkBedtime() {
    const value = prefs();
    if (!value.bedtime || !inRange(value.bedtimeStart, value.bedtimeEnd) || Date.now() < bedtimeSnoozedUntil) return;
    if (nudges().bedtime === bedtimeNight()) return;
    markNudge("bedtime", bedtimeNight());
    showDialog({
      icon: "moon", title: t("svpWbBedtimeTitle"),
      body: t("svpWbBedtimeBody", { start: formatTime(value.bedtimeStart), end: formatTime(value.bedtimeEnd) }),
      actions: [
        { label: t("svpWbSnooze", { n: SNOOZE_MINUTES }), icon: "alarm-clock", run: () => { markNudge("bedtime", null); bedtimeSnoozedUntil = Date.now() + SNOOZE_MINUTES * 60000; } },
        { label: t("svpWbStopWatching"), icon: "pause", primary: true, run: () => pauseAll("bedtime") },
      ],
    });
  }
  function checkLimit() {
    const limit = prefs().dailyLimit;
    if (!limit || prefs().trackWatchTime === false || todaySeconds() < limit * 60 || nudges().limit === dayKey()) return;
    markNudge("limit", dayKey());
    showDialog({
      icon: "hourglass", title: t("svpWbLimitTitle"), body: t("svpWbLimitBody", { time: formatDuration(limit * 60) }),
      actions: [
        { label: t("svpWbKeepWatching"), icon: "play" },
        { label: t("svpWbStopWatching"), icon: "pause", primary: true, run: () => pauseAll("daily-limit") },
      ],
    });
  }

  // ------------------------------------------------------------------ sleep timer
  // timer = { endsAt: ms } for a countdown, { endOfVideo: true } to stop when the current video ends,
  // { endsAt, waiting: true } once the countdown finished and it waits for the video to end.
  let timer = storage.get(TIMER_KEY, null, window.SVPStorage.session);
  if (timer && !(timer.endOfVideo || Number(timer.endsAt) > Date.now() - 1000)) timer = null;
  let chip = null;
  function saveTimer() { storage.set(TIMER_KEY, timer, window.SVPStorage.session); renderChip(); emit(); }
  function startSleepTimer(minutes, { endOfVideo = prefs().sleepEndOfVideo === true } = {}) {
    const value = Number(minutes);
    if (!(value > 0)) return;
    timer = { endsAt: Date.now() + value * 60000, minutes: value, endOfVideo: false, waitForEnd: endOfVideo };
    saveTimer();
    ui?.toast(t("svpWbTimerStarted", { time: formatDuration(value * 60) }), { icon: "moon" });
  }
  function sleepAfterVideo() {
    timer = { endsAt: null, endOfVideo: true };
    saveTimer();
    ui?.toast(t("svpWbTimerEndOfVideo"), { icon: "moon" });
  }
  function cancelSleepTimer(silent) {
    if (!timer) return;
    timer = null;
    saveTimer();
    if (!silent) ui?.toast(t("svpWbTimerCancelled"), { icon: "moon" });
  }
  function finishSleep() {
    timer = null;
    saveTimer();
    pauseAll("sleep-timer");
    ui?.toast(t("svpWbTimerDone"), { icon: "moon" });
  }
  function sleepStatus() {
    if (!timer) return null;
    return { endOfVideo: Boolean(timer.endOfVideo || timer.waiting), remaining: timer.endsAt ? Math.max(0, (timer.endsAt - Date.now()) / 1000) : null, waiting: Boolean(timer.waiting) };
  }
  function renderChip() {
    const status = sleepStatus();
    if (!status) { chip?.remove(); chip = null; return; }
    if (!chip) {
      chip = document.createElement("div");
      chip.className = "svp-wb-chip liquid-glass";
      chip.setAttribute("role", "group");
      chip.innerHTML = '<span class="svp-wb-chip-icon" aria-hidden="true"></span><span class="svp-wb-chip-text" role="timer" aria-live="off"></span><button type="button" class="mx-icon-btn mx-icon-btn-sm"></button>';
      chip.querySelector(".svp-wb-chip-icon").append(ui.icon("moon"));
      const cancel = chip.querySelector("button");
      cancel.append(ui.icon("x"));
      cancel.addEventListener("click", () => cancelSleepTimer());
      document.body.append(chip);
    }
    chip.setAttribute("aria-label", t("svpWbSleepTimer"));
    chip.querySelector("button").setAttribute("aria-label", t("svpWbCancelTimer"));
    chip.querySelector(".svp-wb-chip-text").textContent = status.endOfVideo || status.remaining === null
      ? t("svpWbUntilEndOfVideo") : t("svpWbTimerRemaining", { time: formatClock(status.remaining) });
  }
  // Videos that end while the timer waits for the end of the current video
  document.addEventListener("ended", event => {
    if (!(event.target instanceof HTMLMediaElement) || isPreview(event.target) || !timer) return;
    if (timer.endOfVideo || timer.waiting) finishSleep();
  }, true);
  // Default sleep timer: starts once per browser session when playback first begins
  document.addEventListener("play", event => {
    if (!(event.target instanceof HTMLMediaElement) || isPreview(event.target)) return;
    const minutes = prefs().sleepTimer;
    if (!minutes || timer || storage.get(AUTO_KEY, false, window.SVPStorage.session)) return;
    storage.set(AUTO_KEY, true, window.SVPStorage.session);
    startSleepTimer(minutes);
  }, true);

  // ------------------------------------------------------------------ the one-second clock
  let tick = 0;
  setInterval(() => {
    const value = prefs();
    const playing = playingVideos().length > 0;
    if (playing) {
      if (value.trackWatchTime !== false) pendingSeconds++;
      continuousSeconds++;
      idleSeconds = 0;
    } else if (++idleSeconds >= IDLE_RESET_SECONDS) { continuousSeconds = 0; nextBreakAt = 0; }

    if (timer?.endsAt && !timer.waiting && Date.now() >= timer.endsAt) {
      if (timer.waitForEnd && playing) { timer.waiting = true; saveTimer(); } else finishSleep();
    }
    if (chip) renderChip();

    if (playing && !dialog) {
      const reminder = value.breakReminder * 60;
      if (reminder > 0) {
        if (!nextBreakAt) nextBreakAt = reminder;
        if (continuousSeconds >= nextBreakAt) { nextBreakAt = continuousSeconds + reminder; breakDue(); }
      }
      checkBedtime();
      if (!dialog) checkLimit();
    }
    if (++tick % 15 === 0) flushWatch();
  }, 1000);
  addEventListener("pagehide", flushWatch);
  document.addEventListener("visibilitychange", () => { if (document.hidden) flushWatch(); });

  // ------------------------------------------------------------------ quiet hours (used by notifications)
  function isQuiet(date = new Date()) {
    const value = prefs();
    return value.quietHours === true && inRange(value.quietStart, value.quietEnd, date);
  }

  applyAppearance();
  document.addEventListener("svp-settings-change", () => { applyAppearance(); if (chip) renderChip(); });
  document.addEventListener("mx-locale", () => { if (chip) renderChip(); });
  if (timer) renderChip();

  window.SVPWellbeing = Object.freeze({
    startSleepTimer, sleepAfterVideo, cancelSleepTimer, sleepStatus,
    watchTime, todaySeconds, clearWatchTime, isQuiet, inRange,
    formatTime, formatDuration, formatClock, dayKey,
  });
})();
