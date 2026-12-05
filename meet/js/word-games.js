import { t, currentLocale, formatDuration } from "./i18n.js";
import { el, button, dialog, field, select, switchControl, settingRow, toast } from "./ui.js";

export const isWordGame = type => type === "wordhunt" || type === "anagrams";

export function configureWordGame(type, iconName, start) {
  const hunt = type === "wordhunt";
  let durationSeconds = 300;
  let boardSize = 4;
  let allowOthers = true;
  const duration = select(t("duration"), [60, 300, 600, 1800, 3600].map(seconds => ({
    value: seconds, label: t("wordGameMinutes", { count: seconds / 60 }),
  })), durationSeconds, value => { durationSeconds = Number(value); });
  const letters = el("input", {
    type: "text", class: "mu-input", autocomplete: "off", spellcheck: "false", dir: "ltr",
    maxlength: hunt ? undefined : "12",
    placeholder: t(hunt ? "wordGameBoardHint" : "wordGameSeedHint", { count: 16 }),
  });
  const sizes = hunt && select(t("wordGameBoardSize"), [4, 5, 6, 7].map(size => ({
    value: size, label: `${size} × ${size}`,
  })), boardSize, value => {
    boardSize = Number(value);
    letters.placeholder = t("wordGameBoardHint", { count: boardSize ** 2 });
  });
  const customWords = hunt && el("textarea", { class: "mu-textarea", dir: "ltr", spellcheck: "false", placeholder: t("wordGameCustomHint") });
  const startButton = button(t("start"), async () => {
    const value = letters.value.trim();
    const board = value.replace(/\s+/g, "");
    const wordList = hunt ? customWords.value.trim() : "";
    if (value && (hunt ? !/^[a-z]+$/i.test(board) || board.length !== boardSize ** 2 : !/^[a-z]{2,12}$/i.test(value))) {
      toast(t(hunt ? "wordGameBoardHint" : "wordGameSeedHint", { count: boardSize ** 2 }), "error");
      letters.focus();
      return;
    }
    if (wordList.split(/[\s,;]+/).filter(Boolean).some(word => !/^[a-z]{2,49}$/i.test(word))) {
      toast(t("wordGameCustomInvalid"), "error");
      customWords.focus();
      return;
    }
    startButton.disabled = true;
    const puzzle = hunt ? { boardSize, customBoard: board, customWords: wordList } : { creatorWord: value };
    if (await start({ durationSeconds, allowOthers, ...puzzle })) d.close();
    else startButton.disabled = false;
  }, { primary: true, iconName: "play_arrow" });
  const d = dialog({
    title: t("activity_" + type), iconName, content: [
      el("p", { class: "mu-muted", text: t("wordGameEnglish") }),
      field(t("duration"), duration),
      hunt && field(t("wordGameBoardSize"), sizes),
      field(t(hunt ? "wordGameCustomBoard" : "wordGameSeed"), letters),
      hunt && field(t("wordGameCustomDictionary"), customWords),
      settingRow(t("wordGameAllowOthers"), null, switchControl(t("wordGameAllowOthers"), allowOthers, value => { allowOthers = value; })),
    ],
    actions: [button(t("cancel"), () => d.close()), startButton],
  });
}

function playerWords(words) {
  if (!words.length) return el("p", { class: "mu-muted", text: t("wordGameNoWords") });
  const sorted = [...words].sort((a, b) => b.word.length - a.word.length || a.word.localeCompare(b.word, "en"));
  return el("ul", { class: "meet-word-list" }, sorted.map(({ word, score }) =>
    el("li", { class: "mu-badge" }, el("bdi", { lang: "en", dir: "ltr", text: word }), t("wordGamePoints", { score }))));
}

export function wordGameResults(view) {
  const results = view.results;
  const winners = results.filter(player => player.score === results[0].score);
  const names = new Intl.ListFormat(currentLocale()).format(winners.map(player => player.name));
  const answers = el("details", { class: "mu-card meet-word-results-card" },
    el("summary", { text: t("wordGameAllWords") }));
  answers.addEventListener("toggle", () => {
    if (!answers.open || answers.children.length > 1) return;
    answers.append(el("ul", { class: "meet-word-list", lang: "en", dir: "ltr" },
      view.allWords.map(word => el("li", { class: "mu-badge", text: word }))));
    if (!view.allWords.length) answers.append(el("p", { class: "mu-muted", text: t("wordGameNoWords") }));
  });
  return el("section", { class: "meet-word-results" },
    el("h4", { text: t("wordGameResults") }),
    el("p", { text: t(winners.length > 1 ? "wordGameTie" : "wordGameWinner", { names }) }),
    results.map(player => el("details", { class: "mu-card meet-word-results-card" },
      el("summary", {}, el("bdi", { text: player.name }), " · ", t("wordGamePoints", { score: player.score })),
      playerWords(player.words))),
    answers);
}

