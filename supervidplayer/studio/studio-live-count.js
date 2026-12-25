/*!
 * SuperVidPlayer Studio live count (studio-live-count.js), from /api/supervidplayer/studio/live-count: followers, views,
 * likes, dislikes and people watching now, for the channel or one video, with a chart of the last 60 minutes, or the
 * last 7, 28, 90 or 365 days, that keeps moving. Asks every 5 seconds while it's on screen and the page is visible.
 *   Studio.liveCount.panel({ channelId, videoId, metric, signal }) → { node, start }   the counter with its chart
 *   Studio.liveCount.open({ channelId, videoId, title, metric })                       the same in a dialog
 */
(() => {
  "use strict";
  const S = window.Studio;
  const { h, icon, t, fmt, api, errorText } = S;
  const EVERY = 5000, MINUTE = 60000;
  const METRICS = [
    { value: "followers", key: "stFollowers", icon: "users", channelOnly: true },
    { value: "views", key: "stViews", icon: "eye" },
    { value: "likes", key: "stLikes", icon: "thumbs-up" },
    { value: "dislikes", key: "stDislikes", icon: "thumbs-down" },
    { value: "watching", key: "stLiveWatching", icon: "radio" },
  ];
  const RANGES = [{ value: "1", key: "stLast60Minutes" }, { value: "7", key: "stLast7" }, { value: "28", key: "stLast28" }, { value: "90", key: "stLast90" }, { value: "365", key: "stLast365" }];
  function panel({ channelId, videoId = "", metric, signal }) {
    const metrics = METRICS.filter((item) => !videoId || !item.channelOnly);
    let chosen = metrics.some((item) => item.value === metric) ? metric : metrics[0].value;
    let data = null, first = null, timer = 0, frame = 0, shown = null, request = null, started = false, chart = null;
    let range = "1";
    const histories = {}, samples = []; // the counts before the counter opened, by range
    const number = h("strong", { class: "st-live-number", text: "—" });
    const caption = h("span", { class: "st-muted", "aria-hidden": "true" });
    const since = h("p", { class: "st-live-since", style: "margin:0" });
    const status = h("p", { class: "st-muted", style: "margin:0", role: "status", i18n: "stLiveCountHelp" });
    const plotted = h("div", { class: "st-live-chart" }, [S.skeleton(3)]);
    const rangeField = S.select("stDateRange", { value: range, items: RANGES, onChange: (value) => { range = value; chart = null; if (!histories[range]) plotted.replaceChildren(S.skeleton(3)); paint(); void load(); } });
    const picker = h("div", { class: "st-range" }, [rangeField]);
    const tiles = h("div", { class: "st-kpis st-live-tiles", role: "group", "aria-label": t("stLiveCountTitle") }, metrics.map((item) => h("button", { type: "button", class: "st-kpi", "data-metric": item.value, onClick: () => { if (chosen === item.value) return; chosen = item.value; shown = null; chart = null; paint(); } }, [
      h("span", { class: "st-kpi-label" }, [icon(item.icon), h("span", { i18n: item.key })]), h("span", { class: "st-kpi-value", text: "—" }),
    ])));
    const node = h("div", { class: "st-stack", style: "gap:18px" }, [h("div", { class: "st-live-hero" }, [caption, number, since]), picker, plotted, tiles, status]);
    // The number counts from the last value to the new one
    function roll(target) {
      cancelAnimationFrame(frame);
      const from = shown ?? target, start = performance.now();
      if (from === target || document.documentElement.hasAttribute("data-st-reduce-motion")) { shown = target; number.textContent = fmt.number(target); return; }
      const step = (now) => {
        const progress = Math.min(1, (now - start) / 900);
        shown = Math.round(from + (target - from) * (1 - Math.pow(1 - progress, 3)));
        number.textContent = fmt.number(shown);
        if (progress < 1) frame = requestAnimationFrame(step);
      };
      frame = requestAnimationFrame(step);
    }
    const clock = (at, seconds) => S.meridiem(new Intl.DateTimeFormat(window.MunetiosExpressive.locale, { hour: "numeric", minute: "2-digit", ...(seconds ? { second: "2-digit" } : {}) }).format(at));
    // One point a minute for the last hour, or one a day, ending with the newest count. Who was watching earlier isn't kept anywhere,
    // so that line starts when the counter does
    function points() {
      const watching = chosen === "watching";
      let rows = samples;
      if (!watching && range !== "1") return [...histories[range], samples.at(-1)].map((row) => ({ tick: fmt.day(S.isoDay(new Date(row.at))), label: fmt.dateTime(row.at), value: row[chosen] }));
      if (!watching) {
        const minutes = new Map(), from = samples.at(-1).at - 60 * MINUTE;
        for (const row of [...histories[range], ...samples]) if (row.at >= from) minutes.set(Math.floor(row.at / MINUTE), row);
        rows = [...minutes.values()];
      }
      return rows.map((row) => ({ tick: clock(row.at, watching), label: clock(row.at, watching), value: row[chosen] }));
    }
    function paint() {
      const current = metrics.find((item) => item.value === chosen);
      caption.textContent = t(current.key);
      for (const tile of tiles.children) {
        tile.setAttribute("aria-pressed", String(tile.dataset.metric === chosen));
        if (data) tile.querySelector(".st-kpi-value").textContent = fmt.compact(data[tile.dataset.metric]);
      }
      if (!data) return;
      roll(data[chosen]);
      const watching = chosen === "watching", days = !watching && range !== "1", ready = watching || Boolean(histories[range]);
      picker.hidden = watching; // who was watching earlier isn't kept
      const change = data[chosen] - (days && ready ? histories[range][0] : first)[chosen];
      const amount = (change > 0 ? "+" : "") + fmt.number(change), period = t(RANGES.find((item) => item.value === range).key);
      since.textContent = watching || !ready ? "" : days ? amount + " · " + period : t("stLiveSince", { change: amount });
      if (!ready) return;
      if (chart) { chart.update(points()); return; }
      const title = days ? t(current.key) + " · " + period : t(watching ? "stLiveChartOpen" : "stLiveChartHour", { metric: t(current.key) });
      chart = S.charts.plot({ items: points(), fit: true, height: 260, keys: false, itemName: t(days ? "stDate" : "stTimeColumn"), name: t(current.key), label: title, axisFormat: fmt.number });
      plotted.replaceChildren(h("h3", { class: "st-an-sub", text: title }), chart);
    }
    async function load() {
      clearTimeout(timer);
      if (signal?.aborted || document.hidden) return;
      // On another tab of the page: nothing to update until it's back
      if (!node.isConnected) { timer = setTimeout(load, EVERY); return; }
      request?.abort();
      request = new AbortController();
      const mine = request, wanted = histories[range] ? "" : range;
      try {
        const next = await api("studio/live-count", { query: { channelId, videoId, history: wanted }, signal: mine.signal });
        if (signal?.aborted) return;
        data = next;
        first ||= next;
        if (wanted && next.history?.length) histories[wanted] = next.history.map((row) => ({ ...row, at: Date.parse(row.at) }));
        samples.push({ at: Date.parse(next.at), followers: next.followers, views: next.views, likes: next.likes, dislikes: next.dislikes, watching: next.watching });
        status.textContent = t("stLiveCountHelp");
        status.classList.remove("is-error");
        paint();
      } catch (error) {
        if (signal?.aborted || S.aborted(error)) return;
        const message = errorText(error, "stErrLiveCount");
        if (status.textContent !== message) status.textContent = message;
        status.classList.add("is-error");
        if (!data) plotted.replaceChildren();
        if ([401, 403, 404].includes(error.status)) return; // asking again wouldn't help
      }
      timer = setTimeout(load, EVERY);
    }
    const visible = () => { if (!document.hidden) void load(); };
    paint();
    return {
      node,
      start() {
        if (started) return;
        started = true;
        document.addEventListener("visibilitychange", visible);
        signal?.addEventListener("abort", () => { clearTimeout(timer); cancelAnimationFrame(frame); request?.abort(); document.removeEventListener("visibilitychange", visible); }, { once: true });
        void load();
      },
    };
  }
  function open({ title = "", ...options } = {}) {
    const life = new AbortController();
    const counter = panel({ ...options, signal: life.signal });
    const d = S.dialog({ title: "stLiveCountTitle", sub: title || S.channel()?.name || "", icon: "radio", body: [counter.node], onClose: () => life.abort() });
    d.open();
    counter.start();
    return d;
  }
  S.liveCount = { open, panel };
})();
