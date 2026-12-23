/*!
 * SuperVidPlayer watch parties (svp-watch-party.js): watch a video together, in sync, with a chat.
 * Lives in the watch page's Party tab; the server side is supervidplayer-server/svp-watch-party.js.
 *
 *   Start      Watch party in More: pick the name others see, then share the link
 *   Join       a link with &party=CODE asks for your name and joins (signed in or not)
 *   Sync       play, pause, seek and speed are shared (the host decides whether everyone can control them);
 *              everyone follows the newest state, corrected when they drift more than a second
 *   Videos     opening another video while you control the party moves everyone to it
 *   Host       turn shared control on or off, make someone else host, remove people, end the party
 * Signed in or not, the party you're in is kept for this tab (session storage), so a reload rejoins it.
 * Chat times use AM/PM like the rest of the watch page. Strings: svp-vr-party-i18n.js (svpParty*).
 */
(() => {
  "use strict";
  if (window.SVPWatchParty) return;
  const ui = window.MunetiosExpressive;
  const API = "/api/supervidplayer/parties";
  const SESSION = "svp-party", NAME = "svp-party-name";
  const REACTIONS = ["❤️", "😂", "😮", "👏", "🔥", "😢"];
  const DRIFT = 1, SYNC_MS = 10000;
  const storage = () => window.SVPStorage;
  const readSession = () => { try { return JSON.parse(storage().session.getItem(SESSION)) || null; } catch { return null; } };
  const writeSession = value => value ? storage().session.setItem(SESSION, JSON.stringify(value)) : storage().session.removeItem(SESSION);
  const time = date => new Intl.DateTimeFormat(ui.locale, { hour: "numeric", minute: "2-digit", hour12: true }).format(date);
  const fullTime = date => new Intl.DateTimeFormat(ui.locale, { weekday: "long", year: "numeric", month: "long", day: "numeric", hour: "numeric", minute: "2-digit", hour12: true }).format(date);
  const errorKey = error => ({
    party_not_found: "svpPartyGone", party_video: "svpPartyVideoNotShareable", party_no_control: "svpPartyNoControl",
    party_host_only: "svpPartyHostOnly", party_member_unknown: "svpPartyRemoved", private: "svpPartyCantWatch", forbidden: "svpPartyCantWatch",
    followers_only: "svpPartyCantWatch", unsafe_video: "svpPartyCantWatch", not_found: "svpPartyCantWatch",
  })[error?.code] || "svpPartyFailed";
  let accountName = null;
  // Signed in: the account's name is suggested (signed out, the name used last time in this browser)
  const loadAccountName = () => accountName ||= fetch("/api/auth/session", { credentials: "same-origin", cache: "no-store" })
    .then(response => response.ok ? response.json() : null).then(data => data?.account?.displayName || "").catch(() => "");

  async function request(path, body, signal) {
    const response = await fetch(API + path, {
      method: body ? "POST" : "GET", signal, credentials: "same-origin", cache: "no-store",
      headers: body ? { "Content-Type": "application/json" } : {}, body: body ? JSON.stringify(body) : undefined,
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw Object.assign(new Error(data.error || "request"), { code: data.error || "request", status: response.status });
    return data;
  }

  function create({ section, tab, player, h, params, signal, selectTab, placeIndicator, onLeaveTab }) {
    const media = player.media;
    let video = null, party = null, me = null, events = null, offset = 0, applying = 0, sendTimer = 0, syncTimer = 0, connected = false;
    let lastState = null, settleUntil = 0;

    // ------------------------------------------------------------ panel
    const title = h("h2", { id: "svpPartyTitle", class: "svp-party-title", i18n: "svpParty" });
    const status = h("p", { class: "mu-muted svp-party-status", role: "status" });
    const link = h("input", { type: "text", class: "mu-input svp-party-link", readonly: true, dir: "ltr" });
    link.setAttribute("aria-label", ui.t("svpPartyLink"));
    const copy = h("button", { type: "button", class: "mx-btn mx-btn-tonal" }, [ui.icon("copy"), h("span", { i18n: "svpPartyCopy" })]);
    const share = h("button", { type: "button", class: "mx-icon-btn", label: "svpPartyShare", "data-tooltip": "", hidden: !navigator.share }, [ui.icon("share-2")]);
    const invite = h("div", { class: "svp-party-invite" }, [link, copy, share]);
    const members = h("ul", { class: "svp-party-members", "aria-labelledby": "svpPartyPeople" });
    const controlInput = h("input", { type: "checkbox" });
    const controlRow = h("label", { class: "svp-party-switch" }, [
      h("span", { class: "svp-party-switch-text" }, [h("span", { i18n: "svpPartyEveryoneControls" }), h("span", { class: "mu-muted", i18n: "svpPartyEveryoneControlsHelp" })]),
      h("span", { class: "mu-switch" }, [controlInput, h("span", { class: "mu-switch-track" })]),
    ]);
    const leave = h("button", { type: "button", class: "mx-btn mx-btn-tonal" }, [ui.icon("log-out"), h("span", { i18n: "svpPartyLeave" })]);
    const endButton = h("button", { type: "button", class: "mx-btn mx-btn-filled svp-party-end" }, [ui.icon("circle-x"), h("span", { i18n: "svpPartyEnd" })]);
    const reactions = h("div", { class: "svp-party-reactions", role: "group" });
    reactions.setAttribute("aria-label", ui.t("svpPartyReact"));
    for (const emoji of REACTIONS) {
      const button = h("button", { type: "button", class: "mx-icon-btn svp-party-reaction", text: emoji });
      button.setAttribute("aria-label", ui.t("svpPartyReactWith", { emoji }));
      button.addEventListener("click", () => void act({ action: "react", reaction: emoji }));
      reactions.append(button);
    }
    const chat = h("ol", { class: "svp-chat-list svp-party-chat", tabindex: "0", "aria-labelledby": "svpPartyChatTitle", "aria-live": "polite" });
    const floats = h("div", { class: "svp-chat-floats", "aria-hidden": "true" });
    const emptyChat = h("p", { class: "mu-muted svp-party-chat-empty", i18n: "svpPartyChatEmpty" });
    const field = h("input", { type: "text", class: "mu-input svp-party-field", maxlength: "500", dir: "auto", autocomplete: "off" });
    field.setAttribute("aria-label", ui.t("svpPartyMessage"));
    field.setAttribute("placeholder", ui.t("svpPartyMessage"));
    const send = h("button", { type: "submit", class: "mx-icon-btn mx-icon-btn-filled", label: "svpPartySend", "data-tooltip": "" }, [ui.icon("send")]);
    const form = h("form", { class: "svp-party-form" }, [field, send]);
    const returnButton = h("button", { type: "button", class: "mx-btn mx-btn-filled", hidden: true }, [ui.icon("party-popper"), h("span", { i18n: "svpPartyReturn" })]);
    section.replaceChildren(
      h("div", { class: "svp-party-head" }, [title, status]),
      returnButton,
      h("div", { class: "svp-party-body" }, [
        invite,
        h("h3", { id: "svpPartyPeople", i18n: "svpPartyPeople" }), members,
        controlRow,
        h("div", { class: "svp-party-buttons" }, [leave, endButton]),
        h("h3", { id: "svpPartyChatTitle", i18n: "svpPartyChat" }),
        reactions,
        h("div", { class: "svp-chat-body" }, [chat, floats, emptyChat]),
        form,
      ]),
    );
    ui.translate(section); ui.enhance(section);
    const body = section.querySelector(".svp-party-body");

    function showTab(on) {
      if (tab.hidden !== !on) {
        tab.hidden = !on;
        requestAnimationFrame(placeIndicator);
      }
      if (!on && tab.getAttribute("aria-selected") === "true") onLeaveTab();
    }
    const partyLink = () => {
      const url = new URL("/supervidplayer/watch", location.origin);
      url.searchParams.set("v", party.videoId);
      url.searchParams.set("party", party.code);
      return url.href;
    };
    function paint() {
      if (!party) return;
      const people = party.members || [];
      const watching = people.filter(person => person.online).length;
      status.textContent = ui.t(watching === 1 ? "svpPartyWatchingOne" : "svpPartyWatching", { count: new Intl.NumberFormat(ui.locale).format(watching) }) + " · " +
        ui.t(party.everyoneControls ? "svpPartyEveryoneCan" : "svpPartyHostCan");
      link.value = partyLink();
      members.replaceChildren(...people.map(person => {
        const you = person.id === me?.id;
        const row = h("li", { class: "svp-party-member" + (person.online ? "" : " is-away") }, [
          h("span", { class: "mx-avatar", "aria-hidden": "true", text: (person.name || "?").trim().charAt(0).toUpperCase() }),
          h("span", { class: "svp-party-member-name" }, [
            h("bdi", { text: person.name }),
            person.host ? h("span", { class: "svp-chat-role" }, [h("span", { i18n: "svpPartyHost" })]) : null,
            you ? h("span", { class: "mu-muted", i18n: "svpPartyYou" }) : null,
            person.online ? null : h("span", { class: "mu-muted", i18n: "svpPartyAway" }),
          ]),
        ]);
        if (party.you?.host && !you) {
          const make = h("button", { type: "button", class: "mx-icon-btn", label: "svpPartyMakeHost", "data-tooltip": "" }, [ui.icon("crown")]);
          make.addEventListener("click", () => void act({ action: "host", memberId: person.id }));
          const remove = h("button", { type: "button", class: "mx-icon-btn", label: "svpPartyRemove", "data-tooltip": "" }, [ui.icon("user-x")]);
          remove.addEventListener("click", () => void act({ action: "remove", memberId: person.id }));
          row.append(h("span", { class: "svp-party-member-actions" }, [make, remove]));
        }
        return row;
      }));
      controlInput.checked = party.everyoneControls;
      controlRow.hidden = !party.you?.host;
      endButton.hidden = !party.you?.host;
      emptyChat.hidden = chat.children.length > 0;
      ui.translate(section); ui.enhance(members);
    }

    // ------------------------------------------------------------ chat
    function addMessage(message) {
      const date = new Date(message.at);
      const mine = message.memberId === me?.id;
      const item = h("li", { class: "svp-chat-message" + (mine ? " is-mine" : ""), "data-message-id": message.id }, [
        h("span", { class: "mx-avatar", "aria-hidden": "true", text: (message.name || "?").trim().charAt(0).toUpperCase() }),
        h("div", { class: "svp-chat-main" }, [
          h("div", { class: "svp-chat-head" }, [
            h("span", { class: "svp-chat-author" }, [h("bdi", { text: message.name })]),
            Number.isFinite(date.getTime()) ? h("time", { class: "svp-chat-time", datetime: date.toISOString(), "data-tooltip": fullTime(date), text: time(date) }) : null,
          ]),
          h("span", { class: "svp-chat-text", dir: "auto", text: message.text }),
        ]),
      ]);
      const stick = chat.scrollHeight - chat.scrollTop - chat.clientHeight < 48;
      chat.append(item);
      ui.enhance(item);
      if (stick) chat.scrollTop = chat.scrollHeight;
      emptyChat.hidden = true;
    }
    function float(reaction) {
      const motionOff = matchMedia("(prefers-reduced-motion: reduce)").matches || document.documentElement.hasAttribute("data-svp-reduce-motion");
      if (motionOff) return;
      const node = h("span", { class: "svp-chat-float", text: reaction });
      node.style.setProperty("--x", 10 + Math.random() * 75 + "%");
      floats.append(node);
      setTimeout(() => node.remove(), 2800);
      // On the video too
      const over = h("span", { class: "svp-party-float", text: reaction, "aria-hidden": "true" });
      over.style.setProperty("--x", 60 + Math.random() * 30 + "%");
      player.host.append(over);
      setTimeout(() => over.remove(), 2800);
    }

    // ------------------------------------------------------------ playback sync
    const projected = state => state.position + (state.playing ? Math.max(0, (Date.now() + offset - state.at) / 1000) * state.rate : 0);
    function apply(state, { force = false, settle = false } = {}) {
      if (!state || state.videoId && video && state.videoId !== String(video.id)) return;
      lastState = state;
      if (Number.isFinite(state.serverNow)) offset = state.serverNow - Date.now();
      // Not loaded yet: once it is
      if (media.readyState < 1) {
        media.addEventListener("loadedmetadata", () => { if (lastState === state) apply(state, { force: true, settle: true }); }, { once: true, signal });
        return;
      }
      applying = Date.now() + 800;
      // Just joined: the page's own autoplay and saved place mustn't move the party
      if (settle) settleUntil = Date.now() + 3000;
      if (state.rate && Math.abs(media.playbackRate - state.rate) > 0.001) player.setRate?.(state.rate, { quiet: true });
      const target = projected(state);
      if (force || Math.abs(media.currentTime - target) > DRIFT) player.seekTo(target);
      if (state.playing && media.paused) void Promise.resolve(player.play ? player.play() : media.play()).catch(() => {});
      if (!state.playing && !media.paused) media.pause();
    }
    const seekedAway = state => Boolean(state) && Math.abs(media.currentTime - projected(state)) > DRIFT;
    function canControl() { return Boolean(party?.you?.canControl); }
    function report(reason) {
      if (!party || !connected) return;
      // Right after the party's state is applied, the player's own events echo it: those aren't sent back. A seek to a
      // different place in that moment is this person's own, so it still is (a blocked autoplay must not pause everyone).
      if (Date.now() < applying && !(reason === "seek" && seekedAway(lastState))) return;
      if (Date.now() < settleUntil) { if (lastState) apply(lastState); return; }
      if (!canControl()) {
        // Not yours to control: back to the party's place
        if (lastState) { ui.toast(ui.t("svpPartyNoControl"), { icon: "lock" }); apply(lastState, { force: true }); }
        return;
      }
      clearTimeout(sendTimer);
      sendTimer = setTimeout(() => void act({ action: "state", playing: !media.paused, position: media.currentTime, rate: media.playbackRate, reason }, { quiet: true }), 120);
    }
    const mediaEvents = new AbortController();
    for (const [type, reason] of [["play", "play"], ["pause", "pause"], ["seeked", "seek"], ["ratechange", "rate"]]) {
      media.addEventListener(type, () => { if (!media.ended) report(reason); }, { signal: mediaEvents.signal });
    }
    // The host keeps everyone's clocks honest while playing
    function startSyncTimer() {
      clearInterval(syncTimer);
      syncTimer = setInterval(() => {
        if (party?.you?.host && connected && !media.paused && Date.now() >= applying) void act({ action: "state", playing: true, position: media.currentTime, rate: media.playbackRate, reason: "sync" }, { quiet: true });
        else if (lastState && !party?.you?.host && connected && Math.abs(media.currentTime - projected(lastState)) > DRIFT * 2) apply(lastState);
      }, SYNC_MS);
    }

    // ------------------------------------------------------------ connection
    async function act(values, { quiet = false } = {}) {
      const session = readSession();
      if (!session) return null;
      try { return await request("/action", { code: session.code, member: session.member, token: session.token, ...values }); }
      catch (error) {
        if (["party_not_found", "party_member_unknown"].includes(error.code)) { finish(error.code === "party_not_found" ? "svpPartyGone" : "svpPartyRemoved"); return null; }
        if (!quiet || error.code === "party_no_control") ui.toast(ui.t(errorKey(error)), { type: "error" });
        return null;
      }
    }
    function connect(session) {
      events?.close();
      const url = API + "/events?" + new URLSearchParams({ code: session.code, member: session.member, token: session.token });
      events = new EventSource(url);
      events.addEventListener("snapshot", event => {
        connected = true;
        party = JSON.parse(event.data);
        chat.replaceChildren();
        for (const message of party.messages || []) addMessage(message);
        if (party.videoId !== String(video.id)) { follow(party.videoId); return; }
        paint();
        apply(party.state, { force: true, settle: true });
      });
      events.addEventListener("members", event => { const data = JSON.parse(event.data); Object.assign(party, data); paint(); });
      events.addEventListener("state", event => { const state = JSON.parse(event.data); party.state = state; if (state.by !== me?.id || state.reason === "sync") apply(state); else lastState = state; });
      events.addEventListener("video", event => {
        const state = JSON.parse(event.data);
        party.videoId = state.videoId; party.state = state;
        if (state.videoId !== String(video.id)) { ui.toast(ui.t("svpPartyMoved", { name: state.byName || "" }), { icon: "party-popper" }); follow(state.videoId); }
      });
      events.addEventListener("message", event => addMessage(JSON.parse(event.data)));
      events.addEventListener("react", event => float(JSON.parse(event.data).reaction));
      events.addEventListener("ended", event => { const reason = JSON.parse(event.data).reason; finish(reason === "host" ? "svpPartyEnded" : "svpPartyGone"); });
      events.addEventListener("removed", () => finish("svpPartyRemoved"));
      events.addEventListener("error", () => {
        connected = false;
        // EventSource retries by itself; a party that's gone stops it
        if (events.readyState === EventSource.CLOSED || !navigator.onLine) return;
        void request("?" + new URLSearchParams({ code: session.code })).catch(error => { if (error.code === "party_not_found") finish("svpPartyGone"); });
      });
      startSyncTimer();
    }
    // The party is on another video: go there (the session rejoins on the next page)
    function follow(videoId) {
      events?.close(); events = null; connected = false;
      const url = "/supervidplayer/watch?" + new URLSearchParams({ v: videoId, party: party.code });
      if (window.SVPShell) window.SVPShell.navigate(url); else location.assign(url);
    }
    function finish(messageKey) {
      events?.close(); events = null; connected = false;
      clearInterval(syncTimer);
      writeSession(null);
      party = null; me = null; lastState = null;
      chat.replaceChildren();
      showTab(false);
      if (messageKey) ui.toast(ui.t(messageKey), { icon: "party-popper" });
    }

    async function join(session, name) {
      const data = await request("/join", { code: session.code, name, member: session?.member, token: session?.token });
      me = data.member;
      writeSession({ code: data.party.code, member: data.member.id, token: data.member.token });
      party = data.party;
      showTab(true);
      returnButton.hidden = true; body.hidden = false;
      paint();
      connect(readSession());
      return data;
    }

    // Asks for the name others see (Start, or a link to join)
    function askName({ joining, onConfirm }) {
      const controls = window.MunetiosUI;
      return new Promise(resolve => {
        const id = "svpPartyName" + Math.random().toString(36).slice(2);
        const input = h("input", { type: "text", class: "mu-input", id, maxlength: "40", dir: "auto", autocomplete: "nickname" });
        const error = h("p", { class: "mu-inline-error", id: id + "Error", role: "alert", hidden: true });
        input.setAttribute("aria-describedby", error.id);
        const confirm = h("button", { type: "submit", class: "mx-btn mx-btn-filled" }, [ui.icon(joining ? "door-open" : "party-popper"), h("span", { i18n: joining ? "svpPartyJoin" : "svpPartyStart" })]);
        const close = h("button", { type: "button", class: "mx-btn", "data-mu-close": "", i18n: "cancel" });
        const formNode = h("form", { class: "mu-dialog liquid-glass svp-party-dialog", role: "dialog", "aria-modal": "true", "aria-labelledby": id + "Title" }, [
          h("div", { class: "mx-dialog-hero" }, [h("span", { class: "mx-shape mx-shape-cookie", "aria-hidden": "true" }, [ui.icon("party-popper")]), h("h2", { id: id + "Title", i18n: joining ? "svpPartyJoinTitle" : "svpPartyStartTitle" })]),
          h("p", { i18n: joining ? "svpPartyJoinBody" : "svpPartyStartBody" }),
          h("div", { class: "mu-field" }, [h("label", { class: "mu-field-label", for: id, i18n: "svpPartyYourName" }), input, error]),
          h("div", { class: "mu-dialog-actions" }, [close, confirm]),
        ]);
        const dialog = h("div", { class: "mu-modal svp-video-dialog", hidden: true }, [formNode]);
        let result = null;
        let pending = false;
        const showError = key => { error.textContent = ui.t(key); error.hidden = false; };
        input.value = storage().local.getItem(NAME) || ui.t("svpPartyGuestName");
        let edited = false;
        input.addEventListener("input", () => { edited = true; error.hidden = true; input.removeAttribute("aria-invalid"); });
        formNode.addEventListener("submit", async event => {
          event.preventDefault();
          if (pending) return;
          const name = input.value.trim();
          if (!name) { showError("svpPartyNameRequired"); input.setAttribute("aria-invalid", "true"); input.focus(); return; }
          pending = true;
          confirm.disabled = true;
          formNode.setAttribute("aria-busy", "true");
          error.hidden = true;
          try {
            await onConfirm?.(name);
            if (dialog.hidden || signal.aborted) return;
            storage().local.setItem(NAME, name);
            result = name;
            controls.closeModal(dialog);
          } catch (failure) {
            if (!dialog.hidden && !signal.aborted) showError(errorKey(failure));
          } finally {
            pending = false;
            confirm.disabled = false;
            formNode.removeAttribute("aria-busy");
          }
        });
        ui.translate(dialog); ui.enhance(dialog);
        controls.openModal(dialog);
        void loadAccountName().then(account => {
          if (dialog.hidden || edited || pending) return;
          input.value = storage().local.getItem(NAME) || account || ui.t("svpPartyGuestName");
          if (document.activeElement === input) input.select();
        });
        setTimeout(() => input.focus(), 50);
        const observer = new MutationObserver(() => { if (dialog.hidden) { observer.disconnect(); dialog.remove(); resolve(result); } });
        observer.observe(dialog, { attributeFilter: ["hidden"] });
        signal.addEventListener("abort", () => { if (!dialog.hidden) controls.closeModal(dialog); }, { once: true });
      });
    }

    let starting = false;
    async function start() {
      if (!video || starting) return;
      if (party) { selectTab("party"); return; }
      starting = true;
      try {
        let data;
        const name = await askName({ joining: false, onConfirm: async name => {
          data = await request("", { videoId: video.id, name, position: media.currentTime }, signal);
          if (!data?.party?.code || !data?.member?.id || !data?.member?.token) throw new Error("invalid_party_response");
        } });
        if (!name || signal.aborted) return;
        me = data.member;
        writeSession({ code: data.party.code, member: data.member.id, token: data.member.token });
        party = data.party;
        showTab(true);
        selectTab("party");
        paint();
        connect(readSession());
        let copied = false;
        try { if (navigator.clipboard?.writeText) { await navigator.clipboard.writeText(partyLink()); copied = true; } } catch { /* The invite link remains available in Party. */ }
        if (!signal.aborted) ui.toast(ui.t(copied ? "svpPartyStarted" : "svpPartyStartedNoCopy"), { type: "success", icon: "party-popper" });
      } catch (error) { ui.toast(ui.t(errorKey(error)), { type: "error" }); }
      finally { starting = false; }
    }

    // The watch page opened a video
    async function mount(next) {
      video = next;
      const code = params.get("party");
      const session = readSession();
      try {
        if (code) {
          if (session?.code === code) { await join(session, storage().local.getItem(NAME) || ""); return; }
          const name = await askName({ joining: true });
          if (!name || signal.aborted) return;
          await join({ code }, name);
          selectTab("party");
          return;
        }
        if (!session) { showTab(false); return; }
        // In a party and opened another video: take the party along if you control it, else you've stepped out
        const data = await join(session, "");
        if (data.party.videoId === String(video.id)) return;
        if (data.party.you?.canControl) {
          await act({ action: "video", videoId: video.id });
        } else {
          events?.close(); events = null; connected = false;
          body.hidden = true; returnButton.hidden = false;
          ui.toast(ui.t("svpPartySteppedOut"), { icon: "party-popper" });
        }
      } catch (error) {
        if (signal.aborted) return;
        if (session && !code) { finish(null); return; }
        ui.toast(ui.t(errorKey(error)), { type: "error" });
        if (["party_not_found", "party_member_unknown"].includes(error.code)) finish(null);
      }
    }

    // ------------------------------------------------------------ wiring
    copy.addEventListener("click", () => {
      void navigator.clipboard?.writeText(link.value).then(() => ui.toast(ui.t("svpPartyCopied"), { type: "success", icon: "copy" }), () => { link.select(); });
    });
    share.addEventListener("click", () => void navigator.share?.({ title: video?.title || "SuperVidPlayer", url: link.value }).catch(() => {}));
    controlInput.addEventListener("change", () => void act({ action: "settings", everyoneControls: controlInput.checked }));
    leave.addEventListener("click", async () => { await act({ action: "leave" }); finish("svpPartyLeft"); });
    endButton.addEventListener("click", async () => { await act({ action: "end" }); finish("svpPartyEnded"); });
    returnButton.addEventListener("click", () => { if (party) follow(party.videoId); });
    form.addEventListener("submit", event => {
      event.preventDefault();
      const text = field.value.trim();
      if (!text) return;
      field.value = "";
      void act({ action: "message", text }).then(result => { if (!result) field.value ||= text; });
    });
    signal.addEventListener("abort", () => {
      events?.close(); events = null;
      clearInterval(syncTimer); clearTimeout(sendTimer);
      mediaEvents.abort();
    }, { once: true });

    return { mount, start, get active() { return Boolean(party) && connected; } };
  }

  window.SVPWatchParty = Object.freeze({ create, REACTIONS });
})();
