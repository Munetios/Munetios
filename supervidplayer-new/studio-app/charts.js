/*!
 * New SuperVidPlayer Studio charts (charts.js): one-metric line and column charts (with an earlier period behind them, or many
 * videos where the chosen one stands out), a map of dots, a two-part share bar and an
 * hour-by-weekday map. Each has a hover and keyboard tooltip and a table view, is drawn at the width it's shown at
 * (so its text stays 18px on phones too), and uses one hue per metric. Text never wears the data color.
 */
(() => {
  "use strict";
  const S = window.Studio;
  const { h, t, fmt } = S;
  const NS = "http://www.w3.org/2000/svg";
  const el = (tag, attrs, text) => { const node = document.createElementNS(NS, tag); for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value); if (text !== undefined) node.textContent = text; return node; };
  const isRtl = (node) => getComputedStyle(node).direction === "rtl";

  // Round axis values around the data; whole numbers for counts
  function axis(values, whole) {
    const low = Math.min(0, ...values), high = Math.max(0, ...values);
    const raw = Math.max((high - low) / 4, whole ? 1 : 1e-9);
    const power = Math.pow(10, Math.floor(Math.log10(raw)));
    let step = [1, 2, 5, 10].find((n) => n * power >= raw - 1e-12) * power;
    if (whole) step = Math.max(1, Math.round(step));
    if (high === low) return { low: 0, high: whole ? 4 : 1, step: whole ? 1 : 0.25 };
    return { low: Math.floor(low / step + 1e-9) * step, high: Math.ceil(high / step - 1e-9) * step, step };
  }
  // Around the data instead of from zero, for counts that move a little (never for bars or filled areas)
  function closeAxis(values) {
    const low = Math.min(...values), high = Math.max(...values), raw = Math.max((high - low) / 3, 1), power = Math.pow(10, Math.floor(Math.log10(raw)));
    const step = Math.max(1, Math.round([1, 2, 5, 10].find((n) => n * power >= raw - 1e-12) * power));
    let from = Math.floor(low / step) * step, to = Math.ceil(high / step) * step;
    if (from === to) { from = Math.max(0, from - step); to += step; }
    return { low: from, high: to, step };
  }
  function tableView(headers, rows) {
    return h("details", { class: "st-chart-table" }, [h("summary", { class: "st-link", i18n: "stShowTable" }), h("div", { class: "st-table-wrap" }, [h("table", { class: "st-table is-plain" }, [
      h("thead", {}, [h("tr", {}, headers.map((text, index) => h("th", { scope: "col", class: index ? "st-num" : null, text })))]),
      h("tbody", {}, rows.map((row) => h("tr", {}, row.map((text, index) => h("td", { class: index ? "st-num" : null, text }))))),
    ])])]);
  }
  function tooltip(wrap) {
    const tip = h("div", { class: "st-chart-tip", hidden: true, role: "status" }, [h("strong"), h("span")]);
    wrap.append(tip);
    return {
      show(value, label, x, y) {
        tip.hidden = false;
        tip.children[0].textContent = value; tip.children[1].textContent = label;
        tip.style.left = Math.max(0, Math.min(wrap.clientWidth - tip.offsetWidth, x - tip.offsetWidth / 2)) + "px";
        tip.style.top = Math.max(0, y - tip.offsetHeight - 14) + "px";
      },
      hide() { tip.hidden = true; },
    };
  }

  // items: [{ label, tick, value }]; format(value) for the tooltip and table, axisFormat(value) for the axis.
  // earlier: { name, values, labels }, the same figure in another period, on the same axis. others: [{ name, values }], drawn quietly behind.
  // A null value is a gap: nothing was measured there. fit: the axis stays close to the data. The returned node's update(items) redraws it in place, keeping an open tooltip or table
  function plot({ items, name, label, mode = "line", format = fmt.number, axisFormat = fmt.compact, whole = true, fit = false, height = 300, itemName = t("stDate"), table = true, keys = true, earlier = null, others = [] }) {
    const wrap = h("div", { class: "st-chart-wrap" });
    const svg = el("svg", { class: "st-chart", role: "img", "aria-label": label || name, tabindex: "0" });
    wrap.append(svg);
    const tip = tooltip(wrap);
    const known = () => [...items.map((item) => item.value), ...(earlier?.values || []), ...others.flatMap((other) => other.values)].filter((value) => value !== null && value !== undefined);
    const written = (value) => value === null ? "—" : format(value);
    const scaleOf = () => fit ? closeAxis(known()) : axis(known(), whole);
    let scale = scaleOf();
    let active = -1, place = null, width = 0;
    function draw() {
      const next = Math.round(wrap.clientWidth);
      if (!next || next === width) return;
      width = next;
      tip.hide();
      const ticks = [];
      for (let value = scale.low; value <= scale.high + scale.step / 2; value += scale.step) ticks.push(Math.abs(value) < scale.step / 1e6 ? 0 : value);
      const L = Math.max(...ticks.map((value) => axisFormat(value).length)) * 11 + 14, R = 10, T = 14, B = 40;
      const span = width - L - R, count = items.length;
      const slot = span / Math.max(1, count);
      const x = (index) => mode === "bars" ? L + slot * (index + 0.5) : L + (count === 1 ? span / 2 : (index / (count - 1)) * span);
      const y = (value) => T + (1 - (value - scale.low) / (scale.high - scale.low)) * (height - T - B);
      svg.setAttribute("viewBox", `0 0 ${width} ${height}`);
      svg.setAttribute("height", height);
      svg.replaceChildren();
      for (const value of ticks) svg.append(el("line", { class: "st-chart-grid" + (value === 0 ? " is-zero" : ""), x1: L, x2: width - R, y1: y(value), y2: y(value) }), el("text", { x: L - 10, y: y(value) + 6, "text-anchor": "end" }, axisFormat(value)));
      // As many labels along the bottom as fit without touching
      const longest = Math.max(...items.map((item) => String(item.tick).length)) * 10 + 28;
      const labels = Math.max(1, Math.min(count, Math.floor(span / longest), 7));
      for (let k = 0; k < labels; k++) {
        const index = labels === 1 ? 0 : Math.round((k / (labels - 1)) * (count - 1));
        const edge = mode === "bars" && slot >= longest ? "middle" : k === 0 && count > 1 ? "start" : k === labels - 1 && labels > 1 ? "end" : "middle";
        svg.append(el("text", { x: edge === "start" ? L : edge === "end" ? width - R : x(index), y: height - 10, "text-anchor": edge }, items[index].tick));
      }
      const marks = [];
      let cross, dot;
      if (mode === "bars") {
        const bar = Math.min(24, Math.max(1, slot - 2));
        items.forEach((item, index) => {
          const top = Math.min(y(item.value), y(0)), size = Math.abs(y(item.value) - y(0)), r = Math.min(4, bar / 2, size), left = x(index) - bar / 2, up = item.value >= 0;
          const bottom = top + size;
          const d = !size ? "" : up ? `M${left} ${bottom}V${top + r}Q${left} ${top} ${left + r} ${top}H${left + bar - r}Q${left + bar} ${top} ${left + bar} ${top + r}V${bottom}Z` : `M${left} ${top}V${bottom - r}Q${left} ${bottom} ${left + r} ${bottom}H${left + bar - r}Q${left + bar} ${bottom} ${left + bar} ${bottom - r}V${top}Z`;
          const path = el("path", { class: "st-chart-bar", d });
          marks.push(path); svg.append(path);
        });
      } else {
        // Each stretch of days with a value is its own line; a value on its own is a dot
        const runs = [];
        items.forEach((item, index) => { if (item.value === null) return; if (index && items[index - 1].value !== null) runs.at(-1).push(index); else runs.push([index]); });
        const lineOf = (run) => run.map((index, at) => (at ? "L" : "M") + x(index).toFixed(1) + " " + y(items[index].value).toFixed(1)).join(" ");
        cross = el("line", { class: "st-chart-cross", y1: T, y2: height - B, visibility: "hidden" });
        dot = el("circle", { class: "st-chart-dot", r: 6, visibility: "hidden" });
        // What it's compared with goes first, so the chosen line is on top
        const quiet = (values) => values.map((value, index) => value === null || value === undefined || index >= count ? "" : (index && values[index - 1] !== null && values[index - 1] !== undefined ? "L" : "M") + x(index).toFixed(1) + " " + y(value).toFixed(1)).join(" ");
        svg.append(...others.map((other) => el("path", { class: "st-chart-other", d: quiet(other.values) })));
        if (!fit && !others.length) svg.append(...runs.map((run) => el("path", { class: "st-chart-area", d: `${lineOf(run)} L ${x(run.at(-1))} ${y(0)} L ${x(run[0])} ${y(0)} Z` })));
        if (earlier) svg.append(el("path", { class: "st-chart-line is-2", d: quiet(earlier.values) }));
        svg.append(...runs.map((run) => el("path", { class: "st-chart-line", d: lineOf(run) })), ...runs.filter((run) => run.length === 1).map(([index]) => el("circle", { class: "st-chart-dot", r: 6, cx: x(index), cy: y(items[index].value) })), cross, dot);
      }
      place = { L, span, slot, x, y, marks, cross, dot };
    }
    function show(index) {
      if (!place) return;
      active = Math.max(0, Math.min(items.length - 1, index));
      const item = items[active], px = place.x(active), py = place.y(Math.max(item.value, scale.low));
      place.marks.forEach((mark, at) => mark.classList.toggle("is-active", at === active));
      if (place.cross) { place.cross.setAttribute("x1", px); place.cross.setAttribute("x2", px); place.cross.setAttribute("visibility", "visible"); place.dot.setAttribute("visibility", item.value === null ? "hidden" : "visible"); if (item.value !== null) { place.dot.setAttribute("cx", px); place.dot.setAttribute("cy", place.y(item.value)); } }
      const before = earlier?.values[active];
      tip.show(written(item.value), item.label + (before === null || before === undefined ? "" : "\n" + earlier.name + ": " + format(before) + " · " + earlier.labels[active]), px, py);
    }
    function hide() { tip.hide(); place?.marks.forEach((mark) => mark.classList.remove("is-active")); [place?.cross, place?.dot].forEach((node) => node?.setAttribute("visibility", "hidden")); }
    svg.addEventListener("pointermove", (event) => {
      if (!place) return;
      const px = event.clientX - svg.getBoundingClientRect().left - place.L;
      show(mode === "bars" ? Math.floor(px / place.slot) : items.length === 1 ? 0 : Math.round((px / place.span) * (items.length - 1)));
    });
    svg.addEventListener("pointerleave", hide);
    svg.addEventListener("blur", hide);
    svg.addEventListener("focus", () => { if (svg.matches(":focus-visible")) show(active < 0 ? items.length - 1 : active); });
    svg.addEventListener("keydown", (event) => {
      const at = active < 0 ? items.length - 1 : active;
      const next = { ArrowRight: at + 1, ArrowLeft: at - 1, Home: 0, End: items.length - 1 }[event.key];
      if (event.key === "Escape") { hide(); return; }
      if (next === undefined) return;
      event.preventDefault();
      show(next);
    });
    new ResizeObserver(draw).observe(wrap);
    const cell = (value) => value === undefined || value === null ? "—" : format(value);
    const rows = () => tableView([itemName, name, ...(earlier ? [earlier.name] : []), ...others.map((other) => other.name)], items.map((item, index) => [item.label, written(item.value), ...(earlier ? [cell(earlier.values[index])] : []), ...others.map((other) => cell(other.values[index]))]));
    const legend = earlier && h("ul", { class: "st-legend" }, [name, earlier.name].map((words, index) => h("li", {}, [h("span", { class: "st-legend-key is-line is-" + (index + 1), "aria-hidden": "true" }), h("span", { text: words })])));
    let details = table ? rows() : null;
    const node = h("div", { class: "st-stack" }, [legend, wrap, keys ? h("p", { class: "st-muted st-chart-keys", i18n: "stChartKeys" }) : null, details]);
    node.update = (next) => {
      const open = Boolean(place) && !wrap.querySelector(".st-chart-tip").hidden, atEnd = active === items.length - 1;
      items = next;
      scale = scaleOf();
      width = 0;
      draw();
      if (open) show(atEnd ? items.length - 1 : active);
      if (details) details.querySelector("tbody").replaceWith(rows().querySelector("tbody"));
    };
    return node;
  }

  // One dot for each thing, by two figures: [{ label, x, y, href }]. Arrow keys go through them from left to right
  function dots({ items, label, xName, yName, xFormat, yFormat, height = 380 }) {
    items = [...items].sort((a, b) => a.x - b.x || a.y - b.y);
    const wrap = h("div", { class: "st-chart-wrap" });
    const svg = el("svg", { class: "st-chart", role: "img", "aria-label": label, tabindex: "0" });
    wrap.append(svg);
    const tip = tooltip(wrap), sx = axis(items.map((item) => item.x), false), sy = axis(items.map((item) => item.y), false);
    let active = -1, width = 0, marks = [], at = [];
    const steps = (scale) => { const list = []; for (let value = scale.low; value <= scale.high + scale.step / 2; value += scale.step) list.push(value); return list; };
    function draw() {
      const next = Math.round(wrap.clientWidth);
      if (!next || next === width) return;
      width = next;
      tip.hide();
      const L = Math.max(...steps(sy).map((value) => yFormat(value).length)) * 11 + 14, R = 14, T = 14, B = 40;
      const x = (value) => L + ((value - sx.low) / (sx.high - sx.low)) * (width - L - R), y = (value) => T + (1 - (value - sy.low) / (sy.high - sy.low)) * (height - T - B);
      svg.setAttribute("viewBox", `0 0 ${width} ${height}`);
      svg.setAttribute("height", height);
      svg.replaceChildren();
      for (const value of steps(sy)) svg.append(el("line", { class: "st-chart-grid" + (value === 0 ? " is-zero" : ""), x1: L, x2: width - R, y1: y(value), y2: y(value) }), el("text", { x: L - 10, y: y(value) + 6, "text-anchor": "end" }, yFormat(value)));
      const list = steps(sx), room = Math.max(1, Math.floor((width - L - R) / 90)), skip = Math.ceil(list.length / room);
      list.forEach((value, index) => { if (index % skip === 0) svg.append(el("text", { x: x(value), y: height - 10, "text-anchor": index === 0 ? "start" : index === list.length - 1 ? "end" : "middle" }, xFormat(value))); });
      at = items.map((item) => [x(item.x), y(item.y)]);
      marks = at.map(([cx, cy]) => el("circle", { class: "st-chart-spot", r: 7, cx, cy }));
      svg.append(...marks);
    }
    function show(index) {
      marks[active]?.classList.remove("is-active");
      active = index;
      const item = items[index];
      marks[index].classList.add("is-active");
      tip.show(item.label, xName + ": " + xFormat(item.x) + "\n" + yName + ": " + yFormat(item.y), ...at[index]);
    }
    const hide = () => { marks[active]?.classList.remove("is-active"); tip.hide(); };
    svg.addEventListener("pointermove", (event) => {
      const box = svg.getBoundingClientRect(), px = event.clientX - box.left, py = event.clientY - box.top;
      let best = -1, near = 40;
      at.forEach(([cx, cy], index) => { const away = Math.hypot(cx - px, cy - py); if (away < near) { near = away; best = index; } });
      if (best < 0) hide(); else show(best);
    });
    svg.addEventListener("pointerleave", hide);
    svg.addEventListener("blur", hide);
    svg.addEventListener("focus", () => { if (svg.matches(":focus-visible") && items.length) show(Math.max(0, active)); });
    svg.addEventListener("keydown", (event) => {
      const next = { ArrowRight: active + 1, ArrowLeft: active - 1, Home: 0, End: items.length - 1 }[event.key];
      if (event.key === "Escape") return hide();
      if (next === undefined) return;
      event.preventDefault();
      show(Math.max(0, Math.min(items.length - 1, next)));
    });
    new ResizeObserver(draw).observe(wrap);
    return h("div", { class: "st-stack" }, [h("p", { class: "st-muted", style: "margin:0", text: t("svpStDotsAxes", { x: xName, y: yName }) }), wrap, tableView([t("stContentItem"), xName, yName], items.map((item) => [item.label, xFormat(item.x), yFormat(item.y)]))]);
  }

  // Two parts of one whole: [{ key, value }]
  function split(parts, label) {
    const total = parts.reduce((sum, part) => sum + part.value, 0);
    if (!total) return h("p", { class: "st-muted", style: "margin:0", i18n: "stNoMeasured" });
    const share = (part) => fmt.percent(part.value / total);
    return h("div", { class: "st-stack", style: "gap:10px" }, [
      h("div", { class: "st-split", role: "img", "aria-label": [label, ...parts.map((part) => t(part.key) + ": " + fmt.number(part.value) + " (" + share(part) + ")")].join(". ") }, parts.map((part, index) => part.value ? h("span", { class: "is-" + (index + 1), style: "flex-grow:" + part.value }) : null)),
      h("ul", { class: "st-legend" }, parts.map((part, index) => h("li", {}, [h("span", { class: "st-legend-key is-" + (index + 1), "aria-hidden": "true" }), h("span", { i18n: part.key }), h("strong", { text: fmt.number(part.value) }), h("span", { class: "st-muted", text: share(part) })]))),
    ]);
  }

  // Views by weekday and hour in the creator's time zone. rows: [{ weekday, hour, views }] in UTC (0 = Sunday)
  function hours(rows) {
    const shift = -Math.round(new Date().getTimezoneOffset() / 60);
    const grid = Array.from({ length: 7 }, () => Array(24).fill(0));
    for (const row of rows) { const at = (((row.weekday * 24 + row.hour + shift) % 168) + 168) % 168; grid[Math.floor(at / 24)][at % 24] += row.views; }
    const top = Math.max(1, ...grid.flat());
    const locale = window.MunetiosExpressive.locale;
    const dayName = (day, style) => new Intl.DateTimeFormat(locale, { weekday: style, timeZone: "UTC" }).format(new Date(Date.UTC(2026, 1, 1 + day))); // February 1, 2026 is a Sunday
    const hourName = (hour) => S.meridiem(new Intl.DateTimeFormat(locale, { hour: "numeric", timeZone: "UTC" }).format(new Date(Date.UTC(2026, 1, 1, hour))));
    const wrap = h("div", { class: "st-chart-wrap" });
    const map = h("div", { class: "st-heat", role: "img", tabindex: "0", "aria-label": t("stWhenWatching") });
    const cells = [];
    for (let day = 0; day < 7; day++) {
      map.append(h("span", { class: "st-heat-day", text: dayName(day, "short") }));
      for (let hour = 0; hour < 24; hour++) { const cell = h("span", { class: "st-heat-cell", style: "--share:" + (grid[day][hour] / top).toFixed(3) }); cell.at = cells.push(cell) - 1; map.append(cell); }
    }
    map.append(h("span"), ...[0, 6, 12, 18].map((hour) => h("span", { class: "st-heat-hour", text: hourName(hour) })));
    wrap.append(map);
    const tip = tooltip(wrap);
    let active = -1;
    const when = (at) => dayName(Math.floor(at / 24), "long") + ", " + hourName(at % 24);
    const show = (at) => {
      cells[active]?.classList.remove("is-active");
      active = at;
      const cell = cells[at], box = cell.getBoundingClientRect(), base = wrap.getBoundingClientRect();
      cell.classList.add("is-active");
      tip.show(t("stViewsN", { n: fmt.number(grid[Math.floor(at / 24)][at % 24]) }), when(at), box.left - base.left + box.width / 2, box.top - base.top);
    };
    const hide = () => { cells[active]?.classList.remove("is-active"); tip.hide(); };
    map.addEventListener("pointermove", (event) => { const cell = event.target.closest(".st-heat-cell"); if (cell) show(cell.at); else hide(); });
    map.addEventListener("pointerleave", hide);
    map.addEventListener("blur", hide);
    map.addEventListener("focus", () => { if (map.matches(":focus-visible")) show(Math.max(0, active)); });
    map.addEventListener("keydown", (event) => {
      const side = isRtl(map) ? -1 : 1, at = Math.max(0, active);
      const next = { ArrowRight: at + side, ArrowLeft: at - side, ArrowDown: at + 24, ArrowUp: at - 24, Home: 0, End: 167 }[event.key];
      if (next === undefined) return;
      event.preventDefault();
      show(Math.max(0, Math.min(167, next)));
    });
    const busy = cells.map((_, at) => ({ at, views: grid[Math.floor(at / 24)][at % 24] })).filter((item) => item.views);
    return h("div", { class: "st-stack" }, [wrap, tableView([t("stDate"), t("stViews")], busy.map((item) => [when(item.at), fmt.number(item.views)]))]);
  }
  S.charts = { plot, dots, split, hours, tableView };
})();