function huntControls(view, send) {
  let path = [];
  let pointer = null;
  const word = el("output", { class: "meet-word-selection", lang: "en", dir: "ltr" });
  const board = el("div", { class: "meet-word-tiles", dir: "ltr", role: "group",
    "aria-label": t("activity_wordhunt"), style: { "--meet-word-columns": view.boardSize } });
  const tiles = view.board.map((letter, index) => el("button", {
    class: "mu-chip", type: "button", text: letter, "aria-pressed": "false",
    dataset: { tile: String(index) },
    onclick: event => { if (event.detail === 0) choose(index); },
  }));
  const submit = button(t("wordGameSubmit"), () => void submitPath(), { primary: true });
  const clear = button(t("clear"), () => { path = []; render(); }, { ghost: true });
  board.append(...tiles);

  function render() {
    word.textContent = path.map(index => view.board[index]).join("");
    tiles.forEach((tile, index) => tile.setAttribute("aria-pressed", String(path.includes(index))));
    submit.disabled = tiles[0].disabled || path.length < 2;
    clear.disabled = tiles[0].disabled || !path.length;
  }
  function choose(index) {
    const last = path.at(-1);
    if (index === path.at(-2)) path.pop();
    else if (!path.includes(index) && (last === undefined ||
        (Math.abs(Math.floor(last / view.boardSize) - Math.floor(index / view.boardSize)) <= 1 &&
         Math.abs(last % view.boardSize - index % view.boardSize) <= 1))) path.push(index);
    render();
  }
  async function submitPath() {
    if (path.length < 2 || tiles[0].disabled) return;
    const submitted = path;
    path = [];
    render();
    await send({ path: submitted }, submitted.map(index => view.board[index]).join(""));
  }
  board.addEventListener("pointerdown", event => {
    const tile = event.target.closest("button");
    if (!tile || tile.disabled || pointer || !event.isPrimary || event.button !== 0) return;
    pointer = { id: event.pointerId, index: Number(tile.dataset.tile), x: event.clientX, y: event.clientY, dragging: false };
    tile.focus({ preventScroll: true });
    board.setPointerCapture(event.pointerId);
  });
  board.addEventListener("pointermove", event => {
    if (pointer?.id !== event.pointerId) return;
    if (!pointer.dragging) {
      if (Math.hypot(event.clientX - pointer.x, event.clientY - pointer.y) < 6) return;
      pointer.dragging = true;
      path = [pointer.index];
    }
    const tile = document.elementFromPoint(event.clientX, event.clientY)?.closest("button[data-tile]");
    if (tile?.parentElement === board) choose(Number(tile.dataset.tile));
  });
  board.addEventListener("pointerup", event => {
    if (pointer?.id !== event.pointerId) return;
    const { dragging, index } = pointer;
    pointer = null;
    if (dragging) void submitPath();
    else choose(index);
  });
  for (const name of ["pointercancel", "lostpointercapture"]) board.addEventListener(name, event => {
    if (pointer?.id !== event.pointerId) return;
    if (pointer.dragging) path = [];
    pointer = null;
    render();
  });
  return {
    node: el("div", { class: "meet-word-controls" }, el("p", { class: "mu-muted", text: t("wordGamePath") }),
      word, board, el("div", { class: "meet-word-actions" }, clear, submit)),
    setDisabled(disabled) {
      tiles.forEach(tile => { tile.disabled = disabled; });
      if (disabled && pointer) {
        if (board.hasPointerCapture(pointer.id)) board.releasePointerCapture(pointer.id);
        pointer = null;
        path = [];
      }
      render();
    },
  };
}

