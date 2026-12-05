// Participants panel: search, waiting room, raised hands, and a windowed list that stays fast in large meetings.
import { t, formatTime } from "./i18n.js";
import { el, icon, iconButton, button, avatar } from "./ui.js";

const ROW = 76;
const OVERSCAN = 6;

export function createPeoplePanel(meeting) {
  const search = el("input", { class: "mu-input", type: "search", placeholder: t("searchPeople"), "aria-label": t("searchPeople"), autocomplete: "off" });
  const count = el("span", { class: "mu-badge" });
  const waitingSection = el("section", { class: "meet-people-section", "aria-labelledby": "waitingHeading2", hidden: true });
  const handsSection = el("section", { class: "meet-people-section", "aria-labelledby": "handsHeading", hidden: true });
  const viewport = el("div", { class: "meet-people-viewport mu-scroll", role: "list", "aria-label": t("inMeeting"), tabindex: "0" });
  const spacer = el("div", { class: "meet-people-spacer" });
  const rows = el("div", { class: "meet-people-rows" });
  viewport.append(spacer, rows);
  const actions = el("div", { class: "meet-people-actions" });
  let filtered = [];
  let frame = 0;

  const node = el("section", { class: "meet-panel-inner meet-people", "aria-labelledby": "peopleTitle" },
    el("div", { class: "mu-side-panel-header meet-panel-header" }, el("span", { class: "mu-icon-circle" }, icon("group")), el("h2", { id: "peopleTitle", text: t("participants") }), count, iconButton("close", t("close"), () => meeting.closePanel(), { class: "mu-icon-btn-soft" })),
    el("div", { class: "meet-people-top" }, el("label", { class: "mu-search" }, icon("search"), search), actions),
    waitingSection, handsSection,
    el("h3", { class: "meet-section-title", text: t("inMeeting") }),
    viewport);

  function everyone() {
    const self = { ...meeting.self, pid: meeting.selfPid, mic: meeting.media.micLive, cam: Boolean(meeting.media.camTrack) };
    const list = [self, ...meeting.state.participants.values()];
    const rank = { host: 0, cohost: 1, participant: 2 };
    return list.sort((a, b) => (a.pid === meeting.selfPid ? -1 : b.pid === meeting.selfPid ? 1 : 0) || rank[a.role] - rank[b.role] || a.name.localeCompare(b.name));
  }
  function row(p) {
    const self = p.pid === meeting.selfPid;
    const speaking = meeting.isSpeaking(p.pid);
    return el("div", { class: "meet-person" + (speaking ? " is-speaking" : ""), role: "listitem", "data-pid": p.pid, style: { height: ROW + "px" } },
      avatar(p.name, { size: 44 }),
      el("div", { class: "meet-person-info" },
        el("span", { class: "meet-person-name", text: self ? t("youName", { name: p.name }) : p.name }),
        el("span", { class: "meet-person-meta mu-muted", text: [p.role === "host" ? t("host") : p.role === "cohost" ? t("cohost") : null, p.guest ? t("guest") : null, p.connected === false ? t("reconnectingShort") : null].filter(Boolean).join(" · ") })),
      el("div", { class: "meet-person-status" },
        p.hand ? el("span", { class: "meet-person-icon is-hand", "aria-label": t("handRaised") }, icon("front_hand", true)) : null,
        p.screen ? el("span", { class: "meet-person-icon", "aria-label": t("presenting") }, icon("present_to_all")) : null,
        el("span", { class: "meet-person-icon" + (p.mic ? "" : " is-off"), "aria-label": t(p.mic ? "micOn" : "muted") }, icon(p.mic ? (speaking ? "graphic_eq" : "mic") : "mic_off")),
        el("span", { class: "meet-person-icon" + (p.cam ? "" : " is-off"), "aria-label": t(p.cam ? "cameraOn" : "cameraOff") }, icon(p.cam ? "videocam" : "videocam_off"))),
      iconButton("more_vert", t("optionsFor", { name: p.name }), event => meeting.tileMenu(event.currentTarget, p.pid), { class: "mu-icon-btn-sm", "aria-haspopup": "menu" }));
  }
  function renderWindow() {
    const total = filtered.length;
    spacer.style.height = total * ROW + "px";
    const start = Math.max(0, Math.floor(viewport.scrollTop / ROW) - OVERSCAN);
    const end = Math.min(total, Math.ceil((viewport.scrollTop + viewport.clientHeight) / ROW) + OVERSCAN);
    rows.style.transform = `translateY(${start * ROW}px)`;
    rows.replaceChildren(...filtered.slice(start, end).map(row));
    viewport.setAttribute("aria-rowcount", String(total));
  }
  viewport.addEventListener("scroll", () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(renderWindow); }, { passive: true });
  search.addEventListener("input", () => update());

  function update() {
    const all = everyone();
    count.textContent = String(all.length);
    const query = search.value.trim().toLowerCase();
    filtered = query ? all.filter(p => p.name.toLowerCase().includes(query)) : all;
    renderWindow();
    actions.replaceChildren(
      button(t("invitePeople"), () => meeting.invite(), { iconName: "person_add" }),
      meeting.isModerator ? button(t("muteAll"), () => void meeting.hostAction("muteAll"), { iconName: "mic_off" }) : null);
    // Waiting room (moderators only)
    const waiting = meeting.isModerator ? meeting.state.waiting : [];
    waitingSection.hidden = !waiting.length;
    if (waiting.length) {
      waitingSection.replaceChildren(
        el("div", { class: "meet-people-section-head" }, el("h3", { class: "meet-section-title", id: "waitingHeading2", text: t("waitingToJoin", { count: waiting.length }) }), waiting.length > 1 ? button(t("admitAll"), () => void meeting.hostAction("admitAll"), { primary: true }) : null),
        ...waiting.map(w => el("div", { class: "meet-person is-waiting" },
          avatar(w.name, { size: 44 }),
          el("div", { class: "meet-person-info" }, el("span", { class: "meet-person-name", text: w.name }), el("span", { class: "meet-person-meta mu-muted", text: [w.guest ? t("guest") : t("signedInAccount"), t("askedAt", { time: formatTime(w.since) })].join(" · ") })),
          button(t("deny"), () => void meeting.hostAction("deny", w.pid)),
          button(t("admit"), () => void meeting.hostAction("admit", w.pid), { primary: true }))));
    }
    // Raised hands, in the order they were raised
    const hands = all.filter(p => p.hand).sort((a, b) => a.hand - b.hand);
    handsSection.hidden = !hands.length;
    if (hands.length) {
      handsSection.replaceChildren(
        el("div", { class: "meet-people-section-head" }, el("h3", { class: "meet-section-title", id: "handsHeading", text: t("raisedHands", { count: hands.length }) }), meeting.isModerator && hands.length > 1 ? button(t("lowerAllHands"), () => void meeting.hostAction("lowerAllHands")) : null),
        ...hands.map((p, index) => el("div", { class: "meet-person is-hand-row" },
          el("span", { class: "meet-hand-order", text: String(index + 1) }), avatar(p.name, { size: 36 }),
          el("span", { class: "meet-person-name", text: p.pid === meeting.selfPid ? t("you") : p.name }),
          meeting.isModerator || p.pid === meeting.selfPid ? button(t("lowerHand"), () => p.pid === meeting.selfPid ? meeting.toggleHand() : void meeting.hostAction("lowerHand", p.pid)) : null)));
    }
  }

  return {
    node,
    show() { update(); setTimeout(() => search.focus(), 50); },
    hide() {},
    update,
    updateSpeaking(pid, speaking) { rows.querySelector(`[data-pid="${CSS.escape(pid)}"]`)?.classList.toggle("is-speaking", speaking); },
    destroy() { cancelAnimationFrame(frame); },
  };
}
