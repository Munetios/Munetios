/*!
 * SuperVidPlayer Moments (svp-moments.js): points in a video you save to come back to, in the watch page's
 * Moments tab. Save the current time, give it a name, jump back to it, or delete it.
 * Signed in, moments are kept with the account (/api/supervidplayer/moments); signed out, in this browser.
 */
(() => {
  "use strict";
  if (window.SVPMoments) return;
  const ui = window.MunetiosExpressive;

  function create({ section, player, h, signedIn, signal }) {
    let video = null, moments = [], loading = null;
    const local = () => !signedIn();
    const storageKey = () => "svp-moments:" + video.id;
    const readLocal = () => { try { return JSON.parse(window.SVPStorage.local.getItem(storageKey())) || []; } catch { return []; } };
    const writeLocal = () => window.SVPStorage.local.setItem(storageKey(), JSON.stringify(moments.map(({ id, time, name }) => ({ id, time, name }))));
    const request = (operation, path, options) => window.SVPApi.request(operation, path, options);
    const errorText = error => window.SVPErrors?.text(error) || ui.t("svpMomentFailed");

    const title = h("h2", { id: "svpMomentsTitle", i18n: "svpMoments" });
    const save = h("button", { type: "button", class: "mx-btn mx-btn-filled" }, [ui.icon("bookmark-plus"), h("span", { i18n: "svpMomentSave" })]);
    const note = h("p", { class: "mu-muted svp-moments-note" });
    const empty = h("p", { class: "mu-muted svp-moments-empty", role: "status", i18n: "svpMomentsEmpty" });
    const list = h("ol", { class: "svp-moments-list" });
    section.replaceChildren(h("div", { class: "svp-moments-head" }, [title, save]), note, empty, list);
    ui.translate(section);

    const clock = seconds => window.SVPPlayerTools.clock(seconds);
    function item(moment) {
      const jump = h("button", { type: "button", class: "mx-btn mx-btn-tonal svp-moment-time" }, [ui.icon("play"), h("span", { text: clock(moment.time) })]);
      jump.setAttribute("aria-label", ui.t("svpMomentJump", { time: clock(moment.time) }));
      jump.addEventListener("click", () => { player.seekTo(moment.time); void player.media.play?.().catch(() => {}); });
      const name = h("input", { type: "text", class: "mu-input svp-moment-name", maxlength: "120", value: moment.name || "", dir: "auto" });
      name.setAttribute("placeholder", ui.t("svpMomentNamePlaceholder"));
      name.setAttribute("aria-label", ui.t("svpMomentName", { time: clock(moment.time) }));
      name.addEventListener("change", () => rename(moment, name.value.trim()));
      name.addEventListener("keydown", event => { if (event.key === "Enter") name.blur(); });
      const remove = h("button", { type: "button", class: "mx-icon-btn" }, [ui.icon("trash-2")]);
      remove.setAttribute("aria-label", ui.t("svpMomentDelete", { time: clock(moment.time) }));
      remove.addEventListener("click", () => removeMoment(moment));
      return h("li", { class: "svp-moment", "data-moment": moment.id }, [jump, name, remove]);
    }
    function paint() {
      moments.sort((a, b) => a.time - b.time);
      list.replaceChildren(...moments.map(item));
      empty.hidden = moments.length > 0;
      note.dataset.mxI18n = local() ? "svpMomentsLocal" : "svpMomentsAccount";
      ui.translate(note);
    }

    async function load() {
      if (!video) return;
      // The account is known once settings load; until then a signed-in viewer would look signed out
      try { await window.SVPSettings?.ready; } catch { /* treated as signed out */ }
      if (!video) return;
      if (local()) { moments = readLocal(); paint(); return; }
      try { moments = (await request("moments", "/moments?" + new URLSearchParams({ videoId: video.id }), { signal })).moments || []; }
      catch (error) { if (error?.name !== "AbortError") ui.toast(errorText(error), { type: "error" }); moments = []; }
      paint();
    }
    async function store(moment) {
      if (local()) {
        moments = moments.filter(item => item.id !== moment.id).concat(moment);
        writeLocal();
        return moment;
      }
      const saved = (await request("moments", "/moments", { method: "POST", body: { videoId: video.id, time: moment.time, name: moment.name || "" } })).moment;
      moments = moments.filter(item => item.id !== saved.id).concat(saved);
      return saved;
    }
    async function saveNow() {
      if (!video) return;
      const duration = Number(video.durationSeconds) || player.media.duration || 0;
      const time = Math.round(Math.max(0, Math.min(player.media.currentTime || 0, Math.max(0, duration - 0.1))) * 10) / 10;
      const existing = moments.find(moment => Math.abs(moment.time - time) < 0.05);
      save.disabled = true;
      try {
        const saved = existing || await store({ id: local() ? "local-" + time : "", time, name: "" });
        paint();
        if (!existing) ui.toast(ui.t("svpMomentSaved", { time: clock(saved.time) }), { type: "success", icon: "bookmark-check" });
        list.querySelector(`[data-moment="${CSS.escape(saved.id)}"] .svp-moment-name`)?.focus();
      } catch (error) { ui.toast(errorText(error), { type: "error" }); }
      finally { save.disabled = false; }
    }
    async function rename(moment, name) {
      if ((moment.name || "") === name) return;
      try { await store({ ...moment, name }); paint(); ui.toast(ui.t("svpMomentRenamed"), { type: "success", icon: "check" }); }
      catch (error) { ui.toast(errorText(error), { type: "error" }); paint(); }
    }
    async function removeMoment(moment) {
      const index = moments.indexOf(moment);
      try {
        if (local()) { moments = moments.filter(item => item !== moment); writeLocal(); }
        else { await request("moments", "/moments?" + new URLSearchParams({ id: moment.id }), { method: "DELETE" }); moments = moments.filter(item => item !== moment); }
        paint();
        ui.toast(ui.t("svpMomentDeleted"), { type: "success", icon: "trash-2" });
        // Keep keyboard focus in the list
        (list.children[Math.min(index, list.children.length - 1)]?.querySelector(".svp-moment-time") || save).focus();
      } catch (error) { ui.toast(errorText(error), { type: "error" }); }
    }
    save.addEventListener("click", () => void saveNow(), { signal });

    return {
      mount(next) {
        video = next;
        loading = load();
        return loading;
      },
      save: saveNow,
      get moments() { return moments.slice(); },
    };
  }

  window.SVPMoments = Object.freeze({ create });
})();
