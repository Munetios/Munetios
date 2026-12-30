/*!
 * Munetios UI v4.5
 * A layer on munetios-ui-v4.js. Load it after that file, together with
 * munetios-ui-v4.5.css and data-mu-version="4.5" on <html>. Without the
 * attribute the v4 pickers stay in use.
 *
 * Adds to MunetiosUI:
 *   pickDate, pickTime, pickDateTime   the redesigned pickers, same options and values as v4
 *   pickDateRange({ value: "2026-12-01/2026-12-09", onPick(value) })
 *   loader({ look, size, label })      look: comet, orbit, morph, pulse, dots, wave
 *   busy(button, on)                   spinner inside a button
 *   tour([{ target, title, text }], { onEnd(finished) })
 *
 * Built from markup, now or when it is added later:
 *   .mu-dock  .mu-carousel  .mu-code-input  .mu-range-pair  .mu-rings
 *   .mu-board  .mu-compare  .mu-slide-confirm
 *   .mu-limit-field: a field with maxlength inside gets a live count below it, such as 4 / 120
 * Segmented controls and tabs get a highlight that glides to the chosen button.
 *
 * Motion, when the person has not asked for less of it:
 *   Lists and cards arrive as they come into view; meters, rings, and lines fill.
 *   An item added to a list that is already on screen arrives too. A list that is
 *   drawn again does not replay.
 *   Icons answer the pointer in their own way: a gear turns, a bell rings.
 *   Cards show a soft light under the pointer.
 *   data-mu-reveal on any element makes it arrive. data-mu-no-motion on an element
 *   turns off entrances and icon motion inside it.
 *   reveal(element) plays the entrance of an element and what is in it again.
 * Previews and markup: munetios-ui/index.html
 */
