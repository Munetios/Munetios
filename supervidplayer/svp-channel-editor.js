/*! Shared SuperVidPlayer channel editor. */
(() => {
  "use strict";

  const ui = window.MunetiosExpressive;
  const controls = window.MunetiosUI;
  const settings = window.SVPSettings;
  const { h } = window.SVPPosts;
  const editorModal = document.getElementById("svpChEditor");
  const imagePattern = /^data:image\/(?:png|jpeg|webp|gif);base64,/i;
  const on = (target, type, listener) => target.addEventListener(type, listener);

  function regionName(code) {
    if (!code) return "";
    try { return new Intl.DisplayNames([ui.locale, "en"], { type: "region" }).of(code) || code; } catch { return code; }
  }
  // ------------------------------------------------------------- Create channel / Customize channel
  const editorForm = editorModal.querySelector("[data-editor-form]");
  const usernameInput = editorForm.elements.username;
  const usernameStatus = editorForm.querySelector("[data-editor-username-status]");
  const countrySelect = editorForm.querySelector("[data-editor-country]");
  const linkList = editorForm.querySelector("[data-editor-links]");
  const linkTemplate = document.querySelector("[data-editor-link-template]");
  const submit = editorForm.querySelector("[data-editor-submit]");
  let countries;
  let afterSave;
  let canEdit;
  let editing = null; // null: creating; otherwise the channel being customized
  let images = {}; // { banner, profilePicture }: undefined = unchanged, null = removed, string = new image
  let handleTimer;
  let handleRequest;
  let editorVersion = 0;

  function readImage(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(file);
    });
  }
  function paintEditorImages() {
    const banner = editing && images.banner === undefined ? editing.banner : images.banner;
    const bannerImage = editorForm.querySelector("[data-editor-banner-image]");
    bannerImage.hidden = !imagePattern.test(banner || "");
    if (!bannerImage.hidden) bannerImage.src = banner;
    editorForm.querySelector("[data-editor-banner-remove]").hidden = bannerImage.hidden;
    const picture = editing && images.profilePicture === undefined ? editing.profilePictureUrl : images.profilePicture;
    const avatar = editorForm.querySelector("[data-editor-avatar]");
    if (imagePattern.test(picture || "")) avatar.replaceChildren(h("img", { src: picture, alt: "" }));
    else avatar.replaceChildren(ui.icon("camera"));
    editorForm.querySelector("[data-editor-avatar-remove]").hidden = !imagePattern.test(picture || "");
  }
  for (const [field, selector] of [["banner", "[data-editor-banner-file]"], ["profilePicture", "[data-editor-avatar-file]"]]) {
    const input = editorForm.querySelector(selector);
    on(input, "change", async () => {
      const file = input.files[0];
      input.value = "";
      if (!file) return;
      const version = editorVersion;
      try {
        const value = await readImage(file);
        if (version !== editorVersion || editorModal.hidden) return;
        images[field] = value;
        paintEditorImages();
      }
      catch { ui.toast(ui.t(editing ? "svpChSaveFailed" : "svpChCreateFailed"), { type: "error" }); }
    });
  }
  on(editorForm.querySelector("[data-editor-banner-remove]"), "click", () => { images.banner = null; paintEditorImages(); });
  on(editorForm.querySelector("[data-editor-avatar-remove]"), "click", () => { images.profilePicture = null; paintEditorImages(); });

  function addLink(item = {}) {
    const row = linkTemplate.content.firstElementChild.cloneNode(true);
    row.querySelector("[data-link-title]").value = item.title || "";
    row.querySelector("[data-link-url]").value = item.url || "";
    row.querySelector("[data-link-remove]").addEventListener("click", () => {
      const next = row.nextElementSibling || row.previousElementSibling;
      row.remove();
      (next?.querySelector("input") || editorForm.querySelector("[data-editor-add-link]")).focus();
    });
    linkList.append(row);
    ui.enhance(row);
    ui.translate(row);
    return row;
  }
  on(editorForm.querySelector("[data-editor-add-link]"), "click", () => addLink().querySelector("input").focus());

  async function fillCountries() {
    if (!countries) {
      try {
        const response = await fetch("/api/supervidplayer/country", { cache: "no-store" });
        countries = response.ok ? await response.json() : { countries: [], detectedCountry: null };
      } catch { countries = { countries: [], detectedCountry: null }; }
    }
    return countries;
  }

  function paintCountries(data) {
    const names = (data.countries || []).map((code) => [code, regionName(code)]);
    names.sort((a, b) => a[1].localeCompare(b[1], ui.locale));
    const first = countrySelect.querySelector('option[value=""]');
    countrySelect.replaceChildren(first, ...names.map(([code, name]) => h("option", { value: code, text: name })));
    ui.translate(first);
  }

  function usernameHelp(key, vars) {
    usernameStatus.textContent = ui.t(key, vars);
  }
  function previewAddress() {
    const value = usernameInput.value.trim().replace(/^@/, "").toLowerCase();
    usernameHelp("svpChUsernameHelp", { url: location.host + "/supervidplayer/@" + (value || "…") });
  }
  on(usernameInput, "input", () => {
    usernameInput.setCustomValidity("");
    clearTimeout(handleTimer);
    handleRequest?.abort();
    const value = usernameInput.value.trim().replace(/^@/, "").toLowerCase();
    previewAddress();
    if (!value) return;
    if (!/^[a-z0-9._-]{3,30}$/.test(value)) {
      usernameInput.setCustomValidity(ui.t("svpChUsernameFormat"));
      usernameHelp("svpChUsernameFormat");
      return;
    }
    if (editing && value === editing.username) return;
    handleTimer = setTimeout(async () => {
      const controller = new AbortController();
      handleRequest = controller;
      try {
        const query = new URLSearchParams({ handle: value, ...(editing ? { channelId: editing.id } : {}) });
        const response = await fetch("/api/supervidplayer/channel/handle?" + query, { signal: controller.signal });
        if (controller.signal.aborted) return;
        if (response.status === 422) { usernameInput.setCustomValidity(ui.t("svpChUsernameFormat")); usernameHelp("svpChUsernameFormat"); return; }
        if (!response.ok) return;
        const { available } = await response.json();
        if (usernameInput.value.trim().replace(/^@/, "").toLowerCase() !== value) return;
        usernameInput.setCustomValidity(available ? "" : ui.t("svpChUsernameTaken"));
        usernameHelp(available ? "svpChUsernameAvailable" : "svpChUsernameTaken");
      } catch { /* The server checks again when the form is sent. */ }
    }, 300);
  });

  async function openEditor(target, options = {}) {
    if (!editorModal.hidden || submit.disabled) return;
    if (!target && settings.isIdentityReady() && !settings.getAccountId()) {
      location.assign("/signin/?" + new URLSearchParams({ continue: location.pathname + location.search }));
      return;
    }
    const version = ++editorVersion;
    clearTimeout(handleTimer);
    handleRequest?.abort();
    editing = target;
    editorForm.querySelector("[data-editor-create-guidelines]").hidden = Boolean(target);
    afterSave = options.onSaved;
    canEdit = options.canEdit;
    images = {};
    editorForm.reset();
    usernameInput.setCustomValidity("");
    const title = editorForm.querySelector("[data-editor-title]");
    title.dataset.mxI18n = target ? "svpChCustomize" : "svpChCreate";
    editorForm.querySelector("[data-editor-submit-label]").dataset.mxI18n = target ? "svpChSave" : "svpChCreate";
    editorForm.querySelector("[data-editor-icon]").setAttribute("name", target ? "pencil" : "user-round-plus");
    editorForm.elements.name.value = target?.name || "";
    usernameInput.value = target?.username || "";
    editorForm.elements.description.value = target?.description || "";
    linkList.replaceChildren();
    for (const item of target?.links || []) addLink(typeof item === "string" ? { url: item } : item);
    paintEditorImages();
    previewAddress();
    ui.enhance(editorModal);
    ui.translate(editorModal);
    controls.openModal(editorModal.id);
    const data = await fillCountries();
    if (version !== editorVersion || editorModal.hidden) return;
    paintCountries(data);
    countrySelect.value = target ? target.country || "" : data.detectedCountry || "";
    controls.refreshSelect(countrySelect);
  }

  function collectLinks() {
    const links = [];
    for (const row of linkList.children) {
      const title = row.querySelector("[data-link-title]").value.trim();
      let url = row.querySelector("[data-link-url]").value.trim();
      if (!url) continue;
      if (!/^[a-z][a-z\d+.-]*:/i.test(url)) url = "https://" + url;
      links.push({ title, url });
    }
    return links;
  }

  on(editorForm, "submit", async (event) => {
    event.preventDefault();
    if (submit.disabled) return;
    if (editing && (!editing.isOwner || !canEdit?.())) {
      ui.toast(ui.t("svpChSaveFailed"), { type: "error" });
      return;
    }
    if (!editorForm.checkValidity()) { editorForm.reportValidity(); return; }
    submit.disabled = true;
    const creating = !editing;
    const accountId = settings.getAccountId();
    const body = {
      name: editorForm.elements.name.value.trim(),
      username: usernameInput.value.trim().replace(/^@/, "").toLowerCase(),
      description: editorForm.elements.description.value.trim(),
      country: countrySelect.value.toUpperCase(),
      links: collectLinks(),
    };
    if (creating) {
      if (images.banner) body.banner = images.banner;
      if (images.profilePicture) body.profilePicture = images.profilePicture;
    } else {
      body.channelId = editing.id;
      if (images.banner !== undefined) body.banner = images.banner;
      if (images.profilePicture !== undefined) body.profilePicture = images.profilePicture;
    }
    try {
      const response = await fetch(creating ? "/api/supervidplayer/channels" : "/api/supervidplayer/channel", {
        method: creating ? "POST" : "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
      });
      const data = await response.json().catch(() => ({}));
      if (response.status === 409) {
        usernameInput.setCustomValidity(ui.t("svpChUsernameTaken"));
        usernameHelp("svpChUsernameTaken");
        usernameInput.reportValidity();
        return;
      }
      if (response.status === 422 && ["invalid_username", "reserved_username"].includes(data.error)) {
        usernameInput.setCustomValidity(ui.t(data.error === "reserved_username" ? "svpChUsernameTaken" : "svpChUsernameFormat"));
        usernameHelp(data.error === "reserved_username" ? "svpChUsernameTaken" : "svpChUsernameFormat");
        usernameInput.reportValidity();
        return;
      }
      if (response.status === 401) { ui.toast(ui.t(creating ? "svpChCreateFailed" : "svpChSaveFailed"), { type: "error" }); return; }
      const organization = window.MunetiosOrgPolicies?.errorMessage(data?.error);
      if (!response.ok && organization) { ui.toast(organization, { type: "error" }); return; }
      if (!response.ok || !data.channel?.id) throw new Error("Channel request failed");
      if (!editorModal.hidden) controls.closeModal(editorModal);
      if (accountId && settings.getAccountId() !== accountId) return;
      ui.toast(ui.t(creating ? "svpChCreated" : "svpChSaved"), { type: "success" });
      if (afterSave) afterSave(data.channel);
      else if (creating) {
        settings.save({ activeChannelId: data.channel.id }, accountId ? { expectedAccountId: accountId } : undefined).catch(() => {});
        const path = "/supervidplayer/@" + encodeURIComponent(data.channel.username);
        if (window.SVPShell) window.SVPShell.navigate(path);
        else location.assign(path);
      }
      document.dispatchEvent(new Event("svp-channels-change"));
    } catch {
      ui.toast(ui.t(creating ? "svpChCreateFailed" : "svpChSaveFailed"), { type: "error" });
    } finally {
      submit.disabled = false;
    }
  });

  window.SVPChannelEditor = {
    openCreate: (options) => window.MunetiosOrgPolicies?.blocked("supervidplayer", "createChannels") ? undefined : openEditor(null, options),
    openCustomize: (channel, options) => openEditor(channel, options),
    close: () => { if (!editorModal.hidden) controls.closeModal(editorModal); },
  };
  ui.onLocale(() => { if (!editorModal.hidden) previewAddress(); });
  document.addEventListener("click", (event) => {
    if (event.defaultPrevented || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    if (!event.target.closest("[data-svp-create-channel]")) return;
    event.preventDefault();
    void window.SVPChannelEditor.openCreate();
  });
  window.addEventListener("popstate", window.SVPChannelEditor.close);
})();
