/*!
 * New SuperVidPlayer Studio channel screens (channel.js):
 *   Customization: Profile (name, handle, description, links, contact email), Branding (picture, banner,
 *   watermark) and Home (featured video), with inline validation; read-only for roles without the 'profile' right.
 *   Create channel: name, handle (checked as it's typed), description, country, picture. The new channel is
 *   selected and its dashboard opens.
 */
(() => {
  "use strict";
  const S = window.Studio;
  const { h, icon, t, fmt, api, errorText } = S;
  const HANDLE = /^[a-z0-9._-]{3,30}$/;
  const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  const COUNTRIES = "AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG UM US UY UZ VA VC VE VG VI VN VU WF WS YE YT ZA ZM ZW".split(" ");
  function countryItems() {
    let names;
    try { names = new Intl.DisplayNames([window.MunetiosExpressive.locale], { type: "region" }); } catch { names = null; }
    return [{ value: "", key: "stNotSet" }, ...COUNTRIES.map((code) => ({ value: code, label: names?.of(code) || code })).sort((a, b) => a.label.localeCompare(b.label, window.MunetiosExpressive.locale))];
  }
  S.countryItems = countryItems;
  const normalizeHandle = (value) => String(value || "").trim().replace(/^@/, "").toLowerCase();

  // Checks a handle while it's typed (debounced); a stale answer for an older value is ignored
  function handleChecker(field, channelId, onResult) {
    let timer = 0, ticket = 0;
    return (value) => {
      clearTimeout(timer);
      const mine = ++ticket;
      const handle = normalizeHandle(value);
      if (!HANDLE.test(handle)) { field.setError(t("stHandleFormatHelp")); onResult(false); return; }
      field.setError("");
      timer = setTimeout(async () => {
        try {
          const data = await api("channel/handle", { query: { handle, channelId } });
          if (mine !== ticket) return;
          field.setError(data.available ? "" : t("stErrHandleTaken"));
          onResult(Boolean(data.available));
        } catch (error) { if (mine === ticket) { field.setError(errorText(error, "stErrHandleCheck")); onResult(false); } }
      }, 350);
    };
  }

  async function renderCustomization(ctx) {
    const { view, route } = ctx;
    const tab = ["profile", "branding", "home"].includes(route.parts[0]) ? route.parts[0] : "profile";
    const editable = S.can("profile");
    view.append(h("header", { class: "st-page-head" }, [h("div", {}, [h("h1", { i18n: "stCustomizationTitle" }), h("p", { text: S.channel().name })]), h("div", { class: "st-head-actions" }, [h("a", { class: "mx-btn mx-btn-glass", href: S.publicChannelUrl() }, [icon("external-link"), h("span", { i18n: "stViewChannel" })])])]));
    if (!editable) view.append(h("div", { class: "mx-alert", role: "status" }, [icon("lock"), h("div", { class: "mx-alert-body" }, [h("span", { text: t("stReadOnlyRole", { role: t(S.roleKey(S.state.access.role)) }) })])]));
    view.append(S.tabs([
      { value: "profile", key: "stTabProfile", icon: "id-card", href: S.BASE + "/customization/profile" },
      { value: "branding", key: "stTabBranding", icon: "palette", href: S.BASE + "/customization/branding" },
      { value: "home", key: "stTabHome", icon: "house", href: S.BASE + "/customization/home" },
    ], tab, { label: "stCustomizationTabs" }));
    const channel = S.channel();
    const panel = h("section", { class: "st-card" });
    const status = h("span", { class: "st-save-status", role: "status" }, [h("span", { i18n: "stAllSaved" })]);
    const save = h("button", { type: "button", class: "mx-btn mx-btn-filled", disabled: true }, [icon("save"), h("span", { i18n: "stSave" })]);
    const savebar = h("div", { class: "st-savebar", hidden: !editable }, [status, save]);
    view.append(panel, savebar);
    const draft = {};
    let handleOk = true;
    const dirty = () => Object.keys(draft).length > 0;
    ctx.setGuard(dirty);
    const paintStatus = (message, isError) => { status.classList.toggle("is-error", Boolean(isError)); status.textContent = message || t(dirty() ? "stUnsavedChanges" : "stAllSaved"); save.disabled = !dirty(); };
    const change = (field, value) => { if (JSON.stringify(value) === JSON.stringify(channel[field] ?? "")) delete draft[field]; else draft[field] = value; paintStatus(); };

    if (tab === "profile") {
      const name = S.textInput("stChannelName", { value: channel.name, max: 80, onInput: (value) => { change("name", value); name.setError(value.trim() ? "" : t("stErrNameRequired")); } });
      const handle = S.textInput("stHandle", { value: channel.username, max: 30, help: "stHandleFormatHelp" });
      const check = handleChecker(handle, channel.id, (ok) => { handleOk = ok; });
      handle.input.addEventListener("input", () => { change("username", normalizeHandle(handle.input.value)); if (normalizeHandle(handle.input.value) !== channel.username) check(handle.input.value); else { handle.setError(""); handleOk = true; } });
      const description = S.textInput("stChannelDescription", { value: channel.description, max: 5000, multiline: true, rows: 6, onInput: (value) => change("description", value) });
      const links = h("div", { class: "st-repeat" });
      let linkList = (channel.links || []).map((link) => ({ title: link.title || "", url: link.url || link }));
      const paintLinks = () => {
        links.replaceChildren(...[...linkList.map((link, index) => {
          const title = h("input", { class: "st-input", type: "text", maxlength: 100, dir: "auto", value: link.title, "aria-label": t("stLinkTitleN", { n: fmt.number(index + 1) }), disabled: !editable });
          const url = h("input", { class: "st-input", type: "url", maxlength: 2048, value: link.url, "aria-label": t("stLinkUrlN", { n: fmt.number(index + 1) }), disabled: !editable });
          const sync = () => { linkList[index] = { title: title.value, url: url.value.trim() }; let valid = true; try { valid = ["https:", "http:"].includes(new URL(url.value.trim()).protocol); } catch { valid = false; } url.setAttribute("aria-invalid", String(!valid)); change("links", linkList.map((item) => ({ ...item }))); };
          title.addEventListener("input", sync); url.addEventListener("input", sync);
          return h("div", { class: "st-repeat-row" }, [title, url, h("button", { type: "button", class: "mx-icon-btn", disabled: !editable, "aria-label": t("stRemoveLinkN", { n: fmt.number(index + 1) }), onClick: () => { linkList.splice(index, 1); change("links", linkList.map((item) => ({ ...item }))); paintLinks(); } }, [icon("trash-2")])]);
        }), editable ? h("button", { type: "button", class: "mx-btn mx-btn-glass", style: "justify-self:start", onClick: () => { linkList.push({ title: "", url: "https://" }); paintLinks(); links.querySelectorAll("input")[linkList.length * 2 - 2]?.focus(); } }, [icon("plus"), h("span", { i18n: "stAddLink" })]) : null].filter(Boolean));
      };
      paintLinks();
      const email = S.textInput("stContactEmail", { value: channel.contactEmail || "", type: "email", max: 254, help: "stContactEmailHelp", autocomplete: "email", onInput: (value) => { change("contactEmail", value.trim()); email.setError(!value.trim() || EMAIL.test(value.trim()) ? "" : t("stErrEmail")); } });
      panel.append(...[h("div", { class: "st-form" }, [name, handle, description, S.field("stLinks", links, { labelId: S.id("ln") }), channel.contactEmail !== undefined ? email : null])].filter(Boolean));
      if (!editable) panel.querySelectorAll("input, textarea").forEach((node) => { node.readOnly = true; });
    } else if (tab === "branding") {
      panel.append(h("div", { class: "st-form" }, [
        S.imageInput("stProfilePicture", { value: channel.profilePictureUrl, shape: "round", help: "stProfilePictureHelp", maxSide: 800, onChange: (value) => change("profilePicture", value) }),
        S.imageInput("stBanner", { value: channel.banner, shape: "banner", help: "stBannerHelp", maxSide: 2560, onChange: (value) => change("banner", value) }),
        S.imageInput("stWatermark", { value: channel.watermark, shape: "round", help: "stWatermarkHelp", maxSide: 300, onChange: (value) => change("watermark", value) }),
      ]));
      // The same as in the channel's dialog outside Studio. It's one of the channel's videos, so it needs a role that sees them
      if (editable && S.can("content")) {
        const { bannerVideoField } = await import("../svp-banner-video.js");
        if (!ctx.alive()) return;
        const moving = bannerVideoField(channel, { onChange: (value) => { if (value === undefined) delete draft.bannerVideo; else draft.bannerVideo = value; paintStatus(); } });
        const label = S.field("svpBvTitle", moving.node, { help: "svpBvHelp", labelId: S.id("bv") });
        panel.firstElementChild.children[1].after(label);
      }
      if (!editable) panel.querySelectorAll("button").forEach((node) => { node.disabled = true; });
    } else {
      const featured = S.select("stFeaturedVideo", { value: channel.featuredVideo || "", items: [{ value: "", key: "stNoFeatured" }], help: "stFeaturedHelp", disabled: !editable, onChange: (value) => change("featuredVideo", value) });
      panel.append(h("div", { class: "st-form" }, [featured, h("p", { class: "st-muted", style: "margin:0", i18n: "stHomeLayoutHelp" }), h("a", { class: "mx-btn mx-btn-glass", style: "justify-self:start", href: S.publicChannelUrl() }, [icon("layout-grid"), h("span", { i18n: "stOpenHomeLayout" })])]));
      if (S.can("content")) {
        api("videos", { query: { channelId: ctx.channelId }, signal: ctx.signal }).then((data) => {
          if (!ctx.alive()) return;
          featured.setItems([{ value: "", key: "stNoFeatured" }, ...(data.videos || []).filter((video) => video.published && ["public", "unlisted"].includes(video.visibility)).map((video) => ({ value: String(video.id), label: video.title || t("stUntitled") }))]);
          featured.box.value = channel.featuredVideo || "";
        }).catch((error) => { if (!S.aborted(error)) featured.setError(errorText(error, "stErrLoadVideos")); });
      }
    }
    // Branding fields map to the API's names
    const apiField = { profilePicture: "profilePicture", banner: "banner", watermark: "watermark" };
    save.addEventListener("click", async () => {
      if (draft.name !== undefined && !draft.name.trim()) { paintStatus(t("stErrNameRequired"), true); return; }
      if (draft.username !== undefined && (!HANDLE.test(draft.username) || !handleOk)) { paintStatus(t(HANDLE.test(draft.username) ? "stErrHandleTaken" : "stHandleFormatHelp"), true); return; }
      if (draft.contactEmail && !EMAIL.test(draft.contactEmail)) { paintStatus(t("stErrEmail"), true); return; }
      if (draft.links) { for (const link of draft.links) { try { if (!["https:", "http:"].includes(new URL(link.url).protocol)) throw 0; } catch { paintStatus(t("stErrLink"), true); return; } } }
      save.disabled = true;
      paintStatus(t("stSaving"));
      const body = { channelId: channel.id };
      for (const [field, value] of Object.entries(draft)) body[apiField[field] || field] = value;
      try {
        const result = await api("channel", { method: "PATCH", body });
        if (!ctx.alive()) return;
        Object.keys(draft).forEach((key) => delete draft[key]);
        await S.loadAccess(ctx.channelId);
        await S.refreshChannels();
        S.toast(t("stChannelSaved"), "success");
        void result;
        ctx.rerender();
      } catch (error) {
        paintStatus((error.code === "invalid_banner_video" ? t("svpBvGone") : errorText(error, "stErrChannelSave")) + " " + t("stEditsKept"), true);
        save.disabled = false;
      }
    });
  }
  S.register("customization", { title: "stCustomization", render: renderCustomization });

  async function renderCreate(ctx) {
    const { view } = ctx;
    view.append(h("header", { class: "st-page-head" }, [h("div", {}, [h("h1", { i18n: "stCreateChannelTitle" }), h("p", { i18n: "stCreateChannelBody" })])]));
    if (!S.state.account || S.state.revoked) return;
    const values = { name: "", username: "", description: "", country: "", profilePicture: "" };
    let handleOk = false;
    const name = S.textInput("stChannelName", { max: 80, required: true, onInput: (value) => { values.name = value; name.setError(value.trim() ? "" : t("stErrNameRequired")); } });
    const handle = S.textInput("stHandle", { max: 30, help: "stHandleFormatHelp", required: true });
    const check = handleChecker(handle, "", (ok) => { handleOk = ok; });
    handle.input.addEventListener("input", () => { values.username = normalizeHandle(handle.input.value); check(handle.input.value); });
    // Suggest a handle from the name until one is typed
    name.input.addEventListener("input", () => { if (!handle.input.dataset.touched) { const suggestion = normalizeHandle(name.input.value).normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9._-]+/g, "").slice(0, 30); handle.input.value = suggestion; values.username = suggestion; if (suggestion) check(suggestion); } });
    handle.input.addEventListener("keydown", () => { handle.input.dataset.touched = "1"; });
    const description = S.textInput("stChannelDescription", { max: 5000, multiline: true, rows: 5, onInput: (value) => { values.description = value; } });
    const country = S.select("stCountry", { value: "", items: countryItems(), onChange: (value) => { values.country = value; } });
    const picture = S.imageInput("stProfilePicture", { shape: "round", maxSide: 800, onChange: (value) => { values.profilePicture = value; } });
    const guidelines = window.SVPChannelGuidelines.create();
    const status = h("p", { class: "st-field-error", role: "alert" });
    const submit = h("button", { type: "button", class: "mx-btn mx-btn-filled mx-btn-lg" }, [icon("circle-plus"), h("span", { i18n: "stCreateChannel" })]);
    view.append(...[h("section", { class: "st-card" }, [h("div", { class: "st-form" }, [name, handle, description, country, picture, guidelines, status, h("div", { class: "st-row" }, [submit, S.state.channels?.length ? S.linkButton("stCancel", S.BASE, null, false) : null])])])].filter(Boolean));
    submit.addEventListener("click", async () => {
      status.textContent = "";
      if (!values.name.trim()) { name.setError(t("stErrNameRequired")); name.input.focus(); return; }
      if (!HANDLE.test(values.username)) { handle.setError(t("stHandleFormatHelp")); handle.input.focus(); return; }
      if (!handleOk) { handle.setError(t("stErrHandleTaken")); handle.input.focus(); return; }
      submit.disabled = true;
      try {
        const result = await api("channels", { method: "POST", body: { name: values.name.trim(), username: values.username, description: values.description, country: values.country, profilePicture: values.profilePicture || undefined } });
        await S.refreshChannels(result.channel.id);
        S.toast(t("stChannelCreated", { name: result.channel.name }), "success");
        await S.navigate(S.BASE, { replace: false });
      } catch (error) {
        status.textContent = errorText(error, error.code === "already_exists" ? "stErrHandleTaken" : "stErrCreateChannel");
        submit.disabled = false;
      }
    });
    ctx.setGuard(() => Boolean(values.name || values.description) && !submit.disabled);
  }
  S.register("create-channel", { title: "stCreateChannel", needsChannel: false, render: renderCreate });
})();