(function () {
  "use strict";
  const base = window.MunetiosUI;
  if (!base || base.layer === "4.5") return;
  const root = document.documentElement;
  const active = () => root.getAttribute("data-mu-version") === "4.5";

  // ------------------------------------------------------------- text, in the 17 Munetios languages
  const KEYS = ["today", "tomorrow", "nextWeek", "clear", "done", "now", "date", "time", "hour", "minute", "previous", "next", "chooseMonth", "chooseYear", "start", "end", "next7", "last7", "last30", "thisMonth", "min", "max", "code", "prevSlide", "nextSlide", "slideOf", "moved", "back", "nextStep", "skip", "compare", "loading", "dateRange"];
  const TEXT = {
    "en-US": "Today|Tomorrow|Next week|Clear|Done|Now|Date|Time|Hour|Minute|Previous month|Next month|Choose month|Choose year|Start|End|Next 7 days|Last 7 days|Last 30 days|This month|Minimum|Maximum|Code|Previous slide|Next slide|{n} of {total}|Moved to {column}, position {n}|Back|Next|Skip|Comparison position|Loading|Date range",
    "es-419": "Hoy|Mañana|Próxima semana|Borrar|Listo|Ahora|Fecha|Hora|Hora|Minuto|Mes anterior|Mes siguiente|Elegir mes|Elegir año|Inicio|Fin|Próximos 7 días|Últimos 7 días|Últimos 30 días|Este mes|Mínimo|Máximo|Código|Diapositiva anterior|Diapositiva siguiente|{n} de {total}|Se movió a {column}, posición {n}|Atrás|Siguiente|Omitir|Posición de la comparación|Cargando|Rango de fechas",
    "es-ES": "Hoy|Mañana|Próxima semana|Borrar|Listo|Ahora|Fecha|Hora|Hora|Minuto|Mes anterior|Mes siguiente|Elegir mes|Elegir año|Inicio|Fin|Próximos 7 días|Últimos 7 días|Últimos 30 días|Este mes|Mínimo|Máximo|Código|Diapositiva anterior|Diapositiva siguiente|{n} de {total}|Se ha movido a {column}, posición {n}|Atrás|Siguiente|Saltar|Posición de la comparación|Cargando|Intervalo de fechas",
    "fr-FR": "Aujourd’hui|Demain|Semaine prochaine|Effacer|Terminé|Maintenant|Date|Heure|Heure|Minute|Mois précédent|Mois suivant|Choisir le mois|Choisir l’année|Début|Fin|7 prochains jours|7 derniers jours|30 derniers jours|Ce mois-ci|Minimum|Maximum|Code|Diapositive précédente|Diapositive suivante|{n} sur {total}|Déplacé vers {column}, position {n}|Retour|Suivant|Passer|Position de la comparaison|Chargement|Plage de dates",
    "fr-CA": "Aujourd’hui|Demain|Semaine prochaine|Effacer|Terminé|Maintenant|Date|Heure|Heure|Minute|Mois précédent|Mois suivant|Choisir le mois|Choisir l’année|Début|Fin|7 prochains jours|7 derniers jours|30 derniers jours|Ce mois-ci|Minimum|Maximum|Code|Diapositive précédente|Diapositive suivante|{n} sur {total}|Déplacé vers {column}, position {n}|Retour|Suivant|Ignorer|Position de la comparaison|Chargement|Plage de dates",
    de: "Heute|Morgen|Nächste Woche|Löschen|Fertig|Jetzt|Datum|Uhrzeit|Stunde|Minute|Vorheriger Monat|Nächster Monat|Monat auswählen|Jahr auswählen|Beginn|Ende|Nächste 7 Tage|Letzte 7 Tage|Letzte 30 Tage|Dieser Monat|Minimum|Maximum|Code|Vorherige Folie|Nächste Folie|{n} von {total}|Nach {column} verschoben, Position {n}|Zurück|Weiter|Überspringen|Position des Vergleichs|Wird geladen|Zeitraum",
    it: "Oggi|Domani|Prossima settimana|Cancella|Fine|Adesso|Data|Ora|Ora|Minuto|Mese precedente|Mese successivo|Scegli il mese|Scegli l’anno|Inizio|Fine|Prossimi 7 giorni|Ultimi 7 giorni|Ultimi 30 giorni|Questo mese|Minimo|Massimo|Codice|Diapositiva precedente|Diapositiva successiva|{n} di {total}|Spostato in {column}, posizione {n}|Indietro|Avanti|Salta|Posizione del confronto|Caricamento|Intervallo di date",
    "pt-BR": "Hoje|Amanhã|Próxima semana|Limpar|Concluir|Agora|Data|Horário|Hora|Minuto|Mês anterior|Próximo mês|Escolher mês|Escolher ano|Início|Fim|Próximos 7 dias|Últimos 7 dias|Últimos 30 dias|Este mês|Mínimo|Máximo|Código|Slide anterior|Próximo slide|{n} de {total}|Movido para {column}, posição {n}|Voltar|Avançar|Pular|Posição da comparação|Carregando|Período",
    "pt-PT": "Hoje|Amanhã|Próxima semana|Limpar|Concluir|Agora|Data|Hora|Hora|Minuto|Mês anterior|Mês seguinte|Escolher mês|Escolher ano|Início|Fim|Próximos 7 dias|Últimos 7 dias|Últimos 30 dias|Este mês|Mínimo|Máximo|Código|Diapositivo anterior|Diapositivo seguinte|{n} de {total}|Movido para {column}, posição {n}|Voltar|Seguinte|Ignorar|Posição da comparação|A carregar|Intervalo de datas",
    "zh-CN": "今天|明天|下周|清除|完成|现在|日期|时间|小时|分钟|上个月|下个月|选择月份|选择年份|开始|结束|未来 7 天|过去 7 天|过去 30 天|本月|最小值|最大值|验证码|上一张|下一张|第 {n} 张，共 {total} 张|已移至“{column}”，第 {n} 位|返回|下一步|跳过|对比位置|正在加载|日期范围",
    "zh-TW": "今天|明天|下週|清除|完成|現在|日期|時間|小時|分鐘|上個月|下個月|選擇月份|選擇年份|開始|結束|未來 7 天|過去 7 天|過去 30 天|本月|最小值|最大值|驗證碼|上一張|下一張|第 {n} 張，共 {total} 張|已移至「{column}」，第 {n} 位|返回|下一步|略過|比較位置|載入中|日期範圍",
    ko: "오늘|내일|다음 주|지우기|완료|지금|날짜|시간|시|분|이전 달|다음 달|월 선택|연도 선택|시작|종료|다음 7일|지난 7일|지난 30일|이번 달|최솟값|최댓값|코드|이전 슬라이드|다음 슬라이드|{total}개 중 {n}번째|{column}(으)로 이동됨, {n}번째|뒤로|다음|건너뛰기|비교 위치|로드 중|기간",
    ar: "اليوم|غدًا|الأسبوع القادم|مسح|تم|الآن|التاريخ|الوقت|الساعة|الدقيقة|الشهر السابق|الشهر التالي|اختيار الشهر|اختيار السنة|البداية|النهاية|الأيام السبعة القادمة|آخر 7 أيام|آخر 30 يومًا|هذا الشهر|الحد الأدنى|الحد الأقصى|الرمز|الشريحة السابقة|الشريحة التالية|{n} من {total}|تم النقل إلى {column}، الموضع {n}|رجوع|التالي|تخطٍّ|موضع المقارنة|جارٍ التحميل|نطاق التواريخ",
    hi: "आज|कल|अगला सप्ताह|साफ़ करें|हो गया|अभी|तारीख|समय|घंटा|मिनट|पिछला महीना|अगला महीना|महीना चुनें|साल चुनें|शुरू|समाप्त|अगले 7 दिन|पिछले 7 दिन|पिछले 30 दिन|यह महीना|न्यूनतम|अधिकतम|कोड|पिछली स्लाइड|अगली स्लाइड|{total} में से {n}|{column} में ले जाया गया, स्थान {n}|वापस|आगे|छोड़ें|तुलना की स्थिति|लोड हो रहा है|तारीख की सीमा",
    co: "Oghje|Dumane|Settimana prossima|Sguassà|Fattu|Avà|Data|Ora|Ora|Minutu|Mese precedente|Mese seguente|Sceglie u mese|Sceglie l’annu|Principiu|Fine|7 ghjorni prossimi|Ultimi 7 ghjorni|Ultimi 30 ghjorni|Stu mese|Minimu|Massimu|Codice|Diapositiva precedente|Diapositiva seguente|{n} di {total}|Spiazzatu in {column}, pusizione {n}|Ritornu|Seguente|Saltà|Pusizione di u paragone|Caricamentu|Intervallu di date",
  };
  TEXT["en-GB"] = TEXT["en-US"];
  TEXT["es-US"] = TEXT["es-419"];
  function language(locale) {
    const tag = String(locale || "en-US");
    if (TEXT[tag]) return tag;
    const [lang, ...rest] = tag.split("-");
    if (TEXT[lang]) return lang;
    const has = (re) => rest.some((part) => re.test(part));
    if (lang === "es") return has(/^ES$/i) || !rest.length ? "es-ES" : "es-419";
    if (lang === "fr") return has(/^CA$/i) ? "fr-CA" : "fr-FR";
    if (lang === "pt") return !rest.length || has(/^BR$/i) ? "pt-BR" : "pt-PT";
    if (lang === "zh") return has(/^(TW|HK|MO|Hant)$/i) ? "zh-TW" : "zh-CN";
    return "en-US";
  }
  const configured = { labels: {}, locale: "" };
  function words(locale, labels) {
    const list = TEXT[language(locale)].split("|");
    const out = {};
    KEYS.forEach((key, i) => { out[key] = list[i]; });
    return Object.assign(out, configured.labels, labels);
  }
  const pickerLocale = (opts) => opts.locale || configured.locale || navigator.language || "en-US";
  // Parts of a page follow the page's own language.
  const pageLocale = () => configured.locale || root.lang || navigator.language || "en-US";
  const say = (key, values) => words(pageLocale())[key].replace(/\{(\w+)\}/g, (m, k) => (values && k in values ? values[k] : m));

  // ------------------------------------------------------------- helpers
  const pad = (n) => String(n).padStart(2, "0");
  const iso = (d) => String(d.getFullYear()).padStart(4, "0") + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate());
  const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
  function parseDate(value) {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(value || ""));
    if (!m) return null;
    const d = new Date(+m[1], +m[2] - 1, +m[3]);
    return isNaN(d) ? null : d;
  }
  function format(locale, options, date) {
    try { return new Intl.DateTimeFormat(locale, options).format(date); } catch (e) { return new Intl.DateTimeFormat("en-US", options).format(date); }
  }
  const clamp = (n, low, high) => Math.min(high, Math.max(low, n));
  const isRtl = (node) => getComputedStyle(node).direction === "rtl";
  const icon = (name) => { const s = el("span", "mu-icon", name); s.setAttribute("aria-hidden", "true"); return s; };
  function el(tag, cls, text, attrs) {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined && text !== null) node.textContent = text;
    for (const key in attrs || {}) if (attrs[key] !== null && attrs[key] !== undefined) node.setAttribute(key, attrs[key]);
    return node;
  }
  function btn(cls, content, attrs) {
    const b = el("button", cls, null, Object.assign({ type: "button" }, attrs));
    for (const part of [].concat(content)) b.append(part);
    return b;
  }
  const emit = (node, name, detail) => node.dispatchEvent(new CustomEvent(name, { bubbles: true, detail }));
  let announcer;
  function announce(text) {
    if (!announcer) { announcer = el("div", "mu-visually-hidden", "", { "aria-live": "polite" }); document.body.append(announcer); }
    announcer.textContent = text;
  }

  // ------------------------------------------------------------- picker panel
  let open = null;
  function closePanel(focus) {
    const state = open;
    if (!state) return;
    open = null;
    state.abort.abort();
    state.panel.remove();
    state.anchor?.setAttribute?.("aria-expanded", "false");
    state.onClose?.();
    if (focus && state.anchor?.isConnected && state.anchor.focus) state.anchor.focus({ preventScroll: true });
  }
  function place(panel, anchor, gap = 10) {
    const vv = window.visualViewport;
    const width = vv ? vv.width : innerWidth, height = vv ? vv.height : innerHeight, edge = 12;
    const x = anchor?.x ?? edge, y = anchor?.y ?? edge;
    const rect = anchor?.getBoundingClientRect ? anchor.getBoundingClientRect() : { left: x, right: x, top: y, bottom: y };
    const below = height - rect.bottom - gap - edge, above = rect.top - gap - edge;
    const up = panel.offsetHeight > below && above > below;
    const rtl = anchor instanceof Element && isRtl(anchor);
    let left = rtl ? rect.right - panel.offsetWidth : rect.left;
    // No room above or below: open beside the field instead of on top of it.
    if (panel.offsetHeight > Math.max(below, above)) {
      const sides = [rect.right + gap, rect.left - gap - panel.offsetWidth];
      if (rtl) sides.reverse();
      left = sides.find((x) => x >= edge && x + panel.offsetWidth <= width - edge) ?? left;
    }
    panel.style.left = clamp(left, edge, Math.max(edge, width - panel.offsetWidth - edge)) + "px";
    panel.style.top = clamp(up ? rect.top - panel.offsetHeight - gap : rect.bottom + gap, edge, Math.max(edge, height - panel.offsetHeight - edge)) + "px";
  }
  // Returns a close function, or null when a second click on the same field only closed it.
  function mount(panel, opts, locale) {
    if (opts.toggle && open && open.anchor === opts.anchor) { closePanel(true); return null; }
    base.closePicker();
    closePanel();
    const anchor = opts.anchor;
    const state = { panel, anchor, abort: new AbortController(), onClose: opts.onClose };
    open = state;
    panel.classList.add("mu-picker", "mu-picker-next");
    panel.setAttribute("role", "dialog");
    if (/^(ar|he|fa|ur)\b/.test(locale)) panel.dir = "rtl";
    const full = document.fullscreenElement || document.webkitFullscreenElement;
    (anchor instanceof Node && full?.contains(anchor) ? full : document.body).append(panel);
    anchor?.setAttribute?.("aria-expanded", "true");
    place(panel, anchor);
    const signal = state.abort.signal;
    document.addEventListener("pointerdown", (e) => {
      if (panel.contains(e.target) || anchor?.contains?.(e.target)) return;
      closePanel();
    }, { capture: true, signal });
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        if (panel.muBack?.()) return;
        closePanel(true);
      } else if (e.key === "Tab" && panel.contains(document.activeElement)) {
        const items = [...panel.querySelectorAll("button, [tabindex]")].filter((n) => !n.disabled && n.tabIndex >= 0 && n.getClientRects().length);
        const edge = e.shiftKey ? items[0] : items[items.length - 1];
        if (document.activeElement === edge) { e.preventDefault(); (e.shiftKey ? items[items.length - 1] : items[0]).focus(); }
      }
    }, { capture: true, signal });
    window.addEventListener("resize", () => place(panel, anchor), { signal });
    return () => { if (open === state) closePanel(true); };
  }
  const inLimits = (opts, day) => !((opts.min && day < String(opts.min).slice(0, 10)) || (opts.max && day > String(opts.max).slice(0, 10)));

  // ------------------------------------------------------------- calendar (one or two months)
  function firstWeekday(locale, given) {
    if (given !== undefined && given !== null && given !== "" && Number.isInteger(Number(given))) return ((Number(given) % 7) + 7) % 7;
    try {
      const info = new Intl.Locale(locale);
      const week = info.weekInfo || info.getWeekInfo?.();
      if (week?.firstDay) return week.firstDay % 7;
    } catch (e) {}
    return /^(en-(US|CA|PH|IN)|ja|ko|zh-TW|he|pt-BR|es-(MX|US|419)|ar-SA|hi)/.test(locale) ? 0 : 1;
  }
  // describe(day) returns { pressed, cls }; onPreview(day | null) follows the pointer and the keyboard.
  function calendar(opts, L, locale, { selected, count = 1, describe, onSelect, onPreview }) {
    const first = firstWeekday(locale, opts.firstDay);
    const today = new Date();
    const chosen = parseDate(selected);
    let focusDay = chosen || today;
    if (!inLimits(opts, iso(focusDay))) focusDay = parseDate(iso(focusDay) < String(opts.min || "") ? opts.min : opts.max) || focusDay;
    let view = new Date(focusDay.getFullYear(), focusDay.getMonth(), 1);
    let mode = "days";
    const minYear = opts.min ? +String(opts.min).slice(0, 4) : today.getFullYear() - 120;
    const maxYear = opts.max ? +String(opts.max).slice(0, 4) : today.getFullYear() + 50;
    const number = new Intl.NumberFormat(locale, { useGrouping: false });
    const monthName = (date, month = "long") => format(locale, { month }, date);

    const wrap = el("div", "mu-calendar");
    const head = el("div", "mu-calendar-head");
    const prev = btn("mu-icon-btn mu-icon-btn-soft", icon("chevron_left"), { "aria-label": L.previous });
    const next = btn("mu-icon-btn mu-icon-btn-soft", icon("chevron_right"), { "aria-label": L.next });
    const title = el("span", "mu-calendar-title");
    const monthBtn = btn("mu-calendar-pick", "", { "aria-expanded": "false" });
    const yearBtn = btn("mu-calendar-pick", "", { "aria-expanded": "false" });
    title.append(monthBtn, yearBtn);
    head.append(prev, title);
    const second = el("span", "mu-calendar-title mu-calendar-second");
    if (count > 1) head.append(second);
    head.append(next);
    const months = el("div", "mu-calendar-months");
    months.style.setProperty("--mu-months", count);
    wrap.append(head, months);
    if (/^(ar|he|fa|ur)\b/.test(locale)) for (const b of [prev, next]) b.firstChild.style.transform = "scaleX(-1)";

    const weekdays = Array.from({ length: 7 }, (_, i) => format(locale, { weekday: "narrow" }, new Date(2026, 10, 15 + ((first + i) % 7)))); // Nov 15, 2026 is a Sunday
    function dayButton(d, muted) {
      const day = iso(d);
      const b = btn("mu-calendar-day" + (muted ? " is-muted" : "") + (day === iso(today) ? " is-today" : ""), el("span", "mu-day-face", number.format(d.getDate())), {
        "data-date": day, "aria-label": format(locale, { dateStyle: "full" }, d), "aria-current": day === iso(today) ? "date" : null,
      });
      b.disabled = !inLimits(opts, day);
      return b;
    }
    function monthGrid(date) {
      const grid = el("div", "mu-calendar-grid", null, { role: "group", "aria-label": format(locale, { month: "long", year: "numeric" }, date) });
      for (const name of weekdays) grid.append(el("span", "mu-calendar-dow", name, { "aria-hidden": "true" }));
      const offset = (date.getDay() - first + 7) % 7;
      const length = new Date(date.getFullYear(), date.getMonth() + 1, 0).getDate();
      for (let i = 0; i < 42; i++) {
        const outside = i < offset || i >= offset + length;
        // Two months side by side leave the neighbors' days out, so no date shows twice.
        grid.append(outside && count > 1 ? el("span") : dayButton(new Date(date.getFullYear(), date.getMonth(), 1 + i - offset), outside));
      }
      return grid;
    }
    function options(kind, label, list, current) {
      const grid = el("div", "mu-calendar-grid is-" + kind, null, { role: "listbox", "aria-label": label });
      for (const { value, text, disabled } of list) {
        const b = btn("mu-calendar-option", text, { role: "option", "data-value": value, "aria-selected": String(value === current), tabindex: value === current ? "0" : "-1" });
        b.disabled = !!disabled;
        grid.append(b);
      }
      return grid;
    }
    function paint() {
      months.querySelectorAll("[data-date]").forEach((b) => {
        const { pressed, cls = "" } = describe(b.dataset.date);
        b.setAttribute("aria-pressed", String(!!pressed));
        b.classList.remove("is-start", "is-end", "is-between", "is-single");
        if (cls) b.classList.add(...cls.split(" "));
        b.tabIndex = b.dataset.date === iso(focusDay) ? 0 : -1;
      });
      if (mode === "days" && !months.querySelector('[data-date][tabindex="0"]:not(:disabled)')) {
        const b = months.querySelector("[data-date]:not(.is-muted, :disabled)");
        if (b) b.tabIndex = 0;
      }
    }
    function render(focus, direction) {
      monthBtn.textContent = monthName(view);
      yearBtn.textContent = number.format(view.getFullYear());
      monthBtn.setAttribute("aria-label", L.chooseMonth + ": " + monthBtn.textContent);
      yearBtn.setAttribute("aria-label", L.chooseYear + ": " + yearBtn.textContent);
      monthBtn.setAttribute("aria-expanded", String(mode === "months"));
      yearBtn.setAttribute("aria-expanded", String(mode === "years"));
      second.textContent = format(locale, { month: "long", year: "numeric" }, new Date(view.getFullYear(), view.getMonth() + 1, 1));
      second.style.visibility = mode === "days" ? "" : "hidden";
      prev.style.visibility = next.style.visibility = mode === "years" ? "hidden" : "";
      prev.setAttribute("aria-label", mode === "months" ? number.format(view.getFullYear() - 1) : L.previous);
      next.setAttribute("aria-label", mode === "months" ? number.format(view.getFullYear() + 1) : L.next);
      prev.disabled = mode === "days" && !!opts.min && iso(addDays(view, -1)) < opts.min;
      next.disabled = mode === "days" && !!opts.max && iso(new Date(view.getFullYear(), view.getMonth() + 1, 1)) > opts.max;
      months.className = "mu-calendar-months" + (mode !== "days" ? " is-picking" : direction > 0 ? " is-forward" : direction < 0 ? " is-backward" : "");
      if (mode === "years") {
        const list = [];
        for (let y = maxYear; y >= minYear; y--) list.push({ value: y, text: number.format(y) });
        const grid = options("years", L.chooseYear, list, view.getFullYear());
        months.replaceChildren(grid);
        const current = grid.querySelector('[aria-selected="true"]');
        if (current) grid.scrollTop += current.getBoundingClientRect().top - grid.getBoundingClientRect().top - grid.clientHeight / 2 + current.offsetHeight / 2;
      } else if (mode === "months") {
        const year = view.getFullYear();
        months.replaceChildren(options("months", L.chooseMonth, Array.from({ length: 12 }, (_, m) => ({
          value: m, text: monthName(new Date(year, m, 1), "short"),
          disabled: (opts.min && iso(new Date(year, m + 1, 0)) < opts.min) || (opts.max && iso(new Date(year, m, 1)) > opts.max),
        })), view.getMonth()));
      } else {
        months.replaceChildren(...Array.from({ length: count }, (_, i) => monthGrid(new Date(view.getFullYear(), view.getMonth() + i, 1))));
        paint();
      }
      if (focus) focusCurrent();
    }
    const focusCurrent = () => months.querySelector('[tabindex="0"]')?.focus({ preventScroll: true });
    function show(date, focus) {
      const target = new Date(date.getFullYear(), date.getMonth(), 1);
      const shown = [...months.querySelectorAll("[data-date]")].some((b) => b.dataset.date === iso(date) && !b.classList.contains("is-muted") && (b.getClientRects().length || !wrap.isConnected));
      focusDay = date;
      if (mode === "days" && shown) { paint(); if (focus) focusCurrent(); return; }
      const direction = Math.sign(target - view);
      mode = "days";
      view = target;
      render(focus, direction);
    }
    const shift = (n) => {
      view = new Date(view.getFullYear(), view.getMonth() + n, 1);
      focusDay = new Date(view.getFullYear(), view.getMonth(), Math.min(focusDay.getDate(), 28));
      render(false, n);
    };
    prev.addEventListener("click", () => shift(mode === "months" ? -12 : -1));
    next.addEventListener("click", () => shift(mode === "months" ? 12 : 1));
    monthBtn.addEventListener("click", () => { mode = mode === "months" ? "days" : "months"; render(true); });
    yearBtn.addEventListener("click", () => { mode = mode === "years" ? "days" : "years"; render(true); });
    months.addEventListener("click", (e) => {
      const day = e.target.closest("[data-date]");
      if (day) { focusDay = parseDate(day.dataset.date); onSelect(day.dataset.date); return; }
      const option = e.target.closest("[data-value]");
      if (!option) return;
      const value = +option.dataset.value;
      view = mode === "years" ? new Date(value, view.getMonth(), 1) : new Date(view.getFullYear(), value, 1);
      focusDay = new Date(view.getFullYear(), view.getMonth(), Math.min(focusDay.getDate(), 28));
      mode = mode === "years" ? "months" : "days";
      render(true);
    });
    months.addEventListener("keydown", (e) => {
      const rtl = isRtl(months) ? -1 : 1;
      if (mode !== "days") {
        const items = [...months.querySelectorAll("button:not(:disabled)")];
        const at = items.indexOf(document.activeElement);
        const step = { ArrowLeft: -rtl, ArrowRight: rtl, ArrowUp: -3, ArrowDown: 3 }[e.key];
        if (step === undefined || at < 0) return;
        e.preventDefault();
        items[clamp(at + step, 0, items.length - 1)].focus();
        return;
      }
      const day = e.target.closest("[data-date]");
      if (!day) return;
      let d = parseDate(day.dataset.date);
      const step = { ArrowLeft: -rtl, ArrowRight: rtl, ArrowUp: -7, ArrowDown: 7 }[e.key];
      const weekday = (d.getDay() - first + 7) % 7;
      const byMonth = (n) => { const last = new Date(d.getFullYear(), d.getMonth() + n + 1, 0); return new Date(last.getFullYear(), last.getMonth(), Math.min(d.getDate(), last.getDate())); };
      if (step !== undefined) d = addDays(d, step);
      else if (e.key === "PageUp") d = byMonth(e.shiftKey ? -12 : -1);
      else if (e.key === "PageDown") d = byMonth(e.shiftKey ? 12 : 1);
      else if (e.key === "Home") d = addDays(d, -weekday);
      else if (e.key === "End") d = addDays(d, 6 - weekday);
      else return;
      e.preventDefault();
      if (inLimits(opts, iso(d))) show(d, true);
    });
    if (onPreview) {
      const preview = (e) => { const b = e.target.closest("[data-date]"); if (b && !b.disabled) onPreview(b.dataset.date); };
      // A panel that opens under a resting pointer keeps showing the chosen day until the pointer moves.
      let rest = null;
      const pointed = (e) => {
        rest ||= [e.clientX, e.clientY];
        if (rest[0] !== e.clientX || rest[1] !== e.clientY) { rest = [NaN, NaN]; preview(e); }
      };
      months.addEventListener("pointerover", pointed);
      months.addEventListener("pointermove", pointed);
      months.addEventListener("focusin", preview);
      months.addEventListener("pointerleave", () => onPreview(null));
    }
    render();
    return { el: wrap, focus: focusCurrent, paint, show, back() { if (mode === "days") return false; mode = "days"; render(true); return true; } };
  }

  // ------------------------------------------------------------- hero and shared picker parts
  function hero(...children) {
    const node = el("div", "mu-picker-hero mu-on-gradient");
    node.append(...children);
    return node;
  }
  function headline() {
    const node = el("div"), top = el("span", "mu-picker-kicker"), main = el("span", "mu-picker-headline");
    node.append(top, main);
    return { el: node, set(a, b) { top.textContent = a; main.textContent = b; } };
  }
  const shortDay = (locale, day) => format(locale, { weekday: "short", month: "short", day: "numeric" }, parseDate(day));
  const yearOf = (locale, day) => format(locale, { year: "numeric" }, parseDate(day));
  function quick(entries) {
    const row = el("div", "mu-picker-quick");
    for (const [text, run, enabled] of entries) {
      const b = btn("mu-chip", text);
      b.disabled = !enabled;
      b.addEventListener("click", run);
      row.append(b);
    }
    return row;
  }
  function actionRow(entries) {
    const row = el("div", "mu-picker-actions");
    for (const [cls, content, run] of entries) { const b = btn("mu-btn " + cls, content); b.addEventListener("click", run); row.append(b); }
    return row;
  }

  // ------------------------------------------------------------- date
  function pickDate(opts = {}) {
    if (!active()) return base.pickDate(opts);
    const locale = pickerLocale(opts), L = words(locale, opts.labels);
    const panel = el("div", "is-date", null, { "aria-label": L.date });
    const value = parseDate(opts.value) ? String(opts.value).slice(0, 10) : "";
    const today = new Date(), top = headline();
    let close = () => {};
    const finish = (day) => { close(); opts.onPick?.(day); };
    const showDay = (day) => { const d = day || value || iso(today); top.set(yearOf(locale, d), shortDay(locale, d)); };
    const cal = calendar(opts, L, locale, { selected: value, describe: (day) => ({ pressed: day === value }), onSelect: finish, onPreview: showDay });
    panel.muBack = cal.back;
    showDay();
    panel.append(hero(top.el), quick([[L.today, 0], [L.tomorrow, 1], [L.nextWeek, 7]].map(([text, n]) => {
      const day = iso(addDays(today, n));
      return [text, () => finish(day), inLimits(opts, day)];
    })), cal.el);
    if (opts.allowClear) panel.append(actionRow([["mu-btn-ghost", L.clear, () => finish(null)]]));
    close = mount(panel, opts, locale);
    if (!close) return { close() {} };
    cal.focus();
    return { close };
  }

  // ------------------------------------------------------------- time: two large parts and a clock
  function clock(opts, L, locale, { onDone, onPart }) {
    let twelve = opts.hour12;
    if (twelve === undefined) { try { twelve = new Intl.DateTimeFormat(locale, { hour: "numeric" }).resolvedOptions().hour12 !== false; } catch (e) { twelve = true; } }
    const step = clamp(Math.round(Number(opts.minuteStep) || 1), 1, 30);
    const now = new Date(), m = /(\d{1,2}):(\d{2})/.exec(String(opts.value || ""));
    let hour = m ? +m[1] % 24 : now.getHours(), minute = m ? +m[2] % 60 : now.getMinutes() - (now.getMinutes() % step);
    let part = "hour", typed = "", typedTimer = 0, angle = 0;
    const plain = new Intl.NumberFormat(locale), two = new Intl.NumberFormat(locale, { minimumIntegerDigits: 2 });

    const display = el("div", "mu-time-display", null, { role: "group", "aria-label": L.time });
    const makePart = (name, label, min, max) => el("span", "mu-time-part", "", { role: "spinbutton", tabindex: "0", "data-part": name, "aria-label": label, "aria-valuemin": min, "aria-valuemax": max });
    const hourEl = makePart("hour", L.hour, twelve ? 1 : 0, twelve ? 12 : 23), minuteEl = makePart("minute", L.minute, 0, 59);
    const colon = el("span", "mu-time-colon", ":", { "aria-hidden": "true" });
    display.append(hourEl, colon, minuteEl);
    let am, pm;
    if (twelve) {
      const group = el("div", "mu-time-ampm", null, { role: "group", "aria-label": "AM / PM" });
      am = btn("", "AM"); pm = btn("", "PM");
      am.addEventListener("click", () => { hour %= 12; paint(); });
      pm.addEventListener("click", () => { hour = (hour % 12) + 12; paint(); });
      group.append(am, pm);
      display.append(group);
    }
    // The clock repeats what the two parts already say, so screen readers skip it.
    const dial = el("div", "mu-dial", null, { "aria-hidden": "true" });
    const hand = el("span", "mu-dial-hand");
    function numbers() {
      dial.replaceChildren(hand);
      const ring = (list, radius, inner) => list.forEach((value, i) => {
        const a = (i * Math.PI) / 6, n = el("span", "mu-dial-number" + (inner ? " is-inner" : ""), part === "hour" && twelve ? plain.format(value) : two.format(value));
        n.dataset.value = value;
        n.style.left = 50 + Math.sin(a) * radius + "%";
        n.style.top = 50 - Math.cos(a) * radius + "%";
        dial.append(n);
      });
      if (part === "minute") ring(Array.from({ length: 12 }, (_, i) => i * 5), 38);
      else {
        ring([12, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], 38);
        if (!twelve) ring([0, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23], 23, true);
      }
    }
    function paint() {
      hourEl.textContent = twelve ? plain.format(hour % 12 || 12) : two.format(hour);
      minuteEl.textContent = two.format(minute);
      hourEl.setAttribute("aria-valuenow", twelve ? hour % 12 || 12 : hour);
      minuteEl.setAttribute("aria-valuenow", minute);
      hourEl.classList.toggle("is-active", part === "hour");
      minuteEl.classList.toggle("is-active", part === "minute");
      if (twelve) { am.setAttribute("aria-pressed", String(hour < 12)); pm.setAttribute("aria-pressed", String(hour >= 12)); }
      const inner = part === "hour" && !twelve && (hour === 0 || hour > 12);
      const target = part === "hour" ? (hour % 12) * 30 : minute * 6;
      angle += ((target - angle) % 360 + 540) % 360 - 180; // turn the short way
      hand.style.setProperty("--mu-angle", angle + "deg");
      hand.style.setProperty("--mu-hand", (inner ? 23 : 38) + "%");
      hand.classList.toggle("is-between", part === "minute" && minute % 5 > 0);
      const on = part === "minute" ? minute : twelve ? hour % 12 || 12 : hour;
      dial.querySelectorAll(".mu-dial-number").forEach((n) => n.classList.toggle("is-on", +n.dataset.value === on));
    }
    function choose(next, focus) {
      if (part !== next) { part = next; typed = ""; numbers(); }
      paint();
      if (focus) (part === "hour" ? hourEl : minuteEl).focus({ preventScroll: true });
    }
    const setHour = (n) => { hour = twelve ? (n % 12) + (hour >= 12 ? 12 : 0) : n % 24; };
    function type(digit) {
      clearTimeout(typedTimer);
      typedTimer = setTimeout(() => { typed = ""; }, 1500);
      typed = (typed + digit).slice(-2);
      let n = +typed;
      if (part === "hour") {
        if (n > (twelve ? 12 : 23)) { typed = digit; n = +digit; }
        if (twelve && n === 0) return;
        setHour(n);
        if (typed.length === 2 || n > (twelve ? 1 : 2)) choose("minute", true); else paint();
      } else {
        if (n > 59) { typed = digit; n = +digit; }
        minute = (Math.round(n / step) * step) % 60;
        paint();
      }
    }
    display.addEventListener("click", (e) => { const p = e.target.closest("[data-part]"); if (p) { choose(p.dataset.part, true); onPart?.(); } });
    display.addEventListener("focusin", (e) => { const p = e.target.closest("[data-part]"); if (p && p.dataset.part !== part) choose(p.dataset.part); });
    display.addEventListener("keydown", (e) => {
      if (!e.target.closest("[data-part]") || e.ctrlKey || e.metaKey || e.altKey) return;
      const move = { ArrowUp: 1, ArrowDown: -1, PageUp: 10, PageDown: -10 }[e.key];
      if (move) {
        if (part === "hour") hour = (hour + (Math.abs(move) > 1 ? Math.sign(move) * 3 : move) + 24) % 24;
        else minute = Math.abs(move) > 1 ? (minute + move + 60) % 60 : ((move > 0 ? Math.floor(minute / step) + 1 : Math.ceil(minute / step) - 1) * step + 60) % 60;
        if (part === "minute" && step > 1) minute = (Math.round(minute / step) * step) % 60;
        paint();
      } else if (e.key === "ArrowLeft") choose("hour", true);
      else if (e.key === "ArrowRight") choose("minute", true);
      else if (/^\d$/.test(e.key)) type(e.key);
      else if (twelve && /^[ap]$/i.test(e.key)) { hour = (hour % 12) + (/p/i.test(e.key) ? 12 : 0); paint(); }
      else if (e.key === "Enter") onDone();
      else return;
      e.preventDefault();
    });
    function point(e) {
      const r = dial.getBoundingClientRect(), dx = e.clientX - r.left - r.width / 2, dy = e.clientY - r.top - r.height / 2;
      const turn = (Math.atan2(dx, -dy) * 180 / Math.PI + 360) % 360;
      if (part === "minute") minute = (Math.round(turn / 6 / step) * step) % 60;
      else {
        const slot = Math.round(turn / 30) % 12, inner = !twelve && Math.hypot(dx, dy) < r.width * 0.305;
        setHour(twelve ? slot : inner ? (slot ? slot + 12 : 0) : slot || 12);
      }
      paint();
    }
    dial.addEventListener("pointerdown", (e) => {
      if (e.button) return;
      e.preventDefault();
      dial.setPointerCapture(e.pointerId);
      point(e);
      const move = (ev) => { dial.classList.add("is-dragging"); point(ev); };
      const end = (ev) => {
        dial.removeEventListener("pointermove", move);
        dial.removeEventListener("pointerup", end);
        dial.removeEventListener("pointercancel", end);
        dial.classList.remove("is-dragging");
        if (ev.type === "pointerup" && part === "hour") setTimeout(() => choose("minute", true), 180);
      };
      dial.addEventListener("pointermove", move);
      dial.addEventListener("pointerup", end);
      dial.addEventListener("pointercancel", end);
    });
    numbers();
    paint();
    return { display, dial, value: () => pad(hour) + ":" + pad(minute), focus: () => hourEl.focus({ preventScroll: true }) };
  }
  function pickTime(opts = {}) {
    if (!active()) return base.pickTime(opts);
    const locale = pickerLocale(opts), L = words(locale, opts.labels);
    const panel = el("div", "is-time", null, { "aria-label": L.time });
    let close = () => {};
    const finish = (value) => { close(); opts.onPick?.(value); };
    const time = clock(opts, L, locale, { onDone: () => finish(time.value()) });
    const box = hero(time.display);
    panel.append(box, time.dial, actionRow([
      ["mu-btn-ghost", [icon("schedule"), L.now], () => { const d = new Date(); finish(pad(d.getHours()) + ":" + pad(d.getMinutes())); }],
      ...(opts.allowClear ? [["mu-btn-ghost", L.clear, () => finish(null)]] : []),
      ["mu-btn-primary", L.done, () => finish(time.value())],
    ]));
    close = mount(panel, opts, locale);
    if (!close) return { close() {} };
    time.focus();
    return { close };
  }

  // ------------------------------------------------------------- date and time
  function pickDateTime(opts = {}) {
    if (!active()) return base.pickDateTime(opts);
    const locale = pickerLocale(opts), L = words(locale, opts.labels);
    const panel = el("div", "is-wide is-datetime", null, { "aria-label": L.date + " · " + L.time, "data-pane": "date" });
    const value = String(opts.value || "");
    let day = parseDate(value) ? value.slice(0, 10) : iso(new Date());
    let close = () => {};
    const finish = (v) => { close(); opts.onPick?.(v); };
    const top = headline();
    const showDay = (d) => top.set(yearOf(locale, d || day), shortDay(locale, d || day));
    const pane = (name) => { panel.dataset.pane = name; tabs.querySelectorAll("button").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.pane === name))); };
    const cal = calendar(opts, L, locale, { selected: day, describe: (d) => ({ pressed: d === day }), onSelect(d) { day = d; cal.show(parseDate(d), true); showDay(); }, onPreview: showDay });
    panel.muBack = cal.back;
    const time = clock(Object.assign({}, opts, { value: value.slice(11) }), L, locale, { onDone: () => finish(day + "T" + time.value()), onPart: () => pane("time") });
    const tabs = el("div", "mu-segmented mu-picker-tabs", null, { role: "group" });
    for (const [name, text] of [["date", L.date], ["time", L.time]]) {
      const b = btn("", text, { "data-pane": name });
      b.addEventListener("click", () => pane(name));
      tabs.append(b);
    }
    pane("date");
    showDay();
    const panes = el("div", "mu-datetime-panes");
    panes.append(cal.el, time.dial);
    panel.append(hero(top.el, time.display), tabs, panes, actionRow([
      ["mu-btn-ghost", [icon("schedule"), L.now], () => { const d = new Date(); finish(iso(d) + "T" + pad(d.getHours()) + ":" + pad(d.getMinutes())); }],
      ...(opts.allowClear ? [["mu-btn-ghost", L.clear, () => finish(null)]] : []),
      ["mu-btn-primary", L.done, () => finish(day + "T" + time.value())],
    ]));
    close = mount(panel, opts, locale);
    if (!close) return { close() {} };
    cal.focus();
    return { close };
  }

  // ------------------------------------------------------------- date range
  // Values look like "2026-12-01/2026-12-09".
  function pickDateRange(opts = {}) {
    const locale = pickerLocale(opts), L = words(locale, opts.labels);
    const panel = el("div", "is-wide is-range", null, { "aria-label": L.dateRange });
    let [start, end] = String(opts.value || "").split("/").map((v) => (parseDate(v) ? v.slice(0, 10) : ""));
    end = end || "";
    let hover = null, close = () => {};
    const finish = (value) => { close(); opts.onPick?.(value); };
    const a = headline(), b = headline();
    const ends = el("div", "mu-range-ends");
    ends.append(a.el, icon("arrow_forward"), b.el);
    const span = () => {
      if (!start) return ["", ""];
      const other = end || hover || start;
      return start <= other ? [start, other] : [other, start];
    };
    const done = btn("mu-btn mu-btn-primary", L.done);
    done.addEventListener("click", () => start && finish(start + "/" + (end || start)));
    function update() {
      const [from, to] = span();
      a.set(L.start, from ? shortDay(locale, from) : "—");
      b.set(L.end, to && (end || hover) ? shortDay(locale, to) : "—");
      done.disabled = !start;
      cal.paint();
    }
    const cal = calendar(opts, L, locale, {
      selected: start, count: 2,
      describe(day) {
        const [from, to] = span();
        if (!from) return {};
        const cls = [day === from && "is-start", day === to && "is-end", day > from && day < to && "is-between", from === to && day === from && "is-single"].filter(Boolean).join(" ");
        return { pressed: day === from || day === to, cls };
      },
      onSelect(day) {
        if (!start || end) { start = day; end = ""; }
        else if (day < start) { end = start; start = day; }
        else end = day;
        hover = null;
        cal.show(parseDate(day), true);
        update();
      },
      onPreview(day) { if (start && !end && day !== hover) { hover = day; update(); } },
    });
    panel.muBack = cal.back;
    const today = new Date();
    const presets = [
      [L.next7, today, addDays(today, 6)], [L.last7, addDays(today, -6), today], [L.last30, addDays(today, -29), today],
      [L.thisMonth, new Date(today.getFullYear(), today.getMonth(), 1), new Date(today.getFullYear(), today.getMonth() + 1, 0)],
    ];
    panel.append(hero(ends), quick(presets.map(([text, from, to]) => [text, () => { start = iso(from); end = iso(to); hover = null; cal.show(from); update(); }, inLimits(opts, iso(from)) && inLimits(opts, iso(to))])), cal.el);
    const actions = actionRow(opts.allowClear ? [["mu-btn-ghost", L.clear, () => finish(null)]] : []);
    actions.append(done);
    panel.append(actions);
    update();
    close = mount(panel, opts, locale);
    if (!close) return { close() {} };
    cal.focus();
    return { close };
  }

  // Picker field text. 12-hour times always read AM or PM, in every language.
  function formatPickerValue(kind, value, locale) {
    if (!value) return "";
    const tag = locale || configured.locale || navigator.language || "en-US";
    try {
      if (kind === "daterange") {
        const [from, to] = String(value).split("/").map(parseDate);
        return new Intl.DateTimeFormat(tag, { dateStyle: "medium" }).formatRange(from, to || from);
      }
      if (active() && (kind === "time" || kind === "datetime")) {
        const date = kind === "time" ? new Date(2026, 0, 1) : parseDate(value);
        const [h, m] = (kind === "time" ? value : value.slice(11)).split(":").map(Number);
        date.setHours(h || 0, m || 0);
        return new Intl.DateTimeFormat(tag, kind === "time" ? { timeStyle: "short" } : { dateStyle: "medium", timeStyle: "short" })
          .formatToParts(date).map((p) => (p.type === "dayPeriod" ? (date.getHours() < 12 ? "AM" : "PM") : p.value)).join("");
      }
    } catch (e) {}
    return base.formatPickerValue(kind, value, locale || configured.locale);
  }
  function refreshFields() {
    document.querySelectorAll(".mu-picker-field[data-mu-picker]").forEach((field) => {
      const text = field.querySelector(".mu-picker-value");
      if (text) text.textContent = formatPickerValue(field.dataset.muPicker, field.dataset.value, field.dataset.locale);
    });
  }

  // ------------------------------------------------------------- loaders
  function fillLoader(node) {
    const bars = node.classList.contains("is-wave") ? 5 : node.classList.contains("is-dots") ? 3 : 0;
    if (!bars || node.querySelector("i")) return;
    for (let i = 0; i < bars; i++) node.append(document.createElement("i"));
  }
  function loader({ look = "comet", size = "", label } = {}) {
    const node = el("span", "mu-loader is-" + look + (size ? " is-" + size : ""), null, { role: "status", "aria-label": label || say("loading") });
    fillLoader(node);
    return node;
  }
  function busy(button, on = true) {
    if (on) button.setAttribute("aria-busy", "true"); else button.removeAttribute("aria-busy");
  }

  // ------------------------------------------------------------- gliding highlight for segmented controls and tabs
  function glide(node) {
    const on = ':scope > :is([aria-pressed="true"], [aria-selected="true"], .is-active)';
    let last = "";
    function sync() {
      const active = node.querySelectorAll(on);
      // Groups where several can be on keep each button's own highlight.
      const one = active.length === 1 && active[0].offsetWidth ? active[0] : null;
      const box = one ? [one.offsetLeft, one.offsetTop, one.offsetWidth, one.offsetHeight] : null;
      if (String(box) === last) return;
      const first = !last;
      last = String(box);
      if (box) ["x", "y", "w", "h"].forEach((k, i) => node.style.setProperty("--mu-thumb-" + k, box[i] + "px"));
      node.classList.toggle("has-thumb", !!box);
      node.classList.toggle("is-gliding", !!box && !first);
    }
    const sizes = new ResizeObserver(sync);
    const watch = () => { sizes.disconnect(); sizes.observe(node); [...node.children].forEach((c) => sizes.observe(c)); sync(); };
    new MutationObserver((records) => (records.some((r) => r.type === "childList" && r.target === node) ? watch() : sync()))
      .observe(node, { subtree: true, childList: true, attributes: true, attributeFilter: ["aria-pressed", "aria-selected", "class", "data-mu-version"] });
    watch();
  }

  // ------------------------------------------------------------- dock
  function dock(node) {
    const items = () => node.querySelectorAll(".mu-dock-item");
    const calm = matchMedia("(prefers-reduced-motion: reduce)");
    node.addEventListener("pointermove", (e) => {
      if (e.pointerType !== "mouse" || calm.matches) return;
      const left = node.getBoundingClientRect().left;
      items().forEach((item) => {
        const center = left + item.offsetLeft + item.offsetWidth / 2 - (item.offsetParent === node ? 0 : node.offsetLeft);
        const near = Math.max(0, 1 - Math.abs(e.clientX - center) / 150);
        item.style.setProperty("--mu-dock-scale", (1 + 0.32 * near * near).toFixed(3));
      });
    });
    node.addEventListener("pointerleave", () => items().forEach((item) => item.style.removeProperty("--mu-dock-scale")));
  }

  // ------------------------------------------------------------- carousel
  function carousel(node) {
    const track = node.querySelector(".mu-carousel-track");
    if (!track) return;
    const slides = [...track.children];
    if (!node.hasAttribute("role")) node.setAttribute("role", "region");
    track.tabIndex = 0;
    track.setAttribute("role", "group");
    if (node.getAttribute("aria-label")) track.setAttribute("aria-label", node.getAttribute("aria-label"));
    const label = (i) => say("slideOf", { n: i + 1, total: slides.length });
    slides.forEach((s, i) => { if (!s.hasAttribute("role")) s.setAttribute("role", "group"); if (!s.hasAttribute("aria-label")) s.setAttribute("aria-label", label(i)); });
    const bar = el("div", "mu-carousel-bar"), dots = el("div", "mu-carousel-dots");
    const prev = btn("mu-icon-btn mu-icon-btn-soft", icon("arrow_back"), { "aria-label": say("prevSlide") });
    const next = btn("mu-icon-btn mu-icon-btn-soft", icon("arrow_forward"), { "aria-label": say("nextSlide") });
    slides.forEach((s, i) => { const d = btn("", "", { "aria-label": label(i) }); d.addEventListener("click", () => go(i)); dots.append(d); });
    bar.append(prev, dots, next);
    node.append(bar);
    let current = -1;
    const offset = (s) => { const a = s.getBoundingClientRect(), b = track.getBoundingClientRect(); return isRtl(track) ? a.right - b.right : a.left - b.left; };
    function go(i) {
      track.scrollBy({ left: offset(slides[clamp(i, 0, slides.length - 1)]), behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
    }
    function sync() {
      const room = track.scrollWidth - track.clientWidth, at = Math.abs(track.scrollLeft);
      let best = 0;
      slides.forEach((s, i) => { if (Math.abs(offset(s)) < Math.abs(offset(slides[best])) - 1) best = i; });
      if (room > 2 && at >= room - 2) best = slides.length - 1;
      prev.disabled = at <= 2;
      next.disabled = at >= room - 2;
      if (best === current) return;
      const before = current;
      current = best;
      [...dots.children].forEach((d, i) => (i === best ? d.setAttribute("aria-current", "true") : d.removeAttribute("aria-current")));
      if (before >= 0) emit(node, "mu-slide", { index: best });
    }
    prev.addEventListener("click", () => go(current - 1));
    next.addEventListener("click", () => go(current + 1));
    let queued = 0;
    track.addEventListener("scroll", () => { queued ||= requestAnimationFrame(() => { queued = 0; sync(); }); }, { passive: true });
    new ResizeObserver(sync).observe(track);
  }

  // ------------------------------------------------------------- code input
  // The count uses the same length as maxlength, so it reaches the limit exactly when typing stops.
  function limitField(node) {
    const input = node.querySelector("textarea[maxlength], input[maxlength]");
    if (!input) return;
    let count = node.querySelector(".mu-limit-count");
    if (!count) { count = el("span", "mu-limit-count"); node.append(count); }
    count.setAttribute("aria-hidden", "true");
    let timer = 0;
    function sync() {
      const text = input.value.length + " / " + input.maxLength;
      if (count.textContent !== text) count.textContent = text;
    }
    input.addEventListener("input", () => {
      sync();
      // Screen readers hear the count after a pause in typing, not on every key.
      clearTimeout(timer);
      timer = setTimeout(() => announce(say("slideOf", { n: input.value.length, total: input.maxLength })), 1000);
    });
    input.addEventListener("change", sync);
    input.addEventListener("focus", sync);
    input.form?.addEventListener("reset", () => setTimeout(sync));
    new MutationObserver(sync).observe(input, { attributes: true, attributeFilter: ["maxlength"] });
    sync();
  }

  function codeInput(node) {
    const length = Number(node.dataset.length) || 6, text = node.dataset.mode === "text";
    const gap = Number(node.dataset.gap) || 0;
    let input = node.querySelector("input");
    if (!input) { input = el("input", "", null, { type: "text" }); node.append(input); }
    if (node.dataset.name) input.name = node.dataset.name;
    input.setAttribute("autocomplete", "one-time-code");
    input.setAttribute("inputmode", text ? "text" : "numeric");
    input.spellcheck = false;
    if (!input.hasAttribute("aria-label") && !input.hasAttribute("aria-labelledby")) input.setAttribute("aria-label", node.getAttribute("aria-label") || say("code"));
    node.removeAttribute("aria-label");
    const cells = Array.from({ length }, () => el("span", "mu-code-cell", "", { "aria-hidden": "true" }));
    cells.forEach((cell, i) => { if (gap && i && i % gap === 0) node.append(el("span", "mu-code-gap")); node.append(cell); });
    node.style.setProperty("--mu-code-length", length);
    let last = "";
    function sync(notify) {
      const value = input.value.normalize("NFKC").replace(text ? /[^\p{L}\p{N}]/gu : /\D/g, "").slice(0, length);
      if (value !== input.value) input.value = value;
      cells.forEach((cell, i) => {
        cell.textContent = value[i] || "";
        cell.classList.toggle("is-filled", i < value.length);
        cell.classList.toggle("is-next", i === Math.min(value.length, length - 1));
      });
      if (notify && value !== last) { node.classList.remove("is-invalid", "is-valid"); input.removeAttribute("aria-invalid"); if (value.length === length) emit(node, "mu-complete", { value }); }
      last = value;
    }
    const toEnd = () => input.setSelectionRange(input.value.length, input.value.length);
    input.addEventListener("input", () => sync(true));
    input.addEventListener("focus", () => requestAnimationFrame(toEnd));
    input.addEventListener("click", toEnd);
    input.addEventListener("keydown", (e) => { if (/^(Arrow|Home$)/.test(e.key)) e.preventDefault(); });
    input.form?.addEventListener("reset", () => setTimeout(sync));
    sync();
  }

  // ------------------------------------------------------------- dragging, shared
  function drag(handle, { start, move, end }) {
    handle.addEventListener("pointerdown", (e) => {
      if (e.button || start?.(e) === false) return;
      const id = e.pointerId, control = new AbortController(), signal = control.signal;
      try { handle.setPointerCapture(id); } catch (err) {}
      handle.addEventListener("pointermove", (ev) => { if (ev.pointerId === id) move(ev); }, { signal });
      const stop = (ev) => { if (ev.pointerId !== id) return; control.abort(); end?.(ev, ev.type === "pointercancel"); };
      handle.addEventListener("pointerup", stop, { signal });
      handle.addEventListener("pointercancel", stop, { signal });
    });
  }

  // ------------------------------------------------------------- two-thumb range
  function rangePair(node) {
    const min = Number(node.dataset.min ?? 0), max = Number(node.dataset.max ?? 100), step = Number(node.dataset.step) || 1;
    const digits = (String(step).split(".")[1] || "").length;
    const snap = (v) => +clamp(min + Math.round((v - min) / step) * step, min, max).toFixed(digits);
    const values = { low: snap(Number(node.dataset.low ?? min)), high: snap(Number(node.dataset.high ?? max)) };
    const text = (v) => (node.dataset.prefix || "") + new Intl.NumberFormat(pageLocale()).format(v) + (node.dataset.suffix || "");
    const row = el("div", "mu-range-pair-values", null, { "aria-hidden": "true" }), lowText = el("span"), highText = el("span");
    row.append(lowText, highText);
    const track = el("div", "mu-range-pair-track"), fill = el("span", "mu-range-pair-fill");
    const name = node.getAttribute("aria-label");
    const thumb = (key, word) => el("span", "mu-range-pair-thumb", null, { role: "slider", tabindex: "0", "data-thumb": key, "aria-label": (name ? name + ", " : "") + say(word) });
    const thumbs = { low: thumb("low", "min"), high: thumb("high", "max") };
    node.setAttribute("role", "group");
    track.append(fill, thumbs.low, thumbs.high);
    node.append(row, track);
    const percent = (v) => ((v - min) / (max - min || 1)) * 100 + "%";
    function paint() {
      track.style.setProperty("--mu-low", percent(values.low));
      track.style.setProperty("--mu-high", percent(values.high));
      lowText.textContent = text(values.low);
      highText.textContent = text(values.high);
      for (const key of ["low", "high"]) {
        const t = thumbs[key];
        t.style.insetInlineStart = percent(values[key]);
        t.setAttribute("aria-valuemin", key === "low" ? min : values.low);
        t.setAttribute("aria-valuemax", key === "low" ? values.high : max);
        t.setAttribute("aria-valuenow", values[key]);
        t.setAttribute("aria-valuetext", text(values[key]));
        node.dataset[key] = values[key];
      }
    }
    function set(key, v) {
      const value = snap(v), next = key === "low" ? Math.min(value, values.high) : Math.max(value, values.low);
      if (next === values[key]) return;
      values[key] = next;
      paint();
      emit(node, "mu-input", { ...values });
    }
    const at = (e) => { const r = track.getBoundingClientRect(), f = (e.clientX - r.left) / r.width; return min + clamp(isRtl(track) ? 1 - f : f, 0, 1) * (max - min); };
    let key = "low", from = "";
    drag(track, {
      start(e) {
        const v = at(e), a = Math.abs(v - values.low), b = Math.abs(v - values.high);
        from = values.low + "/" + values.high;
        key = a === b ? (v > values.high ? "high" : v < values.low ? "low" : e.target.dataset.thumb || (values.high >= max ? "low" : "high")) : a < b ? "low" : "high";
        e.preventDefault();
        thumbs[key].focus({ preventScroll: true });
        set(key, v);
      },
      move: (e) => set(key, at(e)),
      end() { if (from !== values.low + "/" + values.high) emit(node, "mu-change", { ...values }); },
    });
    track.addEventListener("keydown", (e) => {
      const k = e.target.dataset.thumb;
      if (!k) return;
      const rtl = isRtl(track) ? -1 : 1, big = Math.max(step, (max - min) / 10);
      const by = { ArrowRight: step * rtl, ArrowLeft: -step * rtl, ArrowUp: step, ArrowDown: -step, PageUp: big, PageDown: -big }[e.key];
      const before = values[k];
      if (by) set(k, values[k] + by);
      else if (e.key === "Home") set(k, min);
      else if (e.key === "End") set(k, max);
      else return;
      e.preventDefault();
      if (before !== values[k]) emit(node, "mu-change", { ...values });
    });
    paint();
  }

  // ------------------------------------------------------------- activity rings
  function rings(node) {
    const items = [...node.querySelectorAll("[data-value]")].map((n, i) => ({
      value: Number(n.dataset.value) || 0, label: n.dataset.label || n.textContent.trim(), text: n.dataset.text,
      color: n.style.getPropertyValue("--mu-ring-color").trim() || ["#8f5cff", "#f0569f", "#18a99a", "#e58a1f"][i % 4],
    }));
    const shown = (it) => it.text || new Intl.NumberFormat(pageLocale(), { style: "percent" }).format(it.value / 100);
    const ns = "http://www.w3.org/2000/svg", svg = document.createElementNS(ns, "svg"), legend = el("ul", "mu-rings-legend");
    svg.setAttribute("viewBox", "0 0 220 220");
    svg.setAttribute("aria-hidden", "true"); // the legend says the same in text
    const width = Math.min(24, 92 / Math.max(1, items.length) - 4);
    items.forEach((it, i) => {
      for (const cls of ["mu-rings-rail", "mu-rings-arc"]) {
        const c = document.createElementNS(ns, "circle");
        c.setAttribute("class", cls);
        c.setAttribute("cx", 110); c.setAttribute("cy", 110); c.setAttribute("r", 108 - width / 2 - i * (width + 4));
        c.setAttribute("stroke-width", width);
        c.setAttribute("pathLength", 100);
        c.style.setProperty("--mu-ring-color", it.color);
        if (cls === "mu-rings-arc") { if (it.value <= 0) continue; c.setAttribute("stroke-dasharray", clamp(it.value, 0, 100) + " 100"); }
        svg.append(c);
      }
      const li = el("li");
      li.style.setProperty("--mu-ring-color", it.color);
      li.append(el("strong", "", shown(it)), el("span", "", it.label));
      legend.append(li);
    });
    node.replaceChildren(svg, legend);
  }

  // ------------------------------------------------------------- board
  function board(node) {
    const cards = () => node.querySelectorAll(".mu-board-card");
    const columnName = (list) => list.closest(".mu-board-column").querySelector("[data-board-title], h3, h4")?.textContent.trim() || "";
    const count = () => node.querySelectorAll(".mu-board-column").forEach((c) => { const n = c.querySelector("[data-board-count]"); const text = new Intl.NumberFormat(pageLocale()).format(c.querySelectorAll(".mu-board-card").length); if (n && n.textContent !== text) n.textContent = text; }); // only real changes: the observer below calls this
    const position = (card) => [...card.parentElement.children].filter((c) => c.matches(".mu-board-card")).indexOf(card);
    function moved(card, from) {
      count();
      const list = card.parentElement, index = position(card);
      if (from.list === list && from.index === index) return;
      announce(say("moved", { column: columnName(list), n: index + 1 }));
      emit(card, "mu-move", { card, column: list.closest(".mu-board-column"), index });
    }
    function prepare() {
      cards().forEach((card) => {
        if (card.dataset.muReady) return;
        card.dataset.muReady = "1";
        card.tabIndex = 0;
        card.setAttribute("aria-keyshortcuts", "Alt+ArrowUp Alt+ArrowDown Alt+ArrowLeft Alt+ArrowRight");
        const grip = el("span", "mu-board-grip", null, { "aria-hidden": "true" });
        grip.append(icon("drag_indicator"));
        card.append(grip);
      });
      count();
    }
    node.addEventListener("keydown", (e) => {
      const card = e.target;
      if (!card.matches?.(".mu-board-card") || !e.altKey || !/^Arrow/.test(e.key)) return;
      e.preventDefault();
      const list = card.parentElement, from = { list, index: position(card) }, lists = [...node.querySelectorAll(".mu-board-list")];
      if (e.key === "ArrowUp") card.previousElementSibling?.before(card);
      else if (e.key === "ArrowDown") card.nextElementSibling?.after(card);
      else {
        const target = lists[lists.indexOf(list) + (e.key === "ArrowRight" ? 1 : -1) * (isRtl(node) ? -1 : 1)];
        if (!target) return;
        target.insertBefore(card, target.children[from.index] || null);
      }
      card.focus();
      card.scrollIntoView({ block: "nearest", inline: "nearest" });
      moved(card, from);
    });
    let state = null;
    drag(node, {
      start(e) {
        const card = e.target.closest?.(".mu-board-card");
        if (!card || e.target.closest("a, button, input") || (e.pointerType !== "mouse" && !e.target.closest(".mu-board-grip"))) return false;
        const r = card.getBoundingClientRect();
        state = { card, x: e.clientX, y: e.clientY, dx: e.clientX - r.left, dy: e.clientY - r.top, r, from: { list: card.parentElement, index: position(card) }, slot: null };
      },
      move(e) {
        const s = state;
        if (!s.slot) {
          if (Math.hypot(e.clientX - s.x, e.clientY - s.y) < 6) return;
          s.slot = el("div", "mu-board-slot");
          s.slot.style.height = s.r.height + "px";
          s.card.after(s.slot);
          s.card.classList.add("is-dragging");
          s.card.style.width = s.r.width + "px";
        }
        // A filter on a parent makes it the frame for fixed children, so measure and correct.
        s.card.style.left = s.card.style.top = "0px";
        s.card.style.rotate = "0deg";
        const zero = s.card.getBoundingClientRect();
        s.card.style.rotate = "";
        s.card.style.left = e.clientX - s.dx - zero.left + "px";
        s.card.style.top = e.clientY - s.dy - zero.top + "px";
        const column = document.elementFromPoint(e.clientX, e.clientY)?.closest(".mu-board-column");
        node.querySelectorAll(".mu-board-column").forEach((c) => c.classList.toggle("is-over", c === column));
        if (!column || !node.contains(column)) return;
        const list = column.querySelector(".mu-board-list");
        const before = [...list.children].find((c) => c !== s.card && c !== s.slot && e.clientY < c.getBoundingClientRect().top + c.offsetHeight / 2);
        if (before) before.before(s.slot); else list.append(s.slot);
      },
      end(e, cancelled) {
        const s = state;
        state = null;
        if (!s?.slot) return;
        if (cancelled) s.from.list.insertBefore(s.card, s.from.list.querySelectorAll(".mu-board-card:not(.is-dragging)")[s.from.index] || null);
        else s.slot.replaceWith(s.card);
        s.slot.remove();
        s.card.classList.remove("is-dragging");
        s.card.removeAttribute("style");
        node.querySelectorAll(".is-over").forEach((c) => c.classList.remove("is-over"));
        moved(s.card, s.from);
      },
    });
    new MutationObserver(prepare).observe(node, { childList: true, subtree: true });
    prepare();
  }

  // ------------------------------------------------------------- compare slider
  function compare(node) {
    const handle = el("span", "mu-compare-handle", null, { role: "slider", tabindex: "0", "aria-valuemin": 0, "aria-valuemax": 100, "aria-label": node.getAttribute("aria-label") || say("compare") });
    node.append(handle);
    let value = Number(node.dataset.value ?? 50);
    const set = (v) => { value = clamp(Math.round(v), 0, 100); node.style.setProperty("--mu-pos", value + "%"); handle.setAttribute("aria-valuenow", value); node.dataset.value = value; };
    const at = (e) => { const r = node.getBoundingClientRect(); return ((e.clientX - r.left) / r.width) * 100; };
    drag(node, { start(e) { if (e.target.closest("a, button")) return false; e.preventDefault(); handle.focus({ preventScroll: true }); set(at(e)); }, move: (e) => set(at(e)) });
    handle.addEventListener("keydown", (e) => {
      const by = { ArrowRight: 2, ArrowUp: 2, ArrowLeft: -2, ArrowDown: -2, PageUp: 10, PageDown: -10 }[e.key];
      if (by) set(value + by); else if (e.key === "Home") set(0); else if (e.key === "End") set(100); else return;
      e.preventDefault();
    });
    set(value);
  }

  // ------------------------------------------------------------- slide to confirm
  // Fires mu-confirm once. node.muReset() makes it usable again.
  function slideConfirm(node) {
    const label = node.dataset.label || node.textContent.trim(), done = node.dataset.done || label;
    const text = el("span", "mu-slide-confirm-text", label, { "aria-hidden": "true" }), fill = el("span", "mu-slide-confirm-fill");
    const mark = icon(node.dataset.icon || "arrow_forward");
    const knob = el("span", "mu-slide-confirm-knob", null, { role: "slider", tabindex: "0", "aria-label": label, "aria-valuemin": 0, "aria-valuemax": 100, "aria-valuenow": 0 });
    knob.append(mark);
    node.replaceChildren(fill, text, knob);
    let slid = 0, from = 0;
    const room = () => Math.max(1, node.clientWidth - 76);
    const set = (px) => { slid = clamp(px, 0, room()); node.style.setProperty("--mu-slid", slid + "px"); knob.setAttribute("aria-valuenow", Math.round((slid / room()) * 100)); };
    const isDone = () => node.classList.contains("is-done");
    function confirm() {
      if (isDone()) return;
      set(room());
      node.classList.add("is-done");
      text.textContent = done;
      mark.textContent = "check";
      knob.setAttribute("aria-disabled", "true");
      knob.setAttribute("aria-valuetext", done);
      announce(done);
      emit(node, "mu-confirm");
    }
    node.muReset = () => {
      node.classList.remove("is-done");
      text.textContent = label;
      mark.textContent = node.dataset.icon || "arrow_forward";
      knob.removeAttribute("aria-disabled");
      knob.removeAttribute("aria-valuetext");
      set(0);
    };
    drag(knob, {
      start(e) { if (isDone()) return false; from = e.clientX; node.classList.add("is-dragging"); },
      move: (e) => set((e.clientX - from) * (isRtl(node) ? -1 : 1)),
      end(e, cancelled) { node.classList.remove("is-dragging"); if (!cancelled && slid >= room() * 0.92) confirm(); else set(0); },
    });
    // Keyboard: ten presses of an arrow key, so one stray key never confirms.
    knob.addEventListener("keydown", (e) => {
      if (isDone()) return;
      const forward = isRtl(node) ? "ArrowLeft" : "ArrowRight", back = isRtl(node) ? "ArrowRight" : "ArrowLeft";
      if (e.key === forward || e.key === "ArrowUp") { set(slid + room() / 10); if (slid >= room() - 0.5) confirm(); }
      else if (e.key === back || e.key === "ArrowDown") set(slid - room() / 10);
      else if (e.key === "Home") set(0);
      else return;
      e.preventDefault();
    });
    knob.addEventListener("blur", () => { if (!isDone() && !node.classList.contains("is-dragging")) set(0); });
    new ResizeObserver(() => { if (isDone()) set(room()); }).observe(node);
  }

  // ------------------------------------------------------------- guided tour
  let stopTour = null;
  function tour(steps, opts = {}) {
    stopTour?.();
    const find = (s) => (typeof s.target === "string" ? document.querySelector(s.target) : s.target);
    const list = steps.filter((s) => find(s));
    if (!list.length) return { close() {}, next() {}, back() {} };
    const spot = el("div", "mu-tour-spot"), id = "muTour" + Math.random().toString(36).slice(2, 8);
    const card = el("div", "mu-tour-card", null, { role: "dialog", tabindex: "-1", "aria-labelledby": id, "aria-describedby": id + "t" });
    const returnTo = document.activeElement, control = new AbortController(), signal = control.signal;
    let at = 0;
    document.body.append(spot, card);
    function position() {
      const target = find(list[at]);
      if (!target) return;
      const r = target.getBoundingClientRect(), pad = 10;
      Object.assign(spot.style, { left: r.left - pad + "px", top: r.top - pad + "px", width: r.width + pad * 2 + "px", height: r.height + pad * 2 + "px" });
      const radius = parseFloat(getComputedStyle(target).borderTopLeftRadius) || 0;
      spot.style.borderRadius = Math.min(radius + pad, r.height / 2 + pad) + "px";
      place(card, target, 26);
    }
    function show() {
      const step = list[at], last = at === list.length - 1;
      const title = el("h2", "", step.title), text = el("p", "", step.text), row = el("div", "mu-tour-actions");
      title.id = id; text.id = id + "t";
      row.append(el("span", "mu-tour-count", say("slideOf", { n: at + 1, total: list.length })));
      const add = (cls, word, run) => { const b = btn("mu-btn " + cls, say(word)); b.addEventListener("click", run); row.append(b); };
      if (!last) add("mu-btn-ghost", "skip", () => close(false));
      if (at) add("", "back", back);
      add("mu-btn-primary", last ? "done" : "nextStep", next);
      card.replaceChildren(title, text, row);
      find(step).scrollIntoView({ block: "center", inline: "nearest", behavior: "instant" });
      position();
      card.focus({ preventScroll: true });
    }
    const next = () => { if (at === list.length - 1) return close(true); at++; show(); };
    const back = () => { if (at) { at--; show(); } };
    function close(finished) {
      if (signal.aborted) return;
      control.abort();
      stopTour = null;
      spot.remove();
      card.remove();
      returnTo?.isConnected && returnTo.focus?.({ preventScroll: true });
      opts.onEnd?.(!!finished);
    }
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(false); }
      else if (e.key === "Tab") {
        const items = [...card.querySelectorAll("button")], i = items.indexOf(document.activeElement);
        e.preventDefault();
        items[i < 0 ? (e.shiftKey ? items.length - 1 : 0) : (i + (e.shiftKey ? -1 : 1) + items.length) % items.length].focus();
      }
    }, { capture: true, signal });
    addEventListener("resize", position, { signal });
    addEventListener("scroll", position, { capture: true, passive: true, signal });
    stopTour = () => close(false);
    show();
    return { close: () => close(false), next, back };
  }

  // ------------------------------------------------------------- motion
  // Everything here plays on top of the finished page. Nothing is hidden first, so a page
  // without this script, or with reduced motion, simply shows its content.
  const still = matchMedia("(prefers-reduced-motion: reduce)");
  const lively = () => active() && !still.matches;
  const GLIDE = "cubic-bezier(0.16, 1, 0.3, 1)";
  const SPRING = "cubic-bezier(0.3, 1.45, 0.5, 1)";
  // Their children arrive one after another
  const LISTS = ".mu-tile-grid, .mu-pick-list, .mu-chip-grid, .mu-tags, .mu-swatches, .mu-avatar-group, .mu-btn-group, .mu-group, .mu-accordion, .mu-steps, .mu-timeline, .mu-tasks, .mu-comments, .mu-notifications, .mu-shortcuts, .mu-table > tbody, .mu-table-caption > tbody, .mu-plan-features, .mu-definition-grid, .mu-comparison-bars, .mu-heatmap ol, .mu-ranking, .mu-change-summary, .mu-version-comparison, .mu-timezone-lineup, .mu-system-health ul, .mu-upload-queue, .mu-reading-details, .mu-transcript, .mu-jump-list, .mu-directory-index ul, .mu-outline > ol, .mu-article-navigation, .mu-bento, .mu-feature-grid, .mu-site-checklist, .mu-storage-legend, .mu-rings-legend, .mu-gradient-swatches, [data-mu-stagger]";
  const SINGLES = ".mu-alert, .mu-stat, .mu-plan, .mu-media-card, .mu-empty, .mu-dropzone, .mu-file, .mu-action-card, .mu-heads-up, .mu-date-countdown, .mu-pull-quote, .mu-glossary-entry, .mu-fact-sheet, .mu-checklist-card, .mu-resource-link, .mu-read-only-notice, .mu-inline-error, .mu-connectivity, .mu-activity-strip, .mu-byline, .mu-annotated-code, .mu-demo-window, .mu-hero > *, .mu-split-feature > *, [data-mu-reveal]";
  const FILLS = ".mu-progress:not(.is-indeterminate) > span, .mu-meter > span, .mu-storage-bar, .mu-ring, .mu-rings-arc, .mu-sparkline polyline, .mu-steps li:not(:last-child), .mu-timeline li:not(:last-child)";
  const ENTRANCES = [LISTS, SINGLES, FILLS].join(",");
  // Dialogs never move, floating parts have their own entrance, and dragging measures the board and dock
  const FIXED = ".mu-modal, .mu-dialog, .mu-dialog-surface, .mu-menu, .mu-popover, .mu-picker, .mu-toast, .mu-tour-card, .mu-upload-tray, .mu-board, .mu-dock, [data-mu-no-motion]";
  const arrived = new WeakSet();

  function arrive(node, delay = 0) {
    if (!node.getClientRects().length) return;
    node.animate([{ opacity: 0, translate: "0 24px", scale: "0.96" }, { opacity: 1, translate: "0 0", scale: "1" }], { duration: 620, delay, easing: GLIDE, fill: "backwards" });
  }
  function fill(node) {
    const time = { duration: 1000, delay: 120, easing: GLIDE, fill: "backwards" };
    if (node.matches(".mu-ring")) {
      const value = parseFloat(getComputedStyle(node).getPropertyValue("--mu-value"));
      if (Number.isFinite(value)) node.animate({ "--mu-value": [0, value] }, time);
    } else if (node.matches(".mu-rings-arc")) {
      node.animate({ strokeDasharray: ["0 100", getComputedStyle(node).strokeDasharray] }, Object.assign(time, { duration: 1300 }));
    } else if (node.matches("polyline")) {
      const length = node.getTotalLength();
      node.animate({ strokeDasharray: [length + "px", length + "px"], strokeDashoffset: [length + "px", "0px"] }, Object.assign(time, { duration: 1400 }));
    } else if (node.matches("li")) {
      // The line that leads to the next step grows out of this one
      const list = node.parentElement, wait = Math.min(120 + [...list.children].indexOf(node) * 110, 900);
      node.animate({ scale: ["0", "1"] }, { duration: 500, delay: wait, easing: GLIDE, fill: "backwards", pseudoElement: list.matches(".mu-steps") ? "::after" : "::before" });
    } else {
      const from = isRtl(node) ? "inset(0 0 0 100% round 99px)" : "inset(0 100% 0 0 round 99px)";
      node.animate({ clipPath: [from, "inset(0 0 0 0 round 99px)"] }, time);
    }
  }
  function enter(node) {
    if (node.matches(FILLS)) return fill(node);
    if (node.matches(LISTS)) [...node.children].filter((c) => c.getClientRects().length).forEach((c, i) => arrive(c, Math.min(i * 45, 450)));
    // A single part inside a list already arrives with it
    else if (!node.parentElement?.matches(LISTS)) arrive(node);
  }
  const sight = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      sight.unobserve(entry.target);
      arrived.add(entry.target);
      if (lively()) enter(entry.target);
    }
  }, { rootMargin: "0px 0px -6% 0px" });
  function watchEntrances(node) {
    const add = (part) => { if (!arrived.has(part) && !part.closest(FIXED)) sight.observe(part); };
    if (node.matches(ENTRANCES)) add(node);
    node.querySelectorAll(ENTRANCES).forEach(add);
  }
  function added(records) {
    if (!lively()) return;
    const redrawn = new Set(records.filter((r) => r.removedNodes.length).map((r) => r.target));
    for (const r of records) {
      if (!r.addedNodes.length || redrawn.has(r.target) || !arrived.has(r.target) || !r.target.matches(LISTS)) continue;
      r.addedNodes.forEach((n) => { if (n.nodeType === 1 && !n.matches(".mu-ripple-layer, .mu-press-ring")) arrive(n); });
    }
  }
  function reveal(node = document.body) {
    if (!lively()) return;
    const parts = [...node.querySelectorAll(ENTRANCES)];
    if (node.matches(ENTRANCES)) parts.unshift(node);
    parts.forEach((part) => { if (!part.closest(FIXED) && part.getClientRects().length) enter(part); });
  }

  // Icons answer in their own way. The name of the symbol picks the gesture.
  const GESTURES = [
    [/^(refresh|sync|autorenew|cached|restart_alt|replay|undo|redo|history|update|rotate_)/, { rotate: ["0deg", "360deg"] }, 800],
    [/^(settings|tune|build|add|close|palette|explore|motion_|flare)/, { rotate: ["0deg", "90deg"] }, 500],
    [/^(notifications|alarm|call|phone|campaign|waving_hand|vibration)/, { rotate: ["0deg", "18deg", "-15deg", "10deg", "-6deg", "0deg"] }, 700],
    [/^(favorite|star|thumb_up|grade|celebration|verified|check|task_alt|done)/, { scale: ["1", "0.8", "1.3", "1"] }, 550],
    [/^(arrow_forward|arrow_right|chevron_right|navigate_next|send|logout|login|forward|east|play_arrow|skip_next|redo)/, { translate: ["0 0", "6px 0", "-2px 0", "0 0"] }, 550],
    [/^(arrow_back|arrow_left|chevron_left|navigate_before|reply|west|skip_previous)/, { translate: ["0 0", "-6px 0", "2px 0", "0 0"] }, 550],
    [/^(download|file_download|save|archive|arrow_downward|move_to_inbox|south)/, { translate: ["0 0", "0 6px", "0 -2px", "0 0"] }, 550],
    [/^(upload|publish|cloud_upload|share|ios_share|arrow_upward|open_in_new|arrow_outward|north|drive_folder_upload|rocket)/, { translate: ["0 0", "0 -6px", "0 2px", "0 0"] }, 550],
    [/^(delete|warning|error|lock|block|report|dangerous|cloud_off|wifi_off)/, { rotate: ["0deg", "-10deg", "10deg", "-6deg", "0deg"] }, 450],
    [/^(edit|draw|brush|ink_|content_copy|content_cut|bolt|lightbulb|mail|drafts|folder|description)/, { rotate: ["0deg", "-14deg", "4deg", "0deg"] }, 550],
  ];
  const POP = { scale: ["1", "1.2", "1"] };
  // Chevrons that open something already turn on their own
  const QUIET = /^(expand_|unfold_|arrow_drop_|progress_activity|more_)/;
  const HOSTS = ".mu-btn, .mu-icon-btn, .mu-capsule-btn, .mu-nav-item, .mu-mini-sidebar-item, .mu-menu-item, .mu-palette-item, .mu-tile, .mu-option-tile, .mu-action-card, .mu-chip, .mu-segmented button, .mu-tabs button, .mu-tabs a, .mu-picker-field, .mu-search, .mu-stat, .mu-pick, .mu-notification, .mu-alert, .mu-dropzone, .mu-resource-link, .mu-article-navigation a, .mu-jump-list a, .mu-feature, .mu-bento-item, .mu-timeline li, .mu-statusbar-item, .mu-toolrail > button, .mu-bottombar > button, .mu-change-summary > div, .mu-file-row, .mu-toolbar-field, .mu-site-nav a";
  function gesture(host) {
    if (host.matches(':disabled, [aria-disabled="true"], [aria-busy="true"]') || host.closest("[data-mu-no-motion]")) return;
    const icon = host.querySelector(".mu-icon");
    const name = icon?.textContent.trim();
    if (!name || QUIET.test(name) || icon.getAnimations().some((a) => a.id === "mu-gesture")) return;
    const [, frames, duration] = GESTURES.find(([re]) => re.test(name)) || [null, POP, 420];
    icon.animate(frames, { id: "mu-gesture", duration, easing: frames === POP ? SPRING : "ease-in-out" });
  }
  document.addEventListener("pointerover", (e) => {
    if (e.pointerType !== "mouse" || !lively()) return;
    const host = e.target.closest?.(HOSTS);
    if (host && !host.contains(e.relatedTarget)) gesture(host);
  }, { passive: true });
  document.addEventListener("pointerdown", (e) => {
    if (e.pointerType === "mouse" || !lively()) return;
    const host = e.target.closest?.(HOSTS);
    if (host) gesture(host);
  }, { passive: true });

  // The light under the pointer; the stylesheet decides which cards show it
  const LIT = ".mu-stat, .mu-plan, .mu-bento-item, .mu-feature, .mu-scoped-search, .mu-address-fields, .mu-unit-field, .mu-price-range, .mu-suggestion-field, .mu-limit-field, .mu-disclosure-fieldset, .mu-question-group, .mu-identifier-field, .mu-file-input, .mu-definition-grid > div, .mu-comparison-bars, .mu-heatmap, .mu-sparkline, .mu-usage-gauge, .mu-ranking, .mu-timezone-lineup > div, .mu-table-caption, .mu-system-health, .mu-upload-queue, .mu-password-strength, .mu-activity-strip, .mu-read-only-notice, .mu-partial-results, .mu-jump-list, .mu-directory-index, .mu-outline, .mu-resource-link, .mu-mega-menu, .mu-related-footer, .mu-article-navigation a, .mu-tree-browser, .mu-glossary-entry, .mu-fact-sheet, .mu-footnote, .mu-annotated-code, .mu-term-definition, .mu-transcript, .mu-checklist-card";
  let lightFrame = 0, lightAt = null;
  document.addEventListener("pointermove", (e) => {
    if (e.pointerType !== "mouse" || !active()) return;
    lightAt = e;
    if (lightFrame) return;
    lightFrame = requestAnimationFrame(() => {
      lightFrame = 0;
      const card = lightAt.target.closest?.(LIT);
      if (!card) return;
      const r = card.getBoundingClientRect();
      card.style.setProperty("--mu-lx", (lightAt.clientX - r.left).toFixed(0) + "px");
      card.style.setProperty("--mu-ly", (lightAt.clientY - r.top).toFixed(0) + "px");
    });
  }, { passive: true });

  // ------------------------------------------------------------- start
  const PARTS = { "mu-segmented": glide, "mu-tabs": glide, "mu-dock": dock, "mu-carousel": carousel, "mu-code-input": codeInput, "mu-limit-field": limitField, "mu-range-pair": rangePair, "mu-rings": rings, "mu-board": board, "mu-compare": compare, "mu-slide-confirm": slideConfirm, "mu-loader": fillLoader };
  const SELECTOR = Object.keys(PARTS).map((c) => "." + c).join(",");
  const ready = new WeakSet();
  function build(node) {
    if (ready.has(node)) return;
    ready.add(node);
    for (const cls in PARTS) if (node.classList.contains(cls)) PARTS[cls](node);
  }
  function scan(node) {
    if (node.nodeType !== 1) return;
    if (node.matches(SELECTOR)) build(node);
    node.querySelectorAll(SELECTOR).forEach(build);
    watchEntrances(node);
  }

  const extra = {
    layer: "4.5", pickDate, pickTime, pickDateTime, pickDateRange, formatPickerValue, loader, busy, tour, reveal,
    pickColor(opts) { closePanel(); return base.pickColor(opts); },
    closePicker() { closePanel(true); base.closePicker(); },
    setPickerLabels(labels, locale) {
      configured.labels = Object.assign({}, labels);
      if (locale) configured.locale = locale;
      base.setPickerLabels(labels, locale);
      refreshFields();
    },
  };
  // The v4 object is frozen and has a live getter, so copy its descriptors instead of its values.
  const merged = {};
  for (const [name, descriptor] of Object.entries(Object.getOwnPropertyDescriptors(base))) if (!(name in extra)) Object.defineProperty(merged, name, descriptor);
  Object.assign(merged, extra);
  window.MunetiosUI = Object.freeze(merged);

  const start = () => { scan(document.body); refreshFields(); };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start, { once: true }); else start();
  new MutationObserver((records) => { added(records); records.forEach((r) => r.addedNodes.forEach(scan)); }).observe(root, { childList: true, subtree: true });
  new MutationObserver(refreshFields).observe(root, { attributes: true, attributeFilter: ["data-mu-version", "lang"] });
})();
