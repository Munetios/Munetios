/*!
 * SuperVidPlayer Studio analytics (studio-analytics.js), from /api/supervidplayer/studio/analytics and /studio/realtime.
 * The same view serves the channel (Analytics) and one video (Analytics?video=ID): Overview, Reach, Engagement, Audience, and for a channel Content, a sortable table of every video.
 * Each figure is compared with the period before it, and picking a figure charts it by day. Ranges are presets or custom
 * dates from the shared calendar picker. A response for an older range or another channel is dropped. An empty period
 * and a failed request look different. A channel can also be narrowed to the videos published in a range of dates. Studio.analytics.mount(ctx, holder, { videoId }) draws it anywhere.
 */
(() => {
  "use strict";
  const S = window.Studio;
  const { h, icon, t, fmt, api, errorText } = S;
  const RANGES = ["7", "28", "90", "365", "custom"];
  const PUBLISHED = ["7", "28", "90", "365", "custom"];
  const REFRESH = 60000;
  const ratio = (a, b) => (b ? a / b : null);
  const percent = (value) => (value === null || value === undefined ? "—" : fmt.percent(value));
  const signed = (value) => (value > 0 ? "+" : "") + fmt.number(value);
  // Every figure: how to read it from a period or a day, how to write it, and whether more is better
  const METRICS = {
    views: { key: "stViews", get: (row) => row.views, format: fmt.number },
    viewers: { key: "stUniqueViewers", get: (row) => row.viewers, format: fmt.number },
    watch: { key: "stWatchHours", get: (row) => (row.watchSeconds || 0) / 3600, format: (value) => fmt.hours(value * 3600), whole: false },
    average: { key: "stAverageView", get: (row) => row.averageSeconds, format: fmt.duration, whole: false },
    percentage: { key: "stAveragePercent", get: (row) => (row.averagePercentage == null ? null : row.averagePercentage / 100), format: percent, whole: false },
    followers: { key: "stFollowerChange", get: (row) => (row.gained || 0) - (row.lost || 0), format: signed, note: (row) => t("stFollowedUnfollowed", { gained: fmt.number(row.gained), lost: fmt.number(row.lost) }) },
    likes: { key: "stLikes", get: (row) => row.likes, format: fmt.number },
    dislikes: { key: "stDislikes", get: (row) => row.dislikes, format: fmt.number, lowerIsBetter: true },
    likeRatio: { key: "stLikeRatio", get: (row) => ratio(row.likes || 0, (row.likes || 0) + (row.dislikes || 0)), format: fmt.ratio, whole: false, axisFormat: percent, gaps: true },
    comments: { key: "stComments", get: (row) => row.comments, format: fmt.number },
    impressions: { key: "stImpressions", get: (row) => row.impressions, format: fmt.number },
    clickRate: { key: "stClickRate", get: (row) => ratio(row.clicks || 0, row.impressions || 0), format: percent, whole: false },
  };
  const VIEWS = {
    overview: { key: "stOverview", icon: "layout-dashboard", metrics: ["views", "watch", "followers", "likes", "dislikes", "likeRatio", "comments"] },
    reach: { key: "stAnReach", icon: "mouse-pointer-click", metrics: ["impressions", "clickRate", "views", "viewers"] },
    engagement: { key: "stAnEngagement", icon: "clock", metrics: ["watch", "average", "percentage", "likes", "dislikes", "likeRatio", "comments"] },
    audience: { key: "stTabAudience", icon: "users", metrics: ["viewers", "followers"] },
    content: { key: "stContent", icon: "clapperboard", metrics: [] },
  };

  function trend(metric, total, previous) {
    const now = Number(metric.get(total)) || 0, before = Number(metric.get(previous)) || 0;
    if (!before || before < 0) return h("span", { class: "st-kpi-trend", text: now === before ? t("stTrendFlat") : before ? "" : t("stTrendNew") });
    const change = (now - before) / before;
    const direction = change > 0.005 ? 1 : change < -0.005 ? -1 : 0;
    const good = direction * (metric.lowerIsBetter ? -1 : 1);
    return h("span", { class: "st-kpi-trend" + (good > 0 ? " is-up" : good < 0 ? " is-down" : "") }, [icon(direction > 0 ? "trending-up" : direction < 0 ? "trending-down" : "minus"), " ", t("stTrendVsPrevious", { change: (change > 0 ? "+" : "") + fmt.percent(change) })]);
  }
  function kpi(name, total, previous) {
    const metric = METRICS[name], value = metric.get(total);
    return [h("span", { class: "st-kpi-label", i18n: metric.key }), h("span", { class: "st-kpi-value", text: value === null || value === undefined ? "—" : metric.format(value) }),
      metric.note ? h("span", { class: "st-kpi-trend", text: metric.note(total) }) : previous ? trend(metric, total, previous) : null];
  }
  // Every day in the range, empty when nothing was recorded
  function everyDay(daily, start, end) {
    const byDay = new Map(daily.map((row) => [row.day, row])), days = [];
    for (let d = new Date(start + "T00:00"); S.isoDay(d) <= end; d.setDate(d.getDate() + 1)) days.push(byDay.get(S.isoDay(d)) || { day: S.isoDay(d) });
    return days;
  }
  function dailyChart(name, data) {
    const metric = METRICS[name], title = t(metric.key);
    const items = everyDay(data.daily || [], data.start, data.end).map((row) => ({ tick: fmt.day(row.day), label: fmt.date(row.day + "T00:00"), value: metric.gaps && metric.get(row) === null ? null : Number(metric.get(row)) || 0 }));
    const signs = name === "followers";
    return S.charts.plot({ items, name: title, label: t("stMetricRange", { metric: title, start: fmt.date(data.start + "T00:00"), end: fmt.date(data.end + "T00:00") }), mode: signs ? "bars" : "line", format: metric.format, whole: metric.whole !== false, axisFormat: metric.axisFormat ? metric.axisFormat : name === "average" ? fmt.duration : metric.format === percent ? percent : name === "watch" ? (value) => fmt.hours(value * 3600) : fmt.compact });
  }
  const card = (titleKey, children, props = {}) => {
    const id = S.id("an");
    return h("section", { class: "st-card" + (props.class ? " " + props.class : ""), "aria-labelledby": id }, [h("div", { class: "st-card-head" }, [h("h2", { id, i18n: titleKey }), props.action || null]), props.help ? h("p", { class: "st-muted", style: "margin:0", i18n: props.help }) : null, ...[].concat(children)]);
  };
  const muted = (key) => h("p", { class: "st-muted", style: "margin:0", i18n: key });
  const thumb = (video) => h("span", { class: "st-thumb is-small" + (video.kind === "short" ? " is-short" : "") }, [video.thumbnail ? h("img", { src: video.thumbnail, alt: "", loading: "lazy" }) : icon(video.kind === "short" ? "zap" : "film")]);
  const videoHref = (id) => S.href(S.BASE + "/analytics", { video: id });
  const liveButton = (options) => h("button", { type: "button", class: "mx-btn mx-btn-glass", onClick: () => S.liveCount.open(options) }, [icon("radio"), h("span", { i18n: "stOpenLiveCount" })]);

  async function mount(ctx, holder, { videoId = "", actions = null, onVideo = null } = {}) {
    const params = new URLSearchParams(location.search);
    const names = Object.keys(VIEWS).filter((name) => name !== "content" || !videoId);
    let preset = "28";
    try { preset = (await S.settings())?.settings?.general?.analyticsRange || "28"; } catch { /* default stays */ }
    if (!ctx.alive()) return;
    let current = names.includes(params.get("view")) ? params.get("view") : "overview";
    const picked = {}; // the figure charted in each view
    const today = S.isoDay(new Date());
    const range = { preset: RANGES.includes(params.get("range")) ? params.get("range") : preset, start: params.get("start") || "", end: params.get("end") || "" };
    const presetDates = (days) => { const end = new Date(), start = new Date(); start.setDate(end.getDate() - Number(days) + 1); return { start: S.isoDay(start), end: S.isoDay(end) }; };
    if (range.preset !== "custom") Object.assign(range, presetDates(range.preset));
    function remember(changes) {
      const url = new URL(location.href);
      for (const [key, value] of Object.entries(changes)) if (value) url.searchParams.set(key, value); else url.searchParams.delete(key);
      history.replaceState({ studio: true }, "", url.pathname + url.search);
    }

    const exportButton = h("button", { type: "button", class: "mx-btn mx-btn-glass" }, [icon("download"), h("span", { i18n: "stExportCsv" })]);
    if (actions) actions.append(exportButton);
    const startField = S.picker("stStartDate", { kind: "date", value: range.start, onChange: (value) => { range.start = value; void apply(); } });
    const endField = S.picker("stEndDate", { kind: "date", value: range.end, onChange: (value) => { range.end = value; void apply(); } });
    const custom = h("div", { class: "st-range", hidden: range.preset !== "custom" }, [startField, endField]);
    const presetField = S.select("stDateRange", { value: range.preset, items: [{ value: "7", key: "stLast7" }, { value: "28", key: "stLast28" }, { value: "90", key: "stLast90" }, { value: "365", key: "stLast365" }, { value: "custom", key: "stCustomRange" }], onChange: (value) => {
      range.preset = value;
      custom.hidden = value !== "custom";
      if (value !== "custom") Object.assign(range, presetDates(value));
      startField.value = range.start; endField.value = range.end;
      void apply();
    } });
    // Which videos count: all of them, or those published between two dates (the creator's own days)
    const published = { preset: !videoId && PUBLISHED.includes(params.get("published")) ? params.get("published") : "", start: params.get("publishedStart") || "", end: params.get("publishedEnd") || "" };
    if (published.preset && published.preset !== "custom") Object.assign(published, presetDates(published.preset));
    const publishedStart = S.picker("stPublishedFrom", { kind: "date", value: published.start, onChange: (value) => { published.start = value; void apply(); } });
    const publishedEnd = S.picker("stPublishedTo", { kind: "date", value: published.end, onChange: (value) => { published.end = value; void apply(); } });
    const publishedCustom = h("div", { class: "st-range", hidden: published.preset !== "custom" }, [publishedStart, publishedEnd]);
    const publishedField = videoId ? null : S.select("stPublishedRange", { value: published.preset, items: [{ value: "", key: "stPublishedAny" }, { value: "7", key: "stLast7" }, { value: "28", key: "stLast28" }, { value: "90", key: "stLast90" }, { value: "365", key: "stLast365" }, { value: "custom", key: "stCustomRange" }], onChange: (value) => {
      // Custom dates start from the range that was showing
      if (value === "custom" && !published.start) Object.assign(published, { start: range.start, end: range.end });
      published.preset = value;
      publishedCustom.hidden = value !== "custom";
      if (value && value !== "custom") Object.assign(published, presetDates(value));
      publishedStart.value = published.start; publishedEnd.value = published.end;
      void apply();
    } });
    const query = () => {
      const base = { channelId: ctx.channelId, videoId, start: range.start, end: range.end };
      if (!published.preset) return base;
      const after = new Date(published.end + "T00:00");
      after.setDate(after.getDate() + 1);
      return { ...base, publishedFrom: new Date(published.start + "T00:00").toISOString(), publishedBefore: after.toISOString() };
    };
    const rangeError = h("p", { class: "st-field-error", role: "alert" });
    const tabs = S.tabs(names.map((name) => ({ value: name, key: VIEWS[name].key, icon: VIEWS[name].icon })), current, { label: "stAnalyticsTabs", onSelect: (name) => {
      current = name;
      tabs.querySelectorAll("[role=tab]").forEach((tab) => tab.setAttribute("aria-selected", String(tab.dataset.value === name)));
      remember({ view: name === "overview" ? "" : name });
      if (data) paint();
    } });
    const results = h("div", { class: "st-stack st-an-results", "aria-live": "off" });
    holder.append(tabs, h("section", { class: "st-card st-an-range", "aria-label": t("stDateRange") }, [h("div", { class: "st-range" }, [presetField, custom, publishedField, publishedField ? publishedCustom : null, actions ? null : exportButton]), rangeError]), results);

    let data = null, ticket = 0, shared = [];
    const sharedCard = () => (shared.length ? [card("stSharedWithYou", h("ul", { class: "st-list" }, shared.map((row) => h("li", {}, [h("a", { class: "st-list-item", href: S.href(S.BASE + "/analytics", { video: row.id }) }, [thumb(row), h("span", { class: "st-list-text" }, [h("bdi", { class: "st-list-title", text: row.title || t("stUntitled") }), h("span", { class: "st-list-sub", text: t("stSharedBy", { channel: row.channelName }) })]), h("span", { class: "st-muted", text: fmt.number(row.views) }), icon("eye")])]))), { help: "stSharedWithYouHelp" })] : []);
    function problemWith({ start, end }) {
      if (!start || !end) return t("stErrRangeMissing");
      if (end < start) return t("stErrRangeOrder");
      if (end > today) return t("stErrRangeFuture");
      return "";
    }
    const publishedProblem = () => published.preset ? problemWith(published) : "";
    const validRange = () => problemWith(range) || publishedProblem();
    async function apply() {
      const problem = validRange();
      rangeError.textContent = problem;
      [startField, endField].forEach((field) => field.button.setAttribute("aria-invalid", String(Boolean(problemWith(range)) && range.preset === "custom")));
      [publishedStart, publishedEnd].forEach((field) => field.button.setAttribute("aria-invalid", String(Boolean(publishedProblem()) && published.preset === "custom")));
      if (problem) return;
      remember({ range: range.preset, start: range.preset === "custom" ? range.start : "", end: range.preset === "custom" ? range.end : "", published: published.preset, publishedStart: published.preset === "custom" ? published.start : "", publishedEnd: published.preset === "custom" ? published.end : "" });
      await load();
    }
    async function load() {
      const mine = ++ticket;
      // A new range keeps the old figures in place, dimmed, until the new ones arrive
      if (data) results.setAttribute("aria-busy", "true"); else results.replaceChildren(h("section", { class: "st-card" }, [S.skeleton(5)]));
      try {
        const next = await api("studio/analytics", { query: query(), signal: ctx.signal });
        if (!ctx.alive() || mine !== ticket) return;
        data = next;
        if (data.video) onVideo?.(data.video);
        paint();
      } catch (error) {
        if (S.aborted(error) || !ctx.alive() || mine !== ticket) return;
        data = null;
        results.replaceChildren(S.stateView({ icon: "circle-alert", tone: "error", title: "stErrAnalyticsTitle", body: errorText(error, "stErrLoadAnalytics"), headingLevel: "h2", actions: [S.actionButton("stTryAgain", "refresh-cw", load)] }));
      } finally { if (mine === ticket) results.removeAttribute("aria-busy"); }
    }

    // ---- the pieces of each view
    function figures(name) {
      // Videos have no follower figures of their own
      const list = VIEWS[name].metrics.filter((metric) => !videoId && !published.preset || metric !== "followers");
      const chart = h("div", { class: "st-stack" });
      const tiles = h("div", { class: "st-kpis", role: "group", "aria-label": t(VIEWS[name].key) }, list.map((metric) => h("button", { type: "button", class: "st-kpi", "data-metric": metric, onClick: () => { picked[name] = metric; pick(); } }, kpi(metric, data.total, data.previous))));
      function pick() {
        const chosen = list.includes(picked[name]) ? picked[name] : list[0];
        for (const tile of tiles.children) tile.setAttribute("aria-pressed", String(tile.dataset.metric === chosen));
        const title = t("stMetricOverTime", { metric: t(METRICS[chosen].key) });
        chart.replaceChildren(h("h3", { class: "st-an-sub", text: title }), dailyChart(chosen, data));
      }
      pick();
      return card(VIEWS[name].key, [h("p", { class: "st-muted", style: "margin:0", text: t("stRangeDates", { start: fmt.date(data.start + "T00:00"), end: fmt.date(data.end + "T00:00") }) }), tiles, chart]);
    }
    function trafficCard() {
      const traffic = (data.traffic || []).map((row) => ({ source: row.source, impressions: Number(row.impressions) || 0, clicks: Number(row.clicks) || 0 })).filter((row) => row.impressions).sort((a, b) => b.impressions - a.impressions);
      const most = Math.max(1, ...traffic.map((row) => row.impressions));
      return card("stTrafficSources", traffic.length ? h("div", { class: "st-stack" }, traffic.map((row) => h("div", { class: "st-bar" }, [
        h("span", { i18n: "stSource_" + (["home", "search", "channel", "followers", "watch"].includes(row.source) ? row.source : "other") }),
        h("span", { class: "st-muted", text: t("stImpressionsClicks", { impressions: fmt.number(row.impressions), ctr: fmt.percent(row.clicks / row.impressions) }) }),
        h("span", { class: "st-bar-track", "aria-hidden": "true" }, [h("span", { style: "inline-size:" + Math.max(2, (row.impressions / most) * 100) + "%" })]),
      ]))) : muted("stNoTraffic"));
    }
    function topCard() {
      const top = (data.top || []).filter((row) => row.views).slice(0, 5);
      return card("stTopContent", top.length ? h("ol", { class: "st-list" }, top.map((row) => h("li", {}, [h("a", { class: "st-list-item", href: videoHref(row.id) }, [thumb(row), h("span", { class: "st-list-text" }, [h("bdi", { class: "st-list-title", text: row.title || t("stUntitled") }), h("span", { class: "st-list-sub", text: t("stViewsN", { n: fmt.number(row.views) }) + " · " + t("stLikesN", { n: fmt.number(row.likes) }) })])])]))) : muted("stNoTopContent"),
        { action: h("button", { type: "button", class: "mx-btn mx-btn-text", onClick: () => tabs.querySelector('[data-value="content"]')?.click() }, [h("span", { i18n: "stSeeAll" })]) });
    }
    // One column per video with likes or dislikes in the period, in the order they were published
    function likeRatioCard() {
      const rated = (data.top || []).filter((row) => row.publishedAt && row.likes + row.dislikes).sort((a, b) => a.publishedAt.localeCompare(b.publishedAt));
      return card("stLikeRatioByVideo", rated.length ? S.charts.plot({ mode: "bars", itemName: t("stContentItem"), name: t("stLikeRatio"), label: t("stLikeRatioByVideo"), whole: false, format: fmt.ratio, axisFormat: percent, keys: false,
        items: rated.map((row) => ({ tick: fmt.date(row.publishedAt), value: METRICS.likeRatio.get(row), label: [row.title || t("stUntitled"), fmt.date(row.publishedAt), t("stLikesN", { n: fmt.number(row.likes) }), t("stDislikesN", { n: fmt.number(row.dislikes) })].join(" · ") })) }) : muted("stNoRatings"), { help: "stLikeRatioByVideoHelp" });
    }
    function retentionCard() {
      const kept = data.retention;
      if (!kept) return card("stRetention", muted("stNoMeasured"));
      const tenth = kept.durationSeconds / 10;
      return card("stRetention", S.charts.plot({ mode: "bars", itemName: t("stRetentionPart"), name: t("stRetentionShare"), whole: false, format: percent, axisFormat: percent, height: 260, keys: false,
        items: kept.shares.map((share, index) => ({ tick: fmt.duration(index * tenth), label: fmt.duration(index * tenth) + "–" + fmt.duration((index + 1) * tenth), value: share })) }), { help: "stRetentionHelp" });
    }
    function audienceCards() {
      const people = data.audience || {};
      return [h("div", { class: "st-grid" }, [
        card("stNewReturning", S.charts.split([{ key: "stNewViewers", value: people.newViewers || 0 }, { key: "stReturningViewers", value: people.returningViewers || 0 }], t("stNewReturning")), { help: "stNewReturningHelp" }),
        card("stFollowerSplit", S.charts.split([{ key: "stFollowerViews", value: people.followerViews || 0 }, { key: "stOtherViews", value: people.otherViews || 0 }], t("stFollowerSplit")), { help: "stFollowerSplitHelp" }),
      ]), card("stWhenWatching", people.hours?.length ? S.charts.hours(people.hours) : muted("stNoMeasured"), { help: "stWhenHelp" })];
    }
    // Every video with activity in the period; the column buttons sort
    let sort = { by: "views", down: true }, searched = "";
    function contentCard() {
      const columns = ["views", "viewers", "watch", "average", "percentage", "impressions", "clickRate", "likes", "dislikes", "likeRatio", "comments"];
      const search = S.textInput("stSearchContent", { value: searched, type: "search", onInput: (value) => { searched = value; body(); } });
      search.classList.add("is-search");
      const holder = h("div", { class: "st-table-wrap" });
      function body() {
        const needle = searched.trim().toLocaleLowerCase();
        const value = (row) => sort.by === "title" ? row.title || "" : sort.by === "published" ? row.publishedAt || "" : METRICS[sort.by].get(row) ?? -1;
        const rows = (data.top || []).filter((row) => !needle || String(row.title).toLocaleLowerCase().includes(needle)).sort((a, b) => (["title", "published"].includes(sort.by) ? value(a).localeCompare(value(b)) : value(a) - value(b)) * (sort.down ? -1 : 1));
        const head = (by, key, numeric) => h("th", { scope: "col", class: numeric ? "st-num" : null, "aria-sort": sort.by === by ? (sort.down ? "descending" : "ascending") : null }, [h("button", { type: "button", class: "st-sort", "data-sort": by, onClick: () => { sort = { by, down: sort.by === by ? !sort.down : by !== "title" }; body(); holder.querySelector(`[data-sort="${by}"]`).focus(); } }, [h("span", { i18n: key }), sort.by === by ? icon(sort.down ? "arrow-down" : "arrow-up") : null])]);
        holder.replaceChildren(rows.length ? h("table", { class: "st-table" }, [
          h("thead", {}, [h("tr", {}, [head("title", "stContentItem", false), head("published", "stPublishedDate", false), ...columns.map((name) => head(name, METRICS[name].key, true))])]),
          h("tbody", {}, rows.map((row) => h("tr", {}, [
            h("td", {}, [h("div", { class: "st-cell-main" }, [thumb(row), h("a", { class: "st-title-link", href: videoHref(row.id) }, [h("bdi", { text: row.title || t("stUntitled") })])])]),
            h("td", { "data-label": t("stPublishedDate"), style: "white-space:nowrap", text: row.publishedAt ? fmt.date(row.publishedAt) : "—" }),
            ...columns.map((name) => { const amount = METRICS[name].get(row); return h("td", { class: "st-num", "data-label": t(METRICS[name].key), text: amount === null || amount === undefined ? "—" : METRICS[name].format(amount) }); }),
          ]))),
        ]) : muted(needle ? "stNoMatches" : "stNoTopContent"));
      }
      body();
      return card("stVideoPerformance", [h("div", { class: "st-toolbar" }, [search]), holder]);
    }

    // ---- right now
    let live = null, liveTimer = 0;
    const realtime = h("section", { class: "st-card st-an-live", "aria-label": t("stRealtime") }, [S.skeleton(4)]);
    async function loadRealtime() {
      clearTimeout(liveTimer);
      if (!ctx.alive()) return;
      if (!document.hidden) {
        try { live = await api("studio/realtime", { query: { channelId: ctx.channelId, videoId }, signal: ctx.signal }); if (!ctx.alive()) return; paintRealtime(); }
        catch (error) { if (S.aborted(error) || !ctx.alive()) return; if (!live) S.failure(realtime, error, "stErrRealtime", loadRealtime); }
      }
      liveTimer = setTimeout(loadRealtime, REFRESH);
    }
    function paintRealtime() {
      const hourLabel = (at) => S.meridiem(new Intl.DateTimeFormat(window.MunetiosExpressive.locale, { weekday: "short", hour: "numeric" }).format(new Date(at)));
      const fact = (key, value) => h("div", {}, [h("dt", { i18n: key }), h("dd", { text: value })]);
      realtime.replaceChildren(
        h("div", { class: "st-card-head" }, [h("h2", { i18n: "stRealtime" })]),
        h("div", { class: "st-an-count" }, [h("span", { class: "st-muted", i18n: videoId ? "stAllTimeViews" : "stCurrentFollowers" }), h("strong", { class: "st-live-number", text: fmt.number(videoId ? live.views : live.followers) })]),
        liveButton({ channelId: ctx.channelId, videoId, title: videoId ? data?.video?.title : "" }),
        h("dl", { class: "st-facts" }, [fact("stLiveWatching", fmt.number(live.watching)), fact("stViews48", fmt.number(live.recentViews)), videoId ? null : fact("stAllTimeViews", fmt.number(live.views)), fact("stAllTimeLikes", fmt.number(live.likes)), fact("stAllTimeDislikes", fmt.number(live.dislikes)), fact("stAllTimeComments", fmt.number(live.comments))]),
        S.charts.plot({ mode: "bars", height: 170, keys: false, itemName: t("stDate"), name: t("stViews"), label: t("stViews48"), items: live.hours.map((item) => ({ tick: hourLabel(item.at), label: hourLabel(item.at), value: item.views })) }),
        ...(videoId || !live.top.length ? [] : [h("h3", { class: "st-an-sub", i18n: "stTopNow" }), h("ol", { class: "st-list" }, live.top.slice(0, 3).map((row) => h("li", {}, [h("a", { class: "st-list-item", href: videoHref(row.id) }, [thumb(row), h("span", { class: "st-list-text" }, [h("bdi", { class: "st-list-title", text: row.title || t("stUntitled") }), h("span", { class: "st-list-sub", text: t("stViewsN", { n: fmt.number(row.views) }) })])])])))]),
      );
    }

    // The live counter and its chart. It keeps its line while other sections are open
    let counter = null;
    function liveCard() {
      counter ||= S.liveCount.panel({ channelId: ctx.channelId, videoId, signal: ctx.signal });
      return card("stLiveCountTitle", counter.node);
    }

    function paint() {
      const { total } = data;
      const quiet = !["views", "likes", "dislikes", "comments", "impressions", "gained", "lost"].some((name) => Number(total[name]));
      const nothing = () => S.stateView({ icon: "chart-no-axes-column", title: published.preset ? "stNoPublishedTitle" : "stNoDataTitle", body: published.preset ? "stNoPublishedBody" : videoId ? "stNoDataVideoBody" : "stNoDataBody", headingLevel: "h2" });
      if (current === "overview") {
        results.replaceChildren(h("div", { class: "st-an-main" }, [h("div", { class: "st-stack st-an-column" }, [...(quiet ? [nothing(), liveCard()] : [figures("overview"), liveCard(), videoId ? retentionCard() : topCard()]), ...sharedCard()]), realtime]));
        counter.start();
        if (!live && !liveTimer) void loadRealtime();
      } else if (current === "content") results.replaceChildren(contentCard(), ...sharedCard());
      else if (quiet) results.replaceChildren(nothing());
      else results.replaceChildren(...{ reach: () => [figures("reach"), trafficCard()], engagement: () => [figures("engagement"), videoId ? retentionCard() : likeRatioCard()], audience: () => [figures("audience"), ...audienceCards()] }[current]());
    }

    exportButton.addEventListener("click", async () => {
      const problem = validRange();
      if (problem) { rangeError.textContent = problem; return; }
      exportButton.disabled = true;
      const videos = current === "content";
      try {
        const response = await api("studio/analytics", { query: { ...query(), format: "csv", report: videos ? "videos" : "" }, raw: true, signal: ctx.signal });
        const blob = await response.blob();
        const link = h("a", { href: URL.createObjectURL(blob), download: (videos ? "channel-videos-" : videoId ? "video-" + videoId + "-" : "channel-views-") + range.start + "-" + range.end + ".csv" });
        document.body.append(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(link.href), 4000);
        S.toast(t("stExported"), "success");
      } catch (error) { if (!S.aborted(error)) S.toast(errorText(error, "stErrExport"), "error"); }
      finally { exportButton.disabled = false; }
    });
    ctx.signal.addEventListener("abort", () => clearTimeout(liveTimer), { once: true });
    // Videos other channels made with this one, when their owners share the analytics
    if (!videoId) api("studio/shared-analytics", { query: { channelId: ctx.channelId }, signal: ctx.signal }).then(({ videos }) => { shared = videos; if (videos.length && data && ctx.alive() && ["overview", "content"].includes(current)) paint(); }, () => { /* the channel's own figures still show */ });
    await apply();
  }

  async function render(ctx) {
    const videoId = ctx.route.params.get("video") || "";
    const actions = h("div", { class: "st-head-actions" });
    const title = h("p", { dir: "auto", text: S.channel().name });
    ctx.view.append(h("header", { class: "st-page-head" }, [h("div", { class: "st-stack", style: "gap:6px" }, [
      videoId ? h("a", { class: "st-link st-row", style: "gap:6px", href: S.href(S.BASE + "/analytics") }, [icon("arrow-left"), h("span", { i18n: "stBackToAnalytics" })]) : null,
      h("h1", { i18n: videoId ? "stVideoAnalytics" : "stAnalyticsTitle" }), title]), actions]));
    await mount(ctx, ctx.view, { videoId, actions, onVideo: (video) => { title.textContent = video.title || t("stUntitled"); } });
  }
  S.analytics = { mount, METRICS, kpi, videoHref, liveButton, thumb };
  S.register("analytics", { title: "stAnalytics", right: "analytics", render });
})();
