/*!
 * New SuperVidPlayer Studio insights (insights.js): what stands out in the figures that are already on screen, from
 * impressions to comments as one path, click rate against how much is watched, goals with an estimate of when they're
 * reached, and any number of videos compared by days since they were published.
 * It's all worked out in this browser from Studio's own analytics. Goals are kept in this browser, for each channel.
 */
(() => {
  "use strict";
  const S = window.Studio;
  const { h, icon, t, fmt, api, errorText } = S;
  const DAY = 864e5;
  const ratio = (a, b) => (b ? a / b : 0);
  const muted = (key) => h("p", { class: "st-muted", style: "margin:0", i18n: key });
  const M = () => S.analytics.METRICS;

  // ------------------------------------------------------------------ what stands out
  function found(data, { card, videoId }) {
    const { total, previous } = data, list = [];
    const add = (name, words, tone = "") => list.push(h("li", { class: "st-list-item" }, [h("span", { class: "mx-avatar mx-avatar-sm" + (tone ? " is-" + tone : ""), "aria-hidden": "true" }, [icon(name)]), h("span", { class: "st-list-text", text: words })]));
    // The figure that changed the most since the period before
    const changes = ["views", "watch", "likes", "comments", "clickRate"].map((name) => { const now = Number(M()[name].get(total)) || 0, before = Number(M()[name].get(previous)) || 0; return { name, change: before ? (now - before) / before : 0 }; }).sort((a, b) => Math.abs(b.change) - Math.abs(a.change));
    const most = changes[0];
    if (Math.abs(most.change) >= 0.1) add(most.change > 0 ? "trending-up" : "trending-down", t(most.change > 0 ? "svpAnFoundUp" : "svpAnFoundDown", { metric: t(M()[most.name].key), change: fmt.percent(Math.abs(most.change)) }));
    const best = [...(data.daily || [])].sort((a, b) => (b.views || 0) - (a.views || 0))[0];
    if (best?.views) add("calendar-days", t("svpAnFoundDay", { date: fmt.date(best.day + "T00:00"), views: t("stViewsN", { n: fmt.number(best.views) }) }));
    const source = [...(data.traffic || [])].sort((a, b) => b.clicks - a.clicks)[0], clicks = (data.traffic || []).reduce((sum, row) => sum + Number(row.clicks || 0), 0);
    if (source?.clicks) add("route", t("svpAnFoundSource", { source: t("stSource_" + (["home", "search", "channel", "followers", "watch"].includes(source.source) ? source.source : "other")), share: fmt.percent(source.clicks / clicks) }));
    if (!videoId) {
      const shown = (data.top || []).filter((row) => row.impressions >= 20).sort((a, b) => ratio(b.clicks, b.impressions) - ratio(a.clicks, a.impressions));
      if (shown.length > 1) {
        add("mouse-pointer-click", t("svpAnFoundClicks", { title: shown[0].title || t("stUntitled"), rate: fmt.percent(ratio(shown[0].clicks, shown[0].impressions)) }));
        const last = shown.at(-1);
        if (ratio(last.clicks, last.impressions) < ratio(total.clicks, total.impressions) / 2) add("image-up", t("svpAnFoundThumb", { title: last.title || t("stUntitled"), rate: fmt.percent(ratio(last.clicks, last.impressions)) }));
      }
      const kept = (data.top || []).filter((row) => row.views >= 5 && row.averagePercentage != null).sort((a, b) => b.averagePercentage - a.averagePercentage);
      if (kept.length > 1) add("clock", t("svpAnFoundKept", { title: kept[0].title || t("stUntitled"), share: fmt.percent(kept[0].averagePercentage / 100) }));
    }
    const time = bestTime(data.audience?.hours);
    if (time) add("calendar-clock", t("svpAnFoundTime", { time }));
    return card("svpAnInsights", list.length ? h("ul", { class: "st-list" }, list) : muted("svpAnNothingYet"), { help: "svpAnInsightsHelp" });
  }
  // An hour before the busiest one, in the creator's own time zone
  function bestTime(hours = []) {
    const top = [...(hours || [])].sort((a, b) => b.views - a.views)[0];
    if (!top?.views) return "";
    const shift = -Math.round(new Date().getTimezoneOffset() / 60), at = (((top.weekday * 24 + top.hour + shift - 1) % 168) + 168) % 168;
    return S.meridiem(new Intl.DateTimeFormat(window.MunetiosExpressive.locale, { weekday: "long", hour: "numeric", hour12: true, timeZone: "UTC" }).format(new Date(Date.UTC(2026, 1, 1 + Math.floor(at / 24), at % 24))));
  }

  // ------------------------------------------------------------------ from being shown to taking part
  function funnel(total, { card }) {
    const steps = [["stImpressions", total.impressions], ["svpAnClicks", total.clicks], ["stViews", total.views], ["svpAnTookPart", (total.likes || 0) + (total.dislikes || 0) + (total.comments || 0)]].map(([key, value]) => ({ key, value: Number(value) || 0 }));
    const top = Math.max(1, ...steps.map((step) => step.value));
    return card("svpAnPath", h("ol", { class: "st-funnel" }, steps.map((step, index) => h("li", { class: "st-bar" }, [
      h("span", { i18n: step.key }), h("span", { class: "st-muted", text: fmt.number(step.value) + (index && steps[index - 1].value ? " · " + t("svpAnOfStep", { share: fmt.percent(step.value / steps[index - 1].value) }) : "") }),
      h("span", { class: "st-bar-track", "aria-hidden": "true" }, [h("span", { style: "inline-size:" + (step.value ? Math.max(1, (step.value / top) * 100) : 0) + "%" })]),
    ]))), { help: "svpAnPathHelp" });
  }
  // Which videos get clicked, and which get watched
  function map(rows, { card }) {
    const items = rows.filter((row) => row.impressions && row.averagePercentage != null).map((row) => ({ label: row.title || t("stUntitled"), x: ratio(row.clicks, row.impressions), y: row.averagePercentage / 100 }));
    return card("svpAnMap", items.length > 1 ? S.charts.dots({ items, label: t("svpAnMap"), xName: t("stClickRate"), yName: t("stAveragePercent"), xFormat: fmt.percent, yFormat: fmt.percent }) : muted("svpAnMapNeeds"), { help: "svpAnMapHelp" });
  }

  // ------------------------------------------------------------------ goals
  const GOALS = { followers: ["stCurrentFollowers", "users"], views: ["stAllTimeViews", "eye"], likes: ["stAllTimeLikes", "thumbs-up"], comments: ["stAllTimeComments", "message-square"] };
  function goals({ channelId, videoId, card, now }) {
    const key = "svp-studio-goals:" + channelId + (videoId ? ":" + videoId : "");
    const read = () => { try { const list = JSON.parse(localStorage.getItem(key)); return Array.isArray(list) ? list.filter((item) => GOALS[item.metric] && item.target > 0) : []; } catch { return []; } };
    const write = (list) => { try { localStorage.setItem(key, JSON.stringify(list)); return true; } catch (error) { S.toast(errorText(error, "svpErrAnGoal"), "error"); return false; } };
    const holder = h("div", { class: "st-stack" });
    const add = S.actionButton("svpAnAddGoal", "target", () => ask(), false);
    const node = card("svpAnGoals", holder, { help: "svpAnGoalsHelp", action: add });
    function ask() {
      let metric = videoId ? "views" : "followers";
      const kind = S.select("svpAnGoalFor", { value: metric, items: Object.entries(GOALS).filter(([name]) => !videoId || name !== "followers").map(([value, [name]]) => ({ value, key: name })), onChange: (value) => { metric = value; } });
      const target = S.textInput("svpAnGoalTarget", { required: true });
      target.input.inputMode = "numeric";
      const save = h("button", { type: "button", class: "mx-btn mx-btn-filled" }, [icon("check"), h("span", { i18n: "stSave" })]);
      const dialog = S.dialog({ title: "svpAnAddGoal", icon: "target", body: [kind, target], foot: [save], onClose: () => add.focus() });
      save.addEventListener("click", () => {
        const number = Number(target.input.value.replace(/[^\d]/g, ""));
        if (!number) return void target.setError(t("svpAnGoalNeeds"));
        if (write([...read(), { id: crypto.randomUUID(), metric, target: number }])) { dialog.close(); node.update(); }
      });
      dialog.open();
    }
    // At the speed of the dates that are shown
    function estimate(goal, value) {
      const { data } = now(), days = data ? Math.max(1, Math.round((Date.parse(data.end) - Date.parse(data.start)) / DAY) + 1) : 0;
      if (!days) return "";
      const gained = goal.metric === "followers" ? (data.total.gained || 0) - (data.total.lost || 0) : Number(data.total[goal.metric]) || 0;
      if (gained <= 0) return t("svpAnGoalNoPace");
      const when = new Date(Date.now() + ((goal.target - value) / (gained / days)) * DAY);
      return Number.isFinite(when.getTime()) && when.getFullYear() < 2200 ? t("svpAnGoalWhen", { date: fmt.date(when) }) : t("svpAnGoalNoPace");
    }
    node.update = () => {
      const { live } = now(), list = read();
      holder.replaceChildren(list.length ? h("ul", { class: "st-list" }, list.map((goal) => {
        const [name, mark] = GOALS[goal.metric], value = live ? Number(live[goal.metric]) || 0 : null, share = value === null ? 0 : Math.min(1, value / goal.target);
        const words = t("svpAnGoalOf", { n: value === null ? "—" : fmt.number(value), target: fmt.number(goal.target) });
        return h("li", { class: "st-goal" }, [
          h("span", { class: "mx-avatar mx-avatar-sm", "aria-hidden": "true" }, [icon(share >= 1 ? "trophy" : mark)]),
          h("div", { class: "st-stack", style: "gap:8px" }, [
            h("div", { class: "st-row-between" }, [h("span", { i18n: name }), h("span", { class: "st-muted", text: words })]),
            h("div", { class: "st-progressbar", role: "progressbar", "aria-valuemin": "0", "aria-valuemax": "100", "aria-valuenow": String(Math.round(share * 100)), "aria-label": t(name) + ": " + words, style: "--value:" + share * 100 + "%" }),
            h("span", { class: "st-muted", text: share >= 1 ? t("svpAnGoalReached") : value === null ? "" : estimate(goal, value) }),
          ]),
          h("button", { type: "button", class: "mx-icon-btn", "aria-label": t("svpAnGoalRemove", { name: t(name) }), onClick: () => { if (write(read().filter(({ id }) => id !== goal.id))) { node.update(); add.focus(); } } }, [icon("trash-2")]),
        ]);
      })) : muted("svpAnNoGoals"));
    };
    node.update();
    return node;
  }

  // ------------------------------------------------------------------ videos next to each other
  const COMPARED = ["views", "watch", "likes", "comments", "impressions", "clickRate"];
  function compare(ctx, { card, videos }) {
    const chosen = new Map(); // id -> its days since it was published
    let metric = "views", front = "", ticket = 0;
    const picks = h("div", { class: "st-compare-picks", role: "group", "aria-label": t("svpAnCompareChoose") });
    const search = S.textInput("stSearchContent", { type: "search", onInput: () => paintPicks() });
    search.classList.add("is-search");
    const kind = S.select("svpAnGoalFor", { value: metric, items: COMPARED.map((value) => ({ value, key: M()[value].key })), onChange: (value) => { metric = value; draw(); } });
    const result = h("div", { class: "st-stack" });
    const rowOf = (id) => videos().find((row) => row.id === id) || chosen.get(id)?.row;
    function paintPicks() {
      const needle = search.input.value.trim().toLocaleLowerCase(), focused = picks.contains(document.activeElement) && document.activeElement.value;
      const list = videos().filter((row) => row.publishedAt && (!needle || String(row.title).toLocaleLowerCase().includes(needle)));
      picks.replaceChildren(...(list.length ? list.map((row) => h("button", { type: "button", class: "st-compare-pick", value: row.id, "aria-pressed": String(chosen.has(row.id)), onClick: () => void toggle(row) }, [S.analytics.thumb(row), h("bdi", { class: "st-list-title", dir: "auto", text: row.title || t("stUntitled") }), icon(chosen.has(row.id) ? "check" : "plus")])) : [muted(needle ? "stNoMatches" : "stNoTopContent")]));
      if (focused) [...picks.children].find((button) => button.value === focused)?.focus();
    }
    async function toggle(row) {
      if (chosen.has(row.id)) { chosen.delete(row.id); if (front === row.id) front = [...chosen.keys()][0] || ""; paintPicks(); draw(); return; }
      const mine = ++ticket, entry = { row, days: null };
      chosen.set(row.id, entry);
      front ||= row.id;
      paintPicks(); draw();
      try {
        const start = String(row.publishedAt).slice(0, 10), today = S.isoDay(new Date()), end = start > today ? start : today;
        const data = await api("studio/analytics", { query: { channelId: ctx.channelId, videoId: row.id, start, end }, signal: ctx.signal });
        entry.days = S.analytics.runningTotals(S.analytics.everyDay(data.daily || [], start, end));
      } catch (error) {
        if (S.aborted(error)) return;
        chosen.delete(row.id);
        if (front === row.id) front = [...chosen.keys()][0] || "";
        S.toast(errorText(error, "stErrLoadAnalytics"), "error");
        paintPicks();
      }
      if (ctx.alive() && (mine === ticket || chosen.size)) draw();
    }
    function draw() {
      const list = [...chosen.values()];
      if (!list.length) return void result.replaceChildren(S.stateView({ icon: "git-compare", title: "svpAnCompareEmpty", body: "svpAnCompareEmptyBody", headingLevel: "h3" }));
      if (list.some((entry) => !entry.days)) return void result.replaceChildren(S.skeleton(5));
      const M1 = M()[metric], read = (row) => M1.get(row) ?? null;
      const lead = chosen.get(front) || list[0], rest = list.filter((entry) => entry !== lead);
      const longest = Math.max(...list.map((entry) => entry.days.length));
      const title = (entry) => entry.row.title || t("stUntitled");
      const items = Array.from({ length: longest }, (_, index) => ({ tick: t("stDayN", { n: fmt.number(index + 1) }), label: t("stDayN", { n: fmt.number(index + 1) }), value: lead.days[index] ? read(lead.days[index]) : null }));
      // The one that's chosen stands out from the others, so any number of them can be told apart
      const shortest = Math.min(...list.map((entry) => entry.days.length));
      const ranked = [...list].sort((a, b) => (read(b.days[shortest - 1]) ?? 0) - (read(a.days[shortest - 1]) ?? 0)), top = Math.max(1e-9, ...ranked.map((entry) => read(entry.days[shortest - 1]) ?? 0));
      result.replaceChildren(
        h("h3", { class: "st-an-sub", text: t("stMetricSincePublished", { metric: t(M1.key) }) }),
        h("div", { class: "st-row", role: "group", "aria-label": t("svpAnFront") }, list.map((entry) => h("button", { type: "button", class: "mx-chip", value: entry.row.id, "aria-pressed": String(entry === lead), onClick: () => { front = entry.row.id; draw(); [...result.querySelectorAll(".mx-chip")].find((chip) => chip.value === front)?.focus(); } }, [h("bdi", { text: title(entry) })]))),
        S.charts.plot({ items, name: title(lead), label: t("stMetricSincePublished", { metric: t(M1.key) }), others: rest.map((entry) => ({ name: title(entry), values: entry.days.map(read) })), itemName: t("stDate"), format: M1.format, whole: M1.whole !== false, axisFormat: M1.axisFormat || (metric === "watch" ? (value) => fmt.hours(value * 3600) : metric === "clickRate" ? fmt.percent : fmt.compact) }),
        h("h3", { class: "st-an-sub", text: t("svpAnAfterDays", { n: fmt.number(shortest) }) }),
        h("ol", { class: "st-funnel" }, ranked.map((entry) => { const value = read(entry.days[shortest - 1]) ?? 0; return h("li", { class: "st-bar" }, [h("bdi", { text: title(entry) }), h("span", { class: "st-muted", text: M1.format(value) }), h("span", { class: "st-bar-track", "aria-hidden": "true" }, [h("span", { style: "inline-size:" + (value ? Math.max(1, (value / top) * 100) : 0) + "%" })])]); })),
      );
    }
    paintPicks(); draw();
    return card("svpAnCompareVideos", [h("div", { class: "st-field-row" }, [search, kind]), picks, result], { help: "svpAnCompareHelp" });
  }
  S.insights = { found, funnel, map, goals, compare };
})();