function anagramControls(view, send) {
  const input = el("input", { class: "mu-input", type: "text", dir: "ltr", maxlength: "12",
    autocomplete: "off", spellcheck: "false", autocapitalize: "off", placeholder: t("wordGamePlaceholder"), "aria-label": t("wordGameWord") });
  const submit = button(t("wordGameSubmit"), null, { type: "submit", primary: true });
  const letters = el("div", { class: "meet-word-letters", dir: "ltr", lang: "en", role: "group", "aria-label": t("wordGameLetters") },
    [...view.letters].map(letter => el("span", { class: "mu-chip", text: letter })));
  const form = el("form", { class: "meet-word-form", onsubmit: async event => {
    event.preventDefault();
    const word = input.value.trim();
    if (word.length < 2 || submit.disabled) return;
    input.value = "";
    await send({ word }, word.toUpperCase());
    if (!input.disabled) input.focus({ preventScroll: true });
  } }, input, submit);
  return {
    node: el("div", { class: "meet-word-controls" }, letters, form),
    setDisabled(disabled) { input.disabled = submit.disabled = disabled; },
  };
}

export function createWordGameView(activity, { play, join, refresh, active }) {
  let state = activity;
  let deadline = 0;
  let timer = null;
  let pending = false;
  let destroyed = false;
  let refreshing = false;
  let retryAt = 0;
  const clock = el("span", { class: "mu-badge", role: "timer", dir: "ltr", "aria-label": t("wordGameTimeLeft") });
  const feedback = el("p", { class: "meet-word-feedback", role: "status" });
  const score = el("section", { class: "meet-word-results" });
  const joinButton = button(t("joinActivity"), async () => {
    joinButton.disabled = true;
    try {
      const latest = await join();
      if (!destroyed) update(latest);
    } catch { /* Meet displays the join error. */ }
    finally { joinButton.disabled = false; }
  }, { primary: true });
  const locked = el("p", { class: "mu-muted", text: t("wordGameJoiningDisabled") });
  const game = (activity.type === "wordhunt" ? huntControls : anagramControls)(activity.view, send);
  const node = el("div", { class: "meet-word-game" },
    el("div", { class: "meet-word-game-bar" }, clock, el("span", { class: "mu-muted", text: t("wordGameDictionary", { count: activity.view.dictionarySize }) })),
    game.node, joinButton, locked, feedback, score);

  async function send(move, word) {
    if (pending || !state.joined || destroyed) return;
    pending = true;
    game.setDisabled(true);
    try {
      const response = await play(move);
      if (destroyed) return;
      update(response.activity);
      const status = response.attempt.status;
      feedback.dataset.status = status;
      const message = t({ accepted: "wordGameAccepted", duplicate: "wordGameDuplicate", invalid: "wordGameInvalid" }[status]);
      feedback.replaceChildren(el("bdi", { lang: "en", dir: "ltr", text: word }), " · ", message);
    } catch (error) {
      if (error.code === "closed") void getResults();
    } finally {
      pending = false;
      if (!destroyed) game.setDisabled(!state.joined || state.view.ended || performance.now() >= deadline);
    }
  }
  async function getResults() {
    if (refreshing || performance.now() < retryAt) return;
    refreshing = true;
    try {
      const latest = await refresh();
      if (!destroyed) update(latest);
    } catch { retryAt = performance.now() + 5000; }
    finally { refreshing = false; }
  }
  function tick() {
    if (!active()) { destroy(); return; }
    const remaining = Math.max(0, deadline - performance.now());
    clock.textContent = formatDuration(Math.ceil(remaining / 1000) * 1000);
    if (!remaining && !state.view.ended) {
      game.setDisabled(true);
      joinButton.disabled = true;
      void getResults();
    }
  }
  function update(next) {
    state = next;
    const view = state.view;
    deadline = performance.now() + Math.max(0, view.endsAt - view.serverNow);
    game.setDisabled(pending || !state.joined || view.ended);
    joinButton.hidden = state.joined || view.ended || !view.allowOthers;
    locked.hidden = state.joined || view.ended || view.allowOthers;
    if (view.ended) {
      clearInterval(timer);
      clock.textContent = "00:00";
      game.node.hidden = feedback.hidden = true;
      score.replaceChildren(wordGameResults(view));
    } else {
      score.replaceChildren(...(state.joined && view.player ? [
        el("h4", { text: t("wordGameFound") }),
        el("p", { text: t("wordGamePoints", { score: view.player.score }) }),
        playerWords(view.player.words),
      ] : []));
      tick();
    }
  }
  function destroy() {
    destroyed = true;
    clearInterval(timer);
  }
  return {
    node, update, destroy, ended: destroy,
    shown() {
      if (!state.view.ended && timer === null && !destroyed) timer = setInterval(tick, 250);
    },
  };
}
