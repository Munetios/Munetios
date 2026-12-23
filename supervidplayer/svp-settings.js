(() => {
  "use strict";
  if (document.currentScript && !document.currentScript.isConnected) return;

  const page = window.SVPRender?.host(document.currentScript, "[data-svp-settings-view]") ??
    document.currentScript.closest("[data-svp-settings-view]");
  const ui = window.MunetiosExpressive;
  const controls = window.MunetiosUI;
  const state = window.SVPSettings;
  const schema = window.SVPSettingsValues;
  const nav = page.querySelector("[data-svp-settings-nav]");
  const title = page.querySelector("#svpSettingsSectionTitle");
  const content = page.querySelector("[data-svp-settings-controls]");
  const customModal = page.querySelector("#svpCustomizeSidebar");
  const deleteModal = page.querySelector("#svpDeleteChannel");
  const deleteForm = deleteModal.querySelector("form");
  const deleteSubmit = deleteForm.querySelector("[type=submit]");
  const confirmation = deleteForm.elements.confirmation;
  const sections = {
    general: ["svpSettingsGeneral", "settings"],
    appearance: ["svpSettingsAppearance", "palette"],
    notifications: ["notifications", "bell"],
    channels: ["svpSettingsChannels", "users"],
    privacy: ["svpSettingsPrivacy", "shield-check"],
    safety: ["settingsSafety", "shield"],
    recommendations: ["settingsRecommendations", "thumbs-up"],
    captions: ["settingsCaptions", "captions"],
    wellbeing: ["svpSettingsWellbeing", "heart"],
    downloads: ["downloads", "download"],
    advanced: ["svpSettingsAdvanced", "sliders-horizontal"],
  };
  const switches = {
    general: [["alwaysCaptions", "svpAlwaysCaptions"], ["videoPreviews", "svpHomePreviews"], ["reactionPercent", "svpReactionPercent"]],
    notifications: [["mentions", "svpNotifyMentions"], ["uploads", "svpNotifyUploads"], ["comments", "svpNotifyComments"], ["replies", "svpNotifyReplies"], ["posts", "svpNotifyPosts"]],
    privacy: [["allowMentions", "svpAllowMentions"], ["privateFollowers", "svpPrivateFollowers"], ["hideTrending", "svpHideTrending"]],
    advanced: [["debugVideo", "svpDebugVideo"], ["syncDuration", "svpSyncDuration"]],
  };
  const lifecycle = new AbortController();
  const wellbeing = () => window.SVPWellbeing;
  if (window.SVPMicSounds) window.SVPMicSounds.ready.then(() => { if (section === "advanced" && !lifecycle.signal.aborted) render(); });
  const fromHash = () => { const name = decodeURIComponent(location.hash.slice(1)); return Object.hasOwn(sections, name) ? name : null; };
  let section = fromHash() || "general";
  let channels = [];
  let channelState = "idle";
  let deleting;
  let draft;

  function element(tag, classes = "") {
    const node = document.createElement(tag);
    if (classes) node.className = classes;
    return node;
  }

  function label(key, classes) {
    const node = element("span", classes);
    node.dataset.mxI18n = key;
    return node;
  }

  function action(key, icon, handler, classes = "mx-btn") {
    const node = element("button", classes);
    node.type = "button";
    if (icon) node.append(ui.icon(icon));
    node.append(label(key));
    node.addEventListener("click", handler);
    return node;
  }

  function save(patch) {
    return state.save(patch).then(() => true, () => {
      ui.toast(ui.t("svpSettingsUpdateFailed"), { type: "error" });
      render();
      return false;
    });
  }

  function setting(path) {
    const [group, name] = path.split(".");
    return name ? state.get()[group][name] : state.get()[group];
  }

  function update(path, value) {
    const [group, name] = path.split(".");
    return save(name ? { [group]: { [name]: value } } : { [group]: value });
  }

  function toggle(path, key) {
    const row = element("label", "mx-list-item");
    row.dataset.setting = path;
    const slider = element("span", "mx-switch");
    const check = element("input");
    check.type = "checkbox";
    check.role = "switch";
    check.checked = setting(path);
    check.addEventListener("change", () => update(path, check.checked));
    const track = element("span", "mx-switch-track");
    const thumb = element("span", "mx-switch-thumb");
    thumb.append(ui.icon("check"));
    track.append(thumb);
    slider.append(check, track);
    row.append(label(key, "mx-list-text"), slider);
    return row;
  }

  function toggleList(entries, group) {
    const list = element("ul", "mx-list mx-list-plain");
    for (const [name, key] of entries) {
      const item = element("li");
      item.append(toggle(group ? group + "." + name : name, key));
      list.append(item);
    }
    return list;
  }

  function dropdown(key, path, options, selected = setting(path), change = value => update(path, value)) {
    const field = element("label", "mx-select-field");
    field.dataset.setting = path;
    const select = element("select", "mu-select");
    for (const [value, name] of options) {
      const option = element("option");
      option.value = value;
      option.textContent = name;
      select.append(option);
    }
    select.value = selected;
    select.addEventListener("change", () => change(select.value));
    field.append(label(key, "mu-field-label"), select);
    return field;
  }

  function colorPicker(key, path) {
    const value = setting(path);
    const group = element("div", "mx-select-field");
    group.dataset.setting = path;
    const button = element("button", "mu-picker-field");
    button.type = "button";
    button.setAttribute("aria-labelledby", key);
    const caption = label(key, "mu-field-label");
    caption.id = key;
    const swatch = element("span", "mu-picker-swatch");
    swatch.style.backgroundColor = value;
    swatch.setAttribute("aria-hidden", "true");
    button.append(swatch, document.createTextNode(value));
    button.addEventListener("click", () => controls.pickColor({
      anchor: button, value, locale: ui.locale, labels: { color: ui.t(key), done: ui.t("svpSettingsSave"), close: ui.t("close") },
      onPick: color => update(path, color),
    }));
    group.append(caption, button);
    return group;
  }

  function channelError() {
    const message = element("p");
    message.dataset.mxI18n = "svpChannelsFailed";
    message.setAttribute("role", "status");
    return [message, action("retry", "refresh-cw", loadChannels)];
  }

  function activeChannel() {
    return channels.find(channel => channel.id === state.get().activeChannelId) || channels[0];
  }

  function channelsList() {
    const list = element("ul", "mx-list");
    for (const channel of channels) {
      const item = element("li");
      const row = element("button", "mx-list-item");
      row.type = "button";
      row.dataset.setting = "channel-" + channel.id;
      const selected = activeChannel()?.id === channel.id;
      row.classList.toggle("is-selected", selected);
      row.setAttribute("aria-pressed", String(selected));
      const picture = /^data:image\/(png|jpeg|webp|gif);base64,[a-z\d+/=]+$/i.test(channel.avatar || "");
      if (picture) {
        const img = element("img", "svp-settings-role-avatar");
        img.alt = "";
        img.src = channel.avatar;
        row.append(img);
      } else row.append(ui.icon("circle-user"));
      const details = element("span", "mx-list-text");
      const name = element("span", "mx-list-title");
      name.textContent = channel.name;
      const handle = element("bdi", "mx-list-sub");
      handle.textContent = "@" + (channel.username || channel.handle || "");
      details.append(name, handle);
      row.append(details);
      if (selected) row.append(ui.icon("check"));
      row.addEventListener("click", () => save({ activeChannelId: channel.id }));
      item.append(row);
      list.append(item);
    }
    return list;
  }

  async function loadChannels() {
    if (channelState === "pending") return;
    channelState = "pending";
    render();
    try {
      channels = await state.track(async () => {
        const response = await fetch("/api/supervidplayer/channels", { signal: lifecycle.signal });
        if (!response.ok) throw new Error("Channels request failed");
        const data = await response.json();
        if (!Array.isArray(data.channels)) throw new Error("Invalid channels response");
        return data.channels;
      });
      channelState = "ready";
    } catch {
      channelState = "failed";
    }
    if (!lifecycle.signal.aborted) render();
  }

  function intervalOptions() {
    const numbers = new Intl.NumberFormat(ui.locale, { style: "unit", unit: "minute", unitDisplay: "long" });
    return schema.intervals.map(value => [value, value ? numbers.format(value) : ui.t("svpSafeOff")]);
  }

  function heading(key) {
    const node = element("h3", "svp-settings-subhead");
    node.dataset.mxI18n = key;
    return node;
  }

  function timeField(key, path) {
    const value = setting(path);
    const group = element("div", "mx-select-field");
    group.dataset.setting = path;
    const caption = label(key, "mu-field-label");
    caption.id = "svpTime-" + path.replace(".", "-");
    const button = element("button", "mu-picker-field");
    button.type = "button";
    button.setAttribute("aria-labelledby", caption.id + " " + caption.id + "-value");
    button.setAttribute("aria-haspopup", "dialog");
    button.setAttribute("aria-expanded", "false");
    const text = element("span");
    text.id = caption.id + "-value";
    text.textContent = wellbeing()?.formatTime(value) || value;
    button.append(ui.icon("clock"), text);
    button.addEventListener("click", () => controls.pickTime({
      anchor: button, value, locale: ui.locale,
      labels: { time: ui.t(key), hour: ui.t("svpWbHour"), minute: ui.t("svpWbMinute"), now: ui.t("svpWbNow"), done: ui.t("svpWbDone") },
      onPick: time => { if (time !== value) update(path, time); },
      onClose: () => button.setAttribute("aria-expanded", "false"),
    }));
    group.append(caption, button);
    return group;
  }

  function minuteOptions(values) {
    const numbers = new Intl.NumberFormat(ui.locale, { style: "unit", unit: "minute", unitDisplay: "long" });
    return values.map(value => [value, value ? (value % 60 === 0 && value >= 120 ? new Intl.NumberFormat(ui.locale, { style: "unit", unit: "hour", unitDisplay: "long" }).format(value / 60) : numbers.format(value)) : ui.t("svpSafeOff")]);
  }

  function quietHoursControls(withHeading) {
    const view = [];
    if (withHeading) view.push(heading("svpWbQuietHours"));
    const help = element("p", "mu-muted");
    help.dataset.mxI18n = "svpWbQuietHelp";
    view.push(help, toggleList([["quietHours", "svpWbQuietHoursSwitch"]], "wellbeing"));
    if (setting("wellbeing.quietHours")) {
      const times = element("div", "svp-settings-times");
      times.append(timeField("svpWbFrom", "wellbeing.quietStart"), timeField("svpWbUntil", "wellbeing.quietEnd"));
      view.push(times);
    }
    return view;
  }

  function sleepStatusText() {
    const status = wellbeing()?.sleepStatus();
    if (!status) return ui.t("svpWbTimerOff");
    if (status.endOfVideo || status.remaining === null) return ui.t("svpWbUntilEndOfVideo");
    return ui.t("svpWbTimerRemaining", { time: wellbeing().formatClock(status.remaining) });
  }

  function watchChart(days) {
    const figure = element("figure", "svp-wb-chart");
    const max = Math.max(60, ...days.map(day => day.seconds));
    const caption = element("figcaption", "mx-visually-hidden");
    caption.dataset.mxI18n = "svpWbChartLabel";
    const bars = element("ol", "svp-wb-bars");
    const weekday = new Intl.DateTimeFormat(ui.locale, { weekday: "short" });
    const full = new Intl.DateTimeFormat(ui.locale, { weekday: "long", month: "long", day: "numeric" });
    for (const day of days) {
      const item = element("li", "svp-wb-bar");
      const text = full.format(day.day) + ": " + wellbeing().formatDuration(day.seconds);
      item.setAttribute("aria-label", text);
      item.dataset.tooltip = text;
      item.tabIndex = 0;
      if (day.date === wellbeing().dayKey()) item.classList.add("is-today");
      const track = element("span", "svp-wb-bar-track");
      const fill = element("span", "svp-wb-bar-fill");
      fill.style.blockSize = (day.seconds / max * 100).toFixed(1) + "%";
      if (day.seconds > 0) fill.style.minBlockSize = "4px";
      track.append(fill);
      const name = element("span", "svp-wb-bar-day");
      name.setAttribute("aria-hidden", "true");
      name.textContent = weekday.format(day.day);
      item.append(track, name);
      bars.append(item);
    }
    const limit = setting("wellbeing.dailyLimit");
    if (limit && limit * 60 <= max) {
      const line = element("span", "svp-wb-limit");
      line.style.insetBlockEnd = "calc(var(--svp-wb-track) * " + (limit * 60 / max).toFixed(3) + " + var(--svp-wb-label))";
      line.setAttribute("aria-hidden", "true");
      bars.append(line);
    }
    figure.append(caption, bars);
    return figure;
  }

  function watchSummary(tools) {
    const days = tools.watchTime(7);
    const stats = element("div", "svp-wb-stats");
    for (const [key, seconds, icon] of [["svpWbToday", days.at(-1).seconds, "sun"], ["svpWbThisWeek", days.reduce((sum, day) => sum + day.seconds, 0), "calendar-days"]]) {
      const stat = element("div", "mx-stat svp-wb-stat");
      const head = element("div", "mx-stat-head");
      const shape = element("span", "mx-shape mx-shape-cookie");
      shape.setAttribute("aria-hidden", "true");
      shape.append(ui.icon(icon));
      head.append(shape, label(key));
      const value = element("div", "mx-stat-value");
      value.textContent = tools.formatDuration(seconds);
      stat.append(head, value);
      stats.append(stat);
    }
    return [stats, watchChart(days)];
  }

  // Watch time and the timer state change while Settings is open: refresh just those parts
  let timerShown = null;
  function refreshWellbeing() {
    if (section !== "wellbeing" || !wellbeing()) return;
    const active = Boolean(wellbeing().sleepStatus());
    if (timerShown !== null && active !== timerShown) { render(); return; }
    const stats = content.querySelector(".svp-wb-stats"), chart = content.querySelector(".svp-wb-chart");
    if (!stats || !chart || chart.contains(document.activeElement)) return;
    const [nextStats, nextChart] = watchSummary(wellbeing());
    stats.replaceWith(nextStats);
    chart.replaceWith(nextChart);
    ui.enhance(nextStats);
    ui.translate(nextStats);
    ui.translate(nextChart);
  }

  // Settings > Advanced > Microphone sounds: any file for each voice search cue, kept on this device only
  function micSoundControls() {
    const sounds = window.SVPMicSounds;
    const help = element("p", "mu-muted");
    help.dataset.mxI18n = "svpMicSoundsHelp";
    const stopHelp = element("p", "mu-muted");
    stopHelp.dataset.mxI18n = "svpMicStopTogether";
    if (!sounds) return [heading("svpMicSounds"), help];
    const list = element("ul", "mx-list mx-list-plain svp-mic-sounds");
    const size = bytes => new Intl.NumberFormat(ui.locale, { style: "unit", unit: bytes >= 1048576 ? "megabyte" : "kilobyte", maximumFractionDigits: 1 }).format(bytes / (bytes >= 1048576 ? 1048576 : 1024));
    for (const group of sounds.cues) {
      for (const cue of group === "stop" ? ["stop", "stopSecond"] : [group]) {
      const custom = sounds.info(cue);
      const item = element("li", "mx-list-item svp-mic-sound");
      item.dataset.setting = "micSound." + cue;
      const text = element("div", "svp-mic-sound-text");
      const name = label("svpMicCue_" + cue, "svp-mic-sound-name");
      const file = element("span", "mu-muted svp-mic-sound-file");
      if (custom) { file.append(element("bdi")); file.firstChild.textContent = custom.name; file.append(" · " + size(custom.size)); }
      else file.dataset.mxI18n = "svpMicDefault";
      text.append(name, file);
      const input = element("input");
      input.type = "file"; // any file: the browser plays what it can, the built-in sound covers the rest
      input.hidden = true;
      input.addEventListener("change", async () => {
        const chosen = input.files?.[0];
        input.value = "";
        if (!chosen) return;
        try {
          await sounds.set(cue, chosen);
          ui.toast(ui.t("svpMicSaved"), { icon: "check" });
        } catch { ui.toast(ui.t("svpMicSaveFailed"), { type: "error" }); }
        render();
      });
      const choose = action("svpMicChoose", "paperclip", () => input.click(), "mx-btn mx-btn-tonal");
      choose.dataset.mxI18nLabel = "svpMicChooseFor_" + cue;
      const preview = action("svpMicPreview", "play", async () => {
        const playedCustom = await sounds.preview(cue);
        if (sounds.info(cue) && playedCustom === false) ui.toast(ui.t("svpMicCantPlay"), { type: "error" });
      }, "mx-btn mx-btn-tonal");
      const actions = element("div", "svp-mic-sound-actions");
      actions.append(input, choose, preview);
      if (custom) actions.append(action("svpMicReset", "rotate-ccw", async () => {
        try { await sounds.clear(cue); } catch { ui.toast(ui.t("svpMicSaveFailed"), { type: "error" }); }
        render();
      }, "mx-btn mx-btn-text"));
      item.append(text, actions);
      list.append(item);
      }
    }
    return [heading("svpMicSounds"), help, stopHelp, list];
  }

  function wellbeingControls() {
    const tools = wellbeing();
    const view = [];
    if (!tools) { view.push(label("couldNotLoad")); return view; }
    // Watch time
    view.push(heading("svpWbWatchTime"));
    if (setting("wellbeing.trackWatchTime")) view.push(...watchSummary(tools));
    const privacy = element("p", "mu-muted");
    privacy.dataset.mxI18n = "svpWbWatchPrivacy";
    view.push(privacy, toggleList([["trackWatchTime", "svpWbTrackWatchTime"]], "wellbeing"));
    view.push(dropdown("svpWbDailyLimit", "wellbeing.dailyLimit", minuteOptions(schema.dailyLimits), setting("wellbeing.dailyLimit"), value => update("wellbeing.dailyLimit", Number(value))));
    view.push(action("svpWbClearWatchTime", "trash-2", async () => {
      if (window.SVPVideos?.confirm && !await window.SVPVideos.confirm({ title: "svpWbClearTitle", body: "svpWbClearBody", action: "svpWbClearWatchTime", icon: "trash-2" })) return;
      tools.clearWatchTime();
      ui.toast(ui.t("svpWbCleared"), { type: "success" });
    }));
    // Sleep timer
    view.push(heading("svpWbSleepTimer"));
    const status = element("p", "svp-wb-status");
    status.dataset.svpSleepStatus = "";
    status.setAttribute("role", "timer");
    status.textContent = sleepStatusText();
    view.push(status);
    const buttons = element("div", "svp-settings-actions");
    const active = tools.sleepStatus();
    timerShown = Boolean(active);
    const minutes = setting("wellbeing.sleepTimer") || 30;
    const start = action("svpWbStartTimerFor", "moon", () => tools.startSleepTimer(minutes), "mx-btn mx-btn-filled");
    start.lastChild.dataset.mxI18nName = tools.formatDuration(minutes * 60);
    start.dataset.setting = "sleep-start";
    const end = action("svpWbStopAfterVideo", "square-play", () => tools.sleepAfterVideo());
    end.dataset.setting = "sleep-end";
    buttons.append(start, end);
    if (active) {
      const cancel = action("svpWbCancelTimer", "x", () => tools.cancelSleepTimer());
      cancel.dataset.setting = "sleep-cancel";
      buttons.append(cancel);
    }
    view.push(buttons);
    view.push(dropdown("svpSleepTimer", "wellbeing.sleepTimer", intervalOptions(), setting("wellbeing.sleepTimer"), value => update("wellbeing.sleepTimer", Number(value))));
    const sleepHelp = element("p", "mu-muted");
    sleepHelp.dataset.mxI18n = "svpWbDefaultTimerHelp";
    view.push(sleepHelp, toggleList([["sleepEndOfVideo", "svpWbWaitForEnd"]], "wellbeing"));
    // Reminders
    view.push(heading("svpWbReminders"));
    view.push(dropdown("svpBreakReminders", "wellbeing.breakReminder", intervalOptions(), setting("wellbeing.breakReminder"), value => update("wellbeing.breakReminder", Number(value))));
    view.push(toggleList([["bedtime", "svpWbBedtime"]], "wellbeing"));
    if (setting("wellbeing.bedtime")) {
      const times = element("div", "svp-settings-times");
      times.append(timeField("svpWbFrom", "wellbeing.bedtimeStart"), timeField("svpWbUntil", "wellbeing.bedtimeEnd"));
      view.push(times);
    }
    view.push(...quietHoursControls(true));
    // Reduce stimulation
    view.push(heading("svpWbCalm"));
    view.push(toggleList([["grayscale", "svpWbGrayscale"], ["reduceStimulation", "svpWbReduceStimulation"]], "wellbeing"));
    return view;
  }

  function openDownloadSettings() {
    if (window.SVPDownloadSettings?.open) window.SVPDownloadSettings.open();
    else ui.toast(ui.t("svpSetDownloadsUnavailable"), { type: "error" });
  }

  function render() {
    const focus = document.activeElement.closest("[data-setting]")?.dataset.setting;
    title.dataset.mxI18n = sections[section][0];
    for (const button of nav.children) {
      if (button.dataset.section === section) button.setAttribute("aria-current", "page");
      else button.removeAttribute("aria-current");
    }
    const view = [];
    if (switches[section]) view.push(toggleList(switches[section], section === "general" ? "" : section));
    if (section === "privacy") {
      const links = element("div", "svp-settings-links");
      for (const [key, icon, href] of [["svpPolicyPrivacy", "shield-check", window.SVPSafety.policies.privacy], ["svpPolicyTerms", "file-text", window.SVPSafety.policies.terms], ["svpPolicyContact", "mail", window.SVPSafety.policies.contact]]) {
        const link = element("a", "mx-btn");
        link.href = href; link.target = "_blank"; link.rel = "noopener noreferrer";
        link.append(ui.icon(icon), label(key));
        links.append(link);
      }
      view.push(heading("svpPolicyTitle"), links);
      if (state.getAccountId()) view.push(action("svpDeleteAccount", "trash-2", () => window.SVPSafety.openDelete(), "mu-btn mu-btn-danger"));
    }
    if (section === "general") {
      view.unshift(dropdown("language", "language", ui.locales.map(code => [code, ui.localeName(code)]), ui.locale, window.SVPEntry.setLanguage));
    } else if (section === "appearance") {
      view.push(dropdown("svpSettingsTheme", "theme", [
        ["system", ui.t("system")], ["custom", ui.t("svpSettingsCustom")], ["dark", ui.t("dark")], ["light", ui.t("light")],
      ]));
      if (state.get().theme === "custom") {
        const colors = element("div", "svp-settings-custom");
        colors.append(colorPicker("svpBackgroundColor", "appearance.background"), colorPicker("svpTextColor", "appearance.textColor"));
        view.push(colors);
      }
      view.push(dropdown("svpSidebarPosition", "appearance.sidebarPosition", [
        ["start", ui.t("svpSidebarStart")], ["end", ui.t("svpSidebarEnd")],
      ]));
      view.push(toggleList([["reduceTransparency", "svpReduceTransparency"], ["reduceMotion", "svpReduceMotion"]], "appearance"));
      view.push(action("svpCustomizeSidebar", "panel-left", openSidebarEditor));
    } else if (section === "channels") {
      const create = action("svpCreateChannel", "user-round-plus", openCreateChannel, "mx-btn mx-btn-filled");
      create.setAttribute("aria-haspopup", "dialog");
      view.push(create);
      if (channelState === "failed") view.push(...channelError());
      if (channelState === "ready" && channels.length) view.push(channelsList());
      if (channelState === "ready" && !channels.length) view.push(label("svpNoChannels"));
    } else if (section === "safety") {
      view.push(...safetyControls(), action("svpBlockManage", "user-x", () => window.SVPSafety.openBlocked()));
    } else if (section === "recommendations") {
      view.push(...recommendationControls());
    } else if (section === "captions") {
      view.push(toggleList([["alwaysCaptions", "svpAlwaysCaptions"]], ""));
      view.push(action("playerCaptionStyle", "type", () => window.SVPCaptionStyle ? window.SVPCaptionStyle.open() : loadCaptionStyle(), "mx-btn mx-btn-filled"));
      view.push(action("captionReset", "rotate-ccw", () => save({ captions: { ...schema.fields.captions } })));
    } else if (section === "wellbeing") {
      view.push(...wellbeingControls());
    } else if (section === "notifications") {
      view.push(...quietHoursControls(true));
    } else if (section === "downloads") {
      const help = element("p", "mu-muted");
      help.dataset.mxI18n = "svpSetDownloadsHelp";
      view.push(help, action("svpSetDownloadSettings", "settings-2", openDownloadSettings, "mx-btn mx-btn-filled"));
      const link = element("a", "mx-btn");
      link.href = "/supervidplayer/downloads";
      link.append(ui.icon("download"), label("svpSetOpenDownloads"));
      view.push(link);
    } else if (section === "advanced") {
      const remove = action("svpDeleteChannel", "trash-2", openDelete, "mu-btn mu-btn-danger");
      remove.disabled = !activeChannel();
      view.push(remove);
      if (channelState === "failed") view.push(...channelError());
      view.push(...micSoundControls());
    }
    if (state.isSyncUnavailable()) {
      const notice = element("p", "mu-muted");
      notice.dataset.svpSettingsSyncStatus = "";
      notice.setAttribute("role", "status");
      notice.append(label("svpSettingsLocalOnly"));
      view.unshift(notice, action("retry", "refresh-cw", () => { void state.retrySync(); }));
    }
    content.replaceChildren(...view);
    ui.enhance(page);
    ui.translate(page);
    content.querySelectorAll("select.mu-select").forEach(controls.enhanceSelect);
    if (focus) {
      const row = [...content.querySelectorAll("[data-setting]")].find(node => node.dataset.setting === focus);
      (row?.matches("button") ? row : row?.querySelector("button, input"))?.focus({ preventScroll: true });
    }
  }

  // Safe Comments: the preference you choose is kept separately from what's enforced. SafeVideo Strict
  // (or a managed account) turns it on and locks it; leaving Strict brings your own choice back.
  let safety = null, safetyState = "idle", feedback = null, feedbackState = "idle";
  async function loadSafety() {
    if (!state.getAccountId()) { safety = { safeVideo: state.get().safeVideo, safeComments: guestSafeComments() }; safetyState = "ready"; render(); return; }
    safetyState = "pending"; render();
    try { safety = await window.SVPApi.request("settingsLoad", "/account/safety", { signal: lifecycle.signal }); safetyState = "ready"; }
    catch { safetyState = "failed"; }
    if (!lifecycle.signal.aborted) render();
  }
  function guestSafeComments() {
    const preference = window.SVPStorage.local.getItem("svp-guest-safe-comments") === "1";
    const strict = state.get().safeVideo === "strict";
    const managed = window.SVPWebFilter?.get().forceSafeComments === true;
    return { preference, effective: preference || strict || managed, locked: strict || managed, reasons: strict ? ["safevideo_strict"] : managed ? ["managed_account"] : [] };
  }
  function safetyControls() {
    if (safetyState === "idle") { safetyState = "queued"; queueMicrotask(loadSafety); return [label("loading")]; }
    if (safetyState === "pending" || safetyState === "queued") return [label("loading")];
    if (safetyState === "failed") { const message = element("p"); message.dataset.mxI18n = "errSettingsLoad"; return [message, action("retry", "refresh-cw", loadSafety)]; }
    const view = [];
    view.push(dropdown("svpSafeVideo", "safeVideo", [["off", ui.t("svpSafeOff")], ["moderate", ui.t("svpSafeModerate")], ["strict", ui.t("svpSafeStrict")]], safety.safeVideo, async value => {
      const levels = ["off", "moderate", "strict"];
      if (levels.indexOf(value) < levels.indexOf(window.SVPWebFilter?.get().forceSafeVideo || "off")) { render(); return; }
      const previous = safety.safeVideo;
      try {
        if (state.getAccountId()) safety = await window.SVPApi.request("safeVideo", "/account/safety", { method: "PATCH", body: { safeVideo: value } });
        await state.save({ safeVideo: value }).catch(() => {});
        if (!state.getAccountId()) safety = { safeVideo: value, safeComments: guestSafeComments() };
        document.dispatchEvent(new Event("svp-preferences-change"));
        window.SVPComments?.reload?.();
      } catch (error) { safety.safeVideo = previous; ui.toast(window.SVPErrors.text(error), { type: "error" }); }
      render();
    }));
    const help = element("p", "mu-muted");
    help.dataset.mxI18n = "safeVideoHelp_" + safety.safeVideo;
    view.push(help);
    const row = element("label", "mx-list-item");
    row.dataset.setting = "safeComments";
    const slider = element("span", "mx-switch");
    const check = element("input");
    check.type = "checkbox"; check.role = "switch";
    check.checked = safety.safeComments.effective;
    check.disabled = safety.safeComments.locked;
    check.addEventListener("change", async () => {
      try {
        if (state.getAccountId()) safety = await window.SVPApi.request("safeComments", "/account/safety", { method: "PATCH", body: { safeComments: check.checked } });
        else { window.SVPStorage.local.setItem("svp-guest-safe-comments", check.checked ? "1" : "0"); safety.safeComments = guestSafeComments(); }
        window.SVPComments?.reload?.();
      } catch (error) { check.checked = !check.checked; ui.toast(window.SVPErrors.text(error, "safeComments"), { type: "error" }); }
      render();
    });
    const track = element("span", "mx-switch-track"), thumb = element("span", "mx-switch-thumb");
    thumb.append(ui.icon(safety.safeComments.locked ? "lock" : "check"));
    track.append(thumb); slider.append(check, track);
    const text = element("span", "mx-list-text");
    const title = label("safeComments", "mx-list-title");
    text.append(title);
    if (safety.safeComments.locked) {
      const lock = element("span", "mx-list-sub");
      lock.append(ui.icon("lock"), label(safety.safeComments.reasons.includes("safevideo_strict") ? "safeCommentsRequired" : "safeCommentsManaged"));
      text.append(lock);
    } else text.append(label("safeCommentsHelp", "mx-list-sub"));
    row.append(text, slider);
    const list = element("ul", "mx-list mx-list-plain");
    const item = element("li");
    item.append(row); list.append(item);
    view.push(list);
    return view;
  }
  async function loadFeedback() {
    feedbackState = "pending"; render();
    try {
      if (state.getAccountId()) feedback = await window.SVPApi.request("settingsLoad", "/recommendations/feedback", { signal: lifecycle.signal });
      else { const local = window.SVPVideos.localFeedback.read(); feedback = { videos: local.videos.map(id => ({ id, title: null })), channels: local.channels.map(id => ({ id, name: null })) }; }
      feedbackState = "ready";
    } catch { feedbackState = "failed"; }
    if (!lifecycle.signal.aborted) render();
  }
  function recommendationControls() {
    if (feedbackState === "idle") { feedbackState = "queued"; queueMicrotask(loadFeedback); return [label("loading")]; }
    if (feedbackState === "pending" || feedbackState === "queued") return [label("loading")];
    if (feedbackState === "failed") { const message = element("p"); message.dataset.mxI18n = "errSettingsLoad"; return [message, action("retry", "refresh-cw", loadFeedback)]; }
    const view = [];
    const intro = element("p", "mu-muted");
    intro.dataset.mxI18n = "recommendationsHelp";
    view.push(intro);
    const group = (titleKey, entries, kind) => {
      const heading = element("h3");
      heading.dataset.mxI18n = titleKey;
      const list = element("ul", "mx-list");
      if (!entries.length) { const empty = element("li", "mu-muted"); empty.dataset.mxI18n = kind === "video" ? "recommendationsNoVideos" : "recommendationsNoChannels"; list.append(empty); }
      for (const entry of entries) {
        const item = element("li", "mx-list-item");
        const name = element("span", "mx-list-text");
        const title = element("bdi", "mx-list-title");
        title.textContent = (kind === "video" ? entry.title : entry.name) || ui.t(kind === "video" ? "recommendationsUnknownVideo" : "recommendationsUnknownChannel");
        name.append(title);
        if (kind === "video" && entry.channelName) { const sub = element("bdi", "mx-list-sub"); sub.textContent = entry.channelName; name.append(sub); }
        const restore = action("recommendationsRestore", "undo-2", async () => {
          try { await window.SVPVideos.feedback(kind === "video" ? "restore-video" : "restore-channel", entry.id); feedback[kind === "video" ? "videos" : "channels"] = feedback[kind === "video" ? "videos" : "channels"].filter(item => item.id !== entry.id); render(); document.dispatchEvent(new Event("svp-preferences-change")); }
          catch (error) { ui.toast(window.SVPErrors.text(error, kind === "video" ? "restoreVideos" : "restoreChannels"), { type: "error" }); }
        });
        item.append(name, restore);
        list.append(item);
      }
      return [heading, list];
    };
    view.push(...group("recommendationsVideos", feedback.videos, "video"), ...group("recommendationsChannels", feedback.channels, "channel"));
    if (feedback.videos.length || feedback.channels.length) view.push(action("recommendationsClear", "trash-2", async () => {
      if (!await window.SVPVideos.confirm({ title: "recommendationsClearTitle", body: "recommendationsClearBody", action: "recommendationsClear", icon: "trash-2" })) return;
      try {
        if (state.getAccountId()) await window.SVPApi.request("changes", "/recommendations/feedback", { method: "POST", body: { action: "clear" } });
        else window.SVPVideos.localFeedback.write({ videos: [], channels: [] });
        feedback = { videos: [], channels: [] }; render(); document.dispatchEvent(new Event("svp-preferences-change"));
      } catch (error) { ui.toast(window.SVPErrors.text(error, "changes"), { type: "error" }); }
    }, "mu-btn mu-btn-danger"));
    return view;
  }
  function loadCaptionStyle() {
    const script = document.createElement("script");
    script.src = "/supervidplayer/svp-caption-style.js";
    script.onload = () => window.SVPCaptionStyle?.open();
    document.head.append(script);
  }

  function showSection(name) {
    if (!Object.hasOwn(sections, name)) return;
    section = name;
    if (location.pathname.startsWith("/supervidplayer/settings") && fromHash() !== name && (location.hash || name !== "general")) history.replaceState(history.state, "", location.pathname + location.search + "#" + name);
    if (name === "safety") safetyState = "idle";
    if (name === "recommendations") feedbackState = "idle";
    render();
    if (["channels", "advanced"].includes(name) && channelState === "idle") loadChannels();
  }

  const sidebarKeys = {
    home: "home", shorts: "shorts", trending: "trending", followers: "followers", channel: "yourChannel", history: "history",
    playlists: "playlists", clips: "clips", downloads: "downloads", "watch-later": "watchLater", liked: "likedDisliked",
    music: "music", gaming: "gaming", live: "live", podcasts: "podcasts", learning: "learning", news: "news", "report-history": "reportHistory",
  };

  function renderEditor(focusId, focusAction) {
    const list = customModal.querySelector("[data-svp-sidebar-editor]");
    const rows = [];
    draft.order.forEach((id, index) => {
      const item = element("li");
      const row = element("div", "mx-list-item");
      row.dataset.id = id;
      const widget = element("label", "mx-check");
      const check = element("input");
      check.type = "checkbox";
      check.checked = !draft.hidden.has(id);
      check.dataset.mxI18nLabel = "svpShowSidebarItem";
      check.dataset.mxI18nName = ui.t(sidebarKeys[id]);
      check.addEventListener("change", () => {
        if (check.checked) draft.hidden.delete(id);
        else draft.hidden.add(id);
      });
      widget.append(check, label(sidebarKeys[id]));
      row.append(widget);
      for (const [offset, name, icon] of [[-1, "svpMoveUp", "arrow-up"], [1, "svpMoveDown", "arrow-down"]]) {
        const button = element("button", "mx-icon-btn mx-icon-btn-sm");
        button.type = "button";
        button.dataset.mxI18nLabel = name;
        button.dataset.mxI18nName = ui.t(sidebarKeys[id]);
        button.append(ui.icon(icon));
        const adjacent = draft.order[index + offset];
        button.disabled = !adjacent || sidebarGroup(id) !== sidebarGroup(adjacent);
        button.addEventListener("click", () => {
          [draft.order[index], draft.order[index + offset]] = [draft.order[index + offset], id];
          renderEditor(id, name);
        });
        row.append(button);
      }
      item.append(row);
      rows.push(item);
    });
    list.replaceChildren(...rows);
    ui.translate(list);
    if (focusId) {
      const row = list.querySelector(`[data-id="${focusId}"]`);
      const button = row.querySelector(`[data-mx-i18n-label="${focusAction}"]`);
      (button.disabled ? row.querySelector("button:not(:disabled)") : button)?.focus();
    }
  }

  function openSidebarEditor() {
    const { sidebarOrder, hiddenSidebar } = state.get().appearance;
    const groups = [
      ["home", "shorts", "trending", "followers"],
      ["history", "watch-later", "playlists", "clips", "downloads", "liked", "channel"],
      ["music", "gaming", "live", "podcasts", "learning", "news"],
      ["report-history"],
    ];
    draft = { order: groups.flatMap(group => [...new Set([...sidebarOrder, ...group])].filter(id => group.includes(id))), hidden: new Set(hiddenSidebar) };
    renderEditor();
    controls.openModal(customModal);
  }

  function sidebarGroup(id) {
    if (["home", "shorts", "trending", "followers"].includes(id)) return "main";
    if (["history", "watch-later", "playlists", "clips", "downloads", "liked", "channel"].includes(id)) return "library";
    if (["music", "gaming", "live", "podcasts", "learning", "news"].includes(id)) return "explore";
    return "settings";
  }

  function openCreateChannel() {
    void window.SVPChannelEditor.openCreate({
      onSaved: () => { if (!lifecycle.signal.aborted) void loadChannels(); },
    });
  }

  function openDelete() {
    deleting = activeChannel();
    if (!deleting) return;
    deleteForm.reset();
    deleteSubmit.disabled = true;
    deleteModal.querySelector("[data-svp-delete-name]").textContent = deleting.name;
    controls.openModal(deleteModal);
  }

  for (const [name, [key, icon]] of Object.entries(sections)) {
    const button = action(key, icon, () => showSection(name), "mx-sidebar-item");
    button.dataset.section = name;
    nav.append(button);
  }
  customModal.querySelector("[data-svp-sidebar-save]").addEventListener("click", async () => {
    const saved = await save({ appearance: { sidebarOrder: draft.order, hiddenSidebar: [...draft.hidden] } });
    if (saved && !customModal.hidden) controls.closeModal(customModal);
  });
  confirmation.addEventListener("input", () => { deleteSubmit.disabled = confirmation.value !== deleting?.name; });
  deleteForm.addEventListener("submit", async event => {
    event.preventDefault();
    if (deleteSubmit.disabled || confirmation.value !== deleting?.name) return;
    const channel = deleting;
    deleteSubmit.disabled = true;
    confirmation.disabled = true;
    try {
      await state.track(async () => {
        const response = await fetch("/api/supervidplayer/channel?" + new URLSearchParams({ id: channel.id }), {
          method: "DELETE",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ confirmation: confirmation.value, password: deleteForm.elements.password.value }),
          signal: lifecycle.signal,
        });
        if (!response.ok || !(await response.json()).deleted) throw new Error("Delete request failed");
      });
      channels = channels.filter(item => item.id !== channel.id);
      deleteForm.elements.password.value = "";
      document.dispatchEvent(new CustomEvent("svp-channels-change", { detail: { removedId: channel.id } }));
      if (!deleteModal.hidden) controls.closeModal(deleteModal);
      ui.toast(ui.t("svpDeleteChannelSuccess"), { type: "success" });
      render();
    } catch {
      ui.toast(ui.t("svpDeleteChannelFailed"), { type: "error" });
    } finally {
      confirmation.disabled = false;
      deleteSubmit.disabled = confirmation.value !== deleting?.name;
    }
  });

  const modals = [customModal, deleteModal];
  function closeModals() {
    for (const modal of modals) if (!modal.hidden) controls.closeModal(modal);
  }
  page.addEventListener("svp-settings-hidden", () => {
    closeModals();
    window.SVPChannelEditor.close();
  });
  page.addEventListener("component-loading", () => {
    lifecycle.abort();
    closeModals();
    modals.forEach(modal => modal.remove());
  }, { signal: lifecycle.signal });
  document.addEventListener("svp-settings-change", render, { signal: lifecycle.signal });
  document.addEventListener("svp-webfilter-change", () => { safetyState = "idle"; render(); }, { signal: lifecycle.signal });
  document.addEventListener("svp-settings-section", event => showSection(event.detail), { signal: lifecycle.signal });
  addEventListener("popstate", () => { const name = fromHash(); if (name && name !== section) showSection(name); }, { signal: lifecycle.signal });
  addEventListener("svp-wellbeing-change", refreshWellbeing, { signal: lifecycle.signal });
  const statusTimer = setInterval(() => {
    const node = content.querySelector("[data-svp-sleep-status]");
    if (node) node.textContent = sleepStatusText();
  }, 1000);
  lifecycle.signal.addEventListener("abort", () => clearInterval(statusTimer));
  document.addEventListener("mx-locale", render, { signal: lifecycle.signal });
  showSection(section);
  page.setAttribute("data-svp-settings-ready", "");
})();
