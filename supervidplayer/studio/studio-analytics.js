/*!
 * SuperVidPlayer Studio analytics (studio-analytics.js), from /api/supervidplayer/studio/analytics:
 * views, unique viewers, watch time, average view, follower change (each against the previous period), a daily
 * views chart (hover and keyboard tooltip, with a table view), traffic sources and top content. Ranges are presets
 * or custom dates from the shared calendar picker; CSV export uses the same endpoint. A response for an older range
 * or another channel is dropped. An empty period and a failed request look different.
 */
(() => {
  "use strict";
  const S = window.Studio;
  const { h, icon, t, fmt, api, errorText } = S;
  const RANGES = ["7", "28", "90", "365", "custom"];

  function chart(daily, start, end) {
    // Every day in the range, zero when nothing was recorded
    const byDay = new Map(daily.map((row) => [row.day, Number(row.views) || 0]));
    const days = [];
    for (let d = new Date(start + "T00:00"); S.isoDay(d) <= end; d.setDate(d.getDate() + 1)) days.push({ day: S.isoDay(d), views: byDay.get(S.isoDay(d)) || 0 });
    const W = 900, H = 300, L = 64, R = 16, T = 16, B = 44;
    const max = Math.max(1, ...days.map((d) => d.views));
    const step = Math.pow(10, Math.floor(Math.log10(max)));
    const top = Math.ceil(max / step) * step;
    const x = (i) => L + (days.length === 1 ? (W - L - R) / 2 : (i / (days.length - 1)) * (W - L - R));
    const y = (v) => T + (1 - v / top) * (H - T - B);
    const ns = "http://www.w3.org/2000/svg";
    const el = (tag, attrs) => { const node = document.createElementNS(ns, tag); for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v); return node; };
    const svg = el("svg", { viewBox: `0 0 ${W} ${H}`, class: "st-chart", role: "img", "aria-label": t("stChartLabel", { start: fmt.date(start + "T00:00"), end: fmt.date(end + "T00:00") }), tabindex: "0" });
    const defs = el("defs", {});
    const stroke = el("linearGradient", { id: "stChartStroke", x1: "0", x2: "1", y1: "0", y2: "0" });
    stroke.append(el("stop", { offset: "0", "stop-color": "#a74cff" }), el("stop", { offset: "1", "stop-color": "#ff4fa3" }));
    const fill = el("linearGradient", { id: "stChartFill", x1: "0", x2: "0", y1: "0", y2: "1" });
    fill.append(el("stop", { offset: "0", "stop-color": "#d63c96", "stop-opacity": "0.28" }), el("stop", { offset: "1", "stop-color": "#d63c96", "stop-opacity": "0" }));
    defs.append(stroke, fill);
    svg.append(defs);
    for (let i = 0; i <= 4; i++) {
      const value = (top / 4) * i;
      svg.append(el("line", { class: "st-chart-grid", x1: L, x2: W - R, y1: y(value), y2: y(value) }));
      const label = el("text", { x: L - 10, y: y(value) + 6, "text-anchor": "end" });
      label.textContent = fmt.compact(value);
      svg.append(label);
    }
    const ticks = Math.min(days.length, 6);
    for (let k = 0; k < ticks; k++) {
      const i = ticks === 1 ? 0 : Math.round((k / (ticks - 1)) * (days.length - 1));
      const label = el("text", { x: x(i), y: H - 12, "text-anchor": k === 0 ? "start" : k === ticks - 1 ? "end" : "middle" });
      label.textContent = fmt.day(days[i].day);
      svg.append(label);
    }
    const points = days.map((d, i) => [x(i), y(d.views)]);
    const line = points.map((p, i) => (i ? "L" : "M") + p[0].toFixed(1) + " " + p[1].toFixed(1)).join(" ");
    svg.append(el("path", { class: "st-chart-area", d: line + ` L ${x(days.length - 1)} ${y(0)} L ${x(0)} ${y(0)} Z` }), el("path", { class: "st-chart-line", d: line }));
    const cross = el("line", { class: "st-chart-grid", x1: 0, x2: 0, y1: T, y2: H - B, visibility: "hidden" });
    const dot = el("circle", { class: "st-chart-dot", r: 6, visibility: "hidden" });
    svg.append(cross, dot);
    const wrap = h("div", { class: "st-chart-wrap" }, [svg]);
    const tip = h("div", { class: "st-chart-tip", hidden: true, role: "status" });
    wrap.append(tip);
    let active = -1;
    function show(i) {
      active = Math.max(0, Math.min(days.length - 1, i));
      const [px, py] = points[active];
      cross.setAttribute("x1", px); cross.setAttribute("x2", px); cross.setAttribute("visibility", "visible");
      dot.setAttribute("cx", px); dot.setAttribute("cy", py); dot.setAttribute("visibility", "visible");
      tip.hidden = false;
      tip.textContent = fmt.date(days[active].day + "T00:00") + " · " + t("stViewsN", { n: fmt.number(days[active].views) });
      const box = svg.getBoundingClientRect();
      const left = (px / W) * box.width, topPx = (py / H) * box.height;
      tip.style.left = Math.max(0, Math.min(box.width - tip.offsetWidth, left - tip.offsetWidth / 2)) + "px";
      tip.style.top = Math.max(0, topPx - tip.offsetHeight - 14) + "px";
    }
    const hide = () => { tip.hidden = true; cross.setAttribute("visibility", "hidden"); dot.setAttribute("visibility", "hidden"); };
    svg.addEventListener("pointermove", (event) => {
      const box = svg.getBoundingClientRect();
      const px = ((event.clientX - box.left) / box.width) * W;
      show(days.length === 1 ? 0 : Math.round(((px - L) / (W - L - R)) * (days.length - 1)));
    });
    svg.addEventListener("pointerleave", hide);
    svg.addEventListener("blur", hide);
    svg.addEventListener("focus", () => show(active < 0 ? days.length - 1 : active));
    svg.addEventListener("keydown", (event) => {
      const rtl = getComputedStyle(svg).direction === "rtl";
      const delta = { ArrowRight: rtl ? -1 : 1, ArrowLeft: rtl ? 1 : -1, Home: -Infinity, End: Infinity }[event.key];
      if (delta === undefined) return;
      event.preventDefault();
      show(delta === -Infinity ? 0 : delta === Infinity ? days.length - 1 : (active < 0 ? days.length - 1 : active) + delta);
    });
    const table = h("details", {}, [h("summary", { class: "st-link", style: "cursor:pointer", i18n: "stShowTable" }), h("div", { class: "st-table-wrap" }, [h("table", { class: "st-table" }, [
      h("thead", {}, [h("tr", {}, [h("th", { scope: "col", i18n: "stDate" }), h("th", { scope: "col", class: "st-num", i18n: "stViews" })])]),
      h("tbody", {}, days.map((d) => h("tr", {}, [h("td", { text: fmt.date(d.day + "T00:00") }), h("td", { class: "st-num", text: fmt.number(d.views) })]))),
    ])])]);
    return h("div", { class: "st-stack" }, [wrap, h("p", { class: "st-muted", style: "margin:0", i18n: "stChartKeys" }), table]);
  }

  function trend(current, previous) {
    const now = Number(current) || 0, before = Number(previous) || 0;
    if (!before) return h("span", { class: "st-kpi-trend", text: now ? t("stTrendNew") : t("stTrendFlat") });
    const change = (now - before) / before;
    const tone = change > 0.005 ? "is-up" : change < -0.005 ? "is-down" : "";
    return h("span", { class: "st-kpi-trend " + tone }, [icon(change > 0.005 ? "trending-up" : change < -0.005 ? "trending-down" : "minus"), " ", t("stTrendVsPrevious", { change: (change > 0 ? "+" : "") + fmt.percent(change) })]);
  }

  async function render(ctx) {
    const { view } = ctx;
    let preset = "28";
    try { preset = (await S.settings())?.settings?.general?.analyticsRange || "28"; } catch { /* default stays */ }
    if (!ctx.alive()) return;
    const params = ctx.route.params;
    const today = S.isoDay(new Date());
    const range = { preset: RANGES.includes(params.get("range")) ? params.get("range") : preset, start: params.get("start") || "", end: params.get("end") || "" };
    if (range.preset !== "custom") Object.assign(range, presetDates(range.preset));
    function presetDates(days) { const end = new Date(); const start = new Date(); start.setDate(end.getDate() - Number(days) + 1); return { start: S.isoDay(start), end: S.isoDay(end) }; }

    const exportButton = h("button", { type: "button", class: "mx-btn mx-btn-glass" }, [icon("download"), h("span", { i18n: "stExportCsv" })]);
    view.append(h("header", { class: "st-page-head" }, [h("div", {}, [h("h1", { i18n: "stAnalyticsTitle" }), h("p", { text: S.channel().name })]), h("div", { class: "st-head-actions" }, [exportButton])]));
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
    const rangeError = h("p", { class: "st-field-error", role: "alert" });
    view.append(h("section", { class: "st-card", "aria-label": t("stDateRange") }, [h("div", { class: "st-range" }, [presetField, custom]), rangeError]));
    const results = h("div", { class: "st-stack", style: "gap:var(--st-gap)", "aria-live": "polite" });
    view.append(results);

    function validRange() {
      if (!range.start || !range.end) return t("stErrRangeMissing");
      if (range.end < range.start) return t("stErrRangeOrder");
      if (range.end > today) return t("stErrRangeFuture");
      return "";
    }
    let ticket = 0;
    async function apply() {
      const problem = validRange();
      rangeError.textContent = problem;
      [startField, endField].forEach((field) => field.button.setAttribute("aria-invalid", String(Boolean(problem) && range.preset === "custom")));
      if (problem) return;
      const url = new URL(location.href);
      url.searchParams.set("range", range.preset);
      if (range.preset === "custom") { url.searchParams.set("start", range.start); url.searchParams.set("end", range.end); } else { url.searchParams.delete("start"); url.searchParams.delete("end"); }
      history.replaceState({ studio: true }, "", url.pathname + url.search);
      await load();
    }
    async function load() {
      const mine = ++ticket;
      results.replaceChildren(h("section", { class: "st-card" }, [S.skeleton(4)]));
      try {
        const data = await api("studio/analytics", { query: { channelId: ctx.channelId, start: range.start, end: range.end }, signal: ctx.signal });
        if (!ctx.alive() || mine !== ticket) return;
        paint(data);
      } catch (error) {
        if (S.aborted(error) || !ctx.alive() || mine !== ticket) return;
        const card = h("section", { class: "st-card" });
        card.append(S.stateView({ icon: "circle-alert", tone: "error", title: "stErrAnalyticsTitle", body: errorText(error, "stErrLoadAnalytics"), headingLevel: "h2", actions: [S.actionButton("stTryAgain", "refresh-cw", load)] }));
        results.replaceChildren(card);
      }
    }
    function paint(data) {
      const total = data.total || {}, previous = data.previous || {};
      const gained = Number(data.growth?.gained) || 0, lost = Number(data.growth?.lost) || 0;
      const period = h("p", { class: "st-muted", style: "margin:0", text: t("stRangeDates", { start: fmt.date(data.start + "T00:00"), end: fmt.date(data.end + "T00:00") }) });
      if (!Number(total.views) && !gained && !lost) {
        results.replaceChildren(h("section", { class: "st-card" }, [period, S.stateView({ icon: "chart-no-axes-column", title: "stNoDataTitle", body: "stNoDataBody", headingLevel: "h2" })]));
        return;
      }
      const kpi = (key, value, now, before) => h("div", { class: "st-kpi" }, [h("span", { class: "st-kpi-label", i18n: key }), h("span", { class: "st-kpi-value", text: value }), before === undefined ? null : trend(now, before)]);
      const kpis = h("section", { class: "st-card", "aria-labelledby": "stKpiHead" }, [h("h2", { id: "stKpiHead", i18n: "stOverview" }), period, h("div", { class: "st-kpis" }, [
        kpi("stViews", fmt.number(total.views), total.views, previous.views),
        kpi("stUniqueViewers", fmt.number(total.viewers), total.viewers, previous.viewers),
        kpi("stWatchHours", fmt.hours(total.watchSeconds), total.watchSeconds, previous.watchSeconds),
        kpi("stAverageView", fmt.duration(total.averageSeconds), total.averageSeconds, previous.averageSeconds),
        kpi("stAveragePercent", total.averagePercentage == null ? "—" : fmt.percent(Number(total.averagePercentage) / 100)),
        kpi("stFollowerChange", (gained - lost > 0 ? "+" : "") + fmt.number(gained - lost)),
      ])]);
      const trendCard = h("section", { class: "st-card", "aria-labelledby": "stTrendHead" }, [h("h2", { id: "stTrendHead", i18n: "stViewsOverTime" }), chart(data.daily || [], data.start, data.end)]);
      const traffic = (data.traffic || []).filter((row) => Number(row.impressions));
      const maxImpressions = Math.max(1, ...traffic.map((row) => Number(row.impressions)));
      const trafficCard = h("section", { class: "st-card", "aria-labelledby": "stTrafficHead" }, [h("h2", { id: "stTrafficHead", i18n: "stTrafficSources" }),
        traffic.length ? h("div", { class: "st-stack" }, traffic.sort((a, b) => b.impressions - a.impressions).map((row) => h("div", { class: "st-bar" }, [
          h("span", { i18n: "stSource_" + (row.source || "other") }),
          h("span", { class: "st-muted", text: t("stImpressionsClicks", { impressions: fmt.number(row.impressions), ctr: fmt.percent((Number(row.clicks) || 0) / Number(row.impressions)) }) }),
          h("span", { class: "st-bar-track", "aria-hidden": "true" }, [h("span", { style: "inline-size:" + Math.max(2, (Number(row.impressions) / maxImpressions) * 100) + "%" })]),
        ]))) : h("p", { class: "st-muted", style: "margin:0", i18n: "stNoTraffic" })]);
      const top = data.top || [];
      const topCard = h("section", { class: "st-card", "aria-labelledby": "stTopHead" }, [h("h2", { id: "stTopHead", i18n: "stTopContent" }),
        top.length ? h("div", { class: "st-table-wrap" }, [h("table", { class: "st-table" }, [
          h("thead", {}, [h("tr", {}, ["stContentItem", "stViews", "stUniqueViewers", "stWatchHours", "stAverageView"].map((key, index) => h("th", { scope: "col", class: index ? "st-num" : null, i18n: key })))]),
          h("tbody", {}, top.map((row) => h("tr", {}, [
            h("td", {}, [h("a", { class: "st-title-link", href: S.href(S.BASE + "/video/" + encodeURIComponent(row.id)) }, [icon(row.kind === "short" ? "zap" : "film"), " ", h("bdi", { text: row.title || t("stUntitled") })])]),
            h("td", { class: "st-num", "data-label": t("stViews"), text: fmt.number(row.views) }),
            h("td", { class: "st-num", "data-label": t("stUniqueViewers"), text: fmt.number(row.viewers) }),
            h("td", { class: "st-num", "data-label": t("stWatchHours"), text: fmt.hours(row.watchSeconds) }),
            h("td", { class: "st-num", "data-label": t("stAverageView"), text: fmt.duration(row.averageSeconds) }),
          ]))),
        ])]) : h("p", { class: "st-muted", style: "margin:0", i18n: "stNoTopContent" })]);
      results.replaceChildren(kpis, trendCard, h("div", { class: "st-grid" }, [trafficCard, topCard]));
    }
    exportButton.addEventListener("click", async () => {
      const problem = validRange();
      if (problem) { rangeError.textContent = problem; return; }
      exportButton.disabled = true;
      try {
        const response = await api("studio/analytics", { query: { channelId: ctx.channelId, start: range.start, end: range.end, format: "csv" }, raw: true, signal: ctx.signal });
        const blob = await response.blob();
        const link = h("a", { href: URL.createObjectURL(blob), download: "channel-views-" + range.start + "-" + range.end + ".csv" });
        document.body.append(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(link.href), 4000);
        S.toast(t("stExported"), "success");
      } catch (error) { if (!S.aborted(error)) S.toast(errorText(error, "stErrExport"), "error"); }
      finally { exportButton.disabled = false; }
    });
    await apply();
  }
  S.register("analytics", { title: "stAnalytics", right: "analytics", render });
})();
