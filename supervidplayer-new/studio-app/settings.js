/*!
 * New SuperVidPlayer Studio settings (settings.js), 14 pages at /settings/<page>:
 *   General, Channel, Upload defaults, Audience, Comments, Captions, Playback, Publishing (Studio settings and the
 *   channel profile), Permissions (8 roles: invite, change, remove, cancel; invitations for you), Community
 *   (moderation mode and blocked words), Privacy, Eligibility (standing and verification), Transfer ownership and
 *   Remove channel. Anyone with a role can read; each change is checked on the server against the role's rights.
 */
(() => {
  "use strict";
  const S = window.Studio;
  const { h, icon, t, fmt, api, errorText } = S;
  const PAGES = [
    { value: "general", key: "stSetGeneral", icon: "settings" },
    { value: "channel", key: "stSetChannel", icon: "tv" },
    { value: "upload", key: "stSetUpload", icon: "upload" },
    { value: "audience", key: "stSetAudience", icon: "users" },
    { value: "comments", key: "stSetComments", icon: "messages-square" },
    { value: "captions", key: "stSetCaptions", icon: "captions" },
    { value: "playback", key: "stSetPlayback", icon: "circle-play" },
    { value: "publishing", key: "stSetPublishing", icon: "send" },
    { value: "permissions", key: "stSetPermissions", icon: "user-cog" },
    { value: "community", key: "stSetCommunity", icon: "shield" },
    { value: "privacy", key: "stSetPrivacy", icon: "lock" },
    { value: "eligibility", key: "stSetEligibility", icon: "badge-check" },
    { value: "transfer", key: "stSetTransfer", icon: "arrow-right-left" },
    { value: "remove", key: "stSetRemove", icon: "trash-2" },
  ];
  const ROLE_ORDER = ["owner", "manager", "editor", "limitedEditor", "subtitleEditor", "viewer", "limitedViewer", "moderator"];
  const isPrimary = () => S.state.access?.role === "primaryOwner";

  // A save bar for a page: shows unsaved/saving/saved/failed, keeps the edits on failure
  function saveBar(ctx, onSave, { label = "stSave", disabled = false } = {}) {
    const status = h("span", { class: "st-save-status", role: "status" }, [h("span", { i18n: "stAllSaved" })]);
    const button = h("button", { type: "button", class: "mx-btn mx-btn-filled", disabled: true }, [icon("save"), h("span", { i18n: label })]);
    const bar = h("div", { class: "st-savebar", hidden: disabled }, [status, button]);
    let dirty = false;
    bar.mark = (value) => { dirty = value; button.disabled = !value; status.classList.remove("is-error"); status.textContent = t(value ? "stUnsavedChanges" : "stAllSaved"); };
    bar.isDirty = () => dirty;
    button.addEventListener("click", async () => {
      button.disabled = true;
      status.classList.remove("is-error");
      status.textContent = t("stSaving");
      try { await onSave(); bar.mark(false); S.toast(t("stSettingsSaved"), "success"); }
      catch (error) { status.classList.add("is-error"); status.textContent = (error.userMessage || errorText(error, "stErrSettingsSave")) + " " + t("stEditsKept"); button.disabled = false; }
    });
    ctx.setGuard(() => dirty);
    return bar;
  }
  const readOnlyNote = (key = "stReadOnlyRole") => h("div", { class: "mx-alert", role: "status" }, [icon("lock"), h("div", { class: "mx-alert-body" }, [h("span", { text: t(key, { role: t(S.roleKey(S.state.access?.role)) }) })])]);
  const card = (titleKey, children, extra = "") => h("section", { class: "st-card" + extra }, [titleKey ? h("h2", { i18n: titleKey }) : null, ...children]);

  // ------------------------------------------------------------------ Studio settings pages (studio/settings)
  const FIELDS = {
    general: [
      { field: "analyticsRange", kind: "select", key: "stDefaultRange", items: () => [{ value: "7", key: "stLast7" }, { value: "28", key: "stLast28" }, { value: "90", key: "stLast90" }, { value: "365", key: "stLast365" }] },
      { field: "contentSort", kind: "select", key: "stDefaultSort", items: () => [{ value: "newest", key: "stSortNewest" }, { value: "oldest", key: "stSortOldest" }, { value: "views", key: "stSortViews" }, { value: "title", key: "stSortTitle" }] },
    ],
    upload: [
      { field: "title", kind: "text", key: "stDefaultTitle", max: 100 },
      { field: "description", kind: "textarea", key: "stDefaultDescription", max: 5000 },
      { field: "tags", kind: "tags", key: "stDefaultTags", help: "stTagsHelp" },
      { field: "visibility", kind: "select", key: "stDefaultVisibility", items: () => ["draft", "private", "unlisted", "followers_only", "public"].map((value) => ({ value, key: S.visibilityKey(value), icon: S.visibilityIcon(value) })) },
      { field: "category", kind: "select", key: "stCategory", items: () => S.categoryItems() },
      { field: "language", kind: "select", key: "stVideoLanguage", items: () => S.languageItems() },
      { field: "license", kind: "select", key: "stLicense", items: () => S.licenseItems() },
    ],
    audience: [
      { field: "madeForKids", kind: "switch", key: "stMadeForKids", sub: "stMadeForKidsDefaultHelp" },
      { field: "ageRestricted", kind: "switch", key: "stAgeRestricted", sub: "stAgeRestrictedHelp" },
      { field: "paidPromotion", kind: "switch", key: "stPaidPromotion", sub: "stPaidPromotionHelp" },
      { field: "syntheticContent", kind: "switch", key: "stSyntheticContent", sub: "stSyntheticContentHelp" },
    ],
    comments: [
      { field: "commentsEnabled", kind: "switch", key: "stCommentsOn", sub: "stCommentsDefaultHelp" },
      { field: "commentModeration", kind: "select", key: "stCommentModeration", items: () => S.moderationItems() },
      { field: "showCounts", kind: "switch", key: "stShowCounts", sub: "stShowCountsHelp" },
    ],
    captions: [
      { field: "autoCaptions", kind: "switch", key: "stAutoCaptionsDefault", sub: "stAutoCaptionsDefaultHelp" },
      { field: "defaultCaptions", kind: "switch", key: "stCaptionsOnByDefault", sub: "stCaptionsOnByDefaultHelp" },
      { field: "captionLanguage", kind: "select", key: "stCaptionLanguage", items: () => S.languageItems() },
    ],
    playback: [
      { field: "allowEmbedding", kind: "switch", key: "stAllowEmbedding", sub: "stAllowEmbeddingHelp" },
      { field: "allowDownload", kind: "switch", key: "stAllowDownload", sub: "stAllowDownloadHelp" },
      { field: "allowClips", kind: "switch", key: "stAllowClips", sub: "stAllowClipsHelp" },
    ],
    publishing: [
      { field: "notifyFollowers", kind: "switch", key: "stNotifyFollowers", sub: "stNotifyFollowersHelp" },
      { field: "autoChapters", kind: "switch", key: "stAutoChapters", sub: "stAutoChaptersHelp" },
      { field: "endScreensEnabled", kind: "switch", key: "stEndScreensOn", sub: "stEndScreensOnHelp" },
    ],
  };
  const PAGE_HELP = { general: "stSetGeneralHelp", upload: "stSetUploadHelp", audience: "stSetAudienceHelp", comments: "stSetCommentsHelp", captions: "stSetCaptionsHelp", playback: "stSetPlaybackHelp", publishing: "stSetPublishingHelp" };

  async function studioSettingsPage(ctx, panel, page) {
    panel.append(S.skeleton(5));
    let data;
    try { data = await S.settings(); }
    catch (error) { if (S.aborted(error) || !ctx.alive()) return; S.failure(panel, error, "stErrLoadSettings", ctx.rerender); return; }
    if (!ctx.alive()) return;
    const saved = { ...data.settings[page] };
    const draft = {};
    const editable = data.canEdit;
    const sameValue = (a, b) => JSON.stringify(a) === JSON.stringify(b);
    const set = (field, value) => { if (sameValue(value, saved[field])) delete draft[field]; else draft[field] = value; bar.mark(Object.keys(draft).length > 0); };
    const bar = saveBar(ctx, async () => {
      const result = await api("studio/settings", { method: "PATCH", body: { channelId: ctx.channelId, page, values: draft } });
      if (ctx.channelId === S.state.channelId) S.state.settings = result;
      Object.assign(saved, result.settings[page]);
      Object.keys(draft).forEach((key) => delete draft[key]);
    }, { disabled: !editable });
    const controls = FIELDS[page].map((item) => {
      const value = saved[item.field];
      if (item.kind === "switch") return S.switchRow(item.key, { sub: item.sub, checked: Boolean(value), disabled: !editable, onChange: (checked) => set(item.field, checked) });
      if (item.kind === "select") return S.select(item.key, { value: value ?? "", items: item.items(), disabled: !editable, onChange: (next) => set(item.field, next) });
      if (item.kind === "tags") { const tags = S.tagsInput(item.key, { value: value || [], help: item.help, onChange: (next) => set(item.field, next) }); if (!editable) tags.querySelector("input").disabled = true; return tags; }
      const input = S.textInput(item.key, { value: value || "", max: item.max, multiline: item.kind === "textarea", onInput: (next) => set(item.field, next) });
      input.input.readOnly = !editable;
      return input;
    });
    panel.replaceChildren(...[h("h2", { i18n: PAGES.find((item) => item.value === page).key }), h("p", { class: "st-muted", style: "margin:0", i18n: PAGE_HELP[page] }), editable ? null : readOnlyNote(), h("div", { class: "st-form" }, controls)].filter(Boolean));
    panel.after(bar);
  }

  // ------------------------------------------------------------------ Channel (country, language)
  function channelPage(ctx, panel) {
    const channel = S.channel();
    const editable = S.can("profile");
    const draft = {};
    const set = (field, value) => { if (value === (channel[field] || "")) delete draft[field]; else draft[field] = value; bar.mark(Object.keys(draft).length > 0); };
    const bar = saveBar(ctx, async () => {
      await api("channel", { method: "PATCH", body: { channelId: ctx.channelId, ...draft } });
      Object.assign(channel, draft);
      Object.keys(draft).forEach((key) => delete draft[key]);
      await S.loadAccess(ctx.channelId);
    }, { disabled: !editable });
    panel.append(...[h("h2", { i18n: "stSetChannel" }), h("p", { class: "st-muted", style: "margin:0", i18n: "stSetChannelHelp" }), editable ? null : readOnlyNote(), h("div", { class: "st-form" }, [
      S.select("stCountry", { value: channel.country || "", items: S.countryItems(), disabled: !editable, onChange: (value) => set("country", value) }),
      S.select("stChannelLanguage", { value: channel.language || "", items: S.languageItems(), disabled: !editable, onChange: (value) => set("language", value) }),
      h("dl", { class: "st-facts" }, [
        h("div", {}, [h("dt", { i18n: "stChannelId" }), h("dd", {}, [h("bdi", { text: channel.id })])]),
        h("div", {}, [h("dt", { i18n: "stHandle" }), h("dd", {}, [h("bdi", { text: "@" + channel.username })])]),
        h("div", {}, [h("dt", { i18n: "stJoined" }), h("dd", { text: channel.joinedAt ? fmt.date(channel.joinedAt) : "—" })]),
        h("div", {}, [h("dt", { i18n: "stFollowers" }), h("dd", { text: fmt.number(channel.followerCount) })]),
      ]),
      h("a", { class: "mx-btn mx-btn-glass", style: "justify-self:start", href: S.href(S.BASE + "/customization") }, [icon("palette"), h("span", { i18n: "stEditProfileBranding" })]),
    ])].filter(Boolean));
    panel.after(bar);
  }

  // ------------------------------------------------------------------ Permissions (8 roles)
  async function invitationsCard(ctx) {
    const box = card("stInvitationsForYou", [S.skeleton(2)]);
    const load = async () => {
      try {
        const data = await api("channel/invitations", { signal: ctx.signal });
        if (!ctx.alive()) return;
        const invites = data.invites || [];
        if (!invites.length) { box.hidden = true; return; }
        box.hidden = false;
        box.replaceChildren(...[h("h2", { i18n: "stInvitationsForYou" }), ...invites.map((invite) => {
          const error = h("p", { class: "st-field-error", role: "alert" });
          const respond = async (action, button) => {
            button.disabled = true;
            try {
              await api("channel/permissions", { method: "POST", body: { channelId: invite.channelId, action } });
              S.toast(t(action === "accept" ? "stInviteAccepted" : "stInviteDeclined", { name: invite.channelName || "" }), "success");
              if (action === "accept") await S.refreshChannels();
              await load();
            } catch (failure) { error.textContent = errorText(failure, action === "accept" ? "stErrInviteAccept" : "stErrInviteDecline"); button.disabled = false; }
          };
          const accept = h("button", { type: "button", class: "mx-btn mx-btn-filled" }, [icon("check"), h("span", { i18n: "stAccept" })]);
          const decline = h("button", { type: "button", class: "mx-btn mx-btn-glass" }, [icon("x"), h("span", { i18n: "stDecline" })]);
          accept.addEventListener("click", () => respond("accept", accept));
          decline.addEventListener("click", () => respond("decline", decline));
          return h("div", { class: "st-stack", style: "gap:8px" }, [h("p", { style: "margin:0", text: t("stInviteFrom", { name: invite.channelName || t("stAChannel"), role: t(S.roleKey(invite.role)) }) }), h("p", { class: "st-muted", style: "margin:0", text: t("stInviteExpires", { date: fmt.date(invite.expiresAt) }) }), h("div", { class: "st-row" }, [accept, decline]), error]);
        })].filter(Boolean));
      } catch (error) { if (!S.aborted(error) && ctx.alive()) S.failure(box, error, "stErrLoadInvites", load); }
    };
    void load();
    return box;
  }
  const roleItems = (roles, allowOwner) => roles.filter((role) => allowOwner || role !== "owner").sort((a, b) => ROLE_ORDER.indexOf(a) - ROLE_ORDER.indexOf(b)).map((role) => ({ value: role, key: S.roleKey(role), sub: t("stRoleHelp_" + role) }));
  // What each role can do: every permission, allowed or not, from the server's own list (studio/access)
  const ROLE_ICONS = { primaryOwner: "crown", owner: "key-round", manager: "briefcase-business", editor: "pencil-ruler", limitedEditor: "pencil", subtitleEditor: "captions", viewer: "chart-column", limitedViewer: "eye", moderator: "shield-check" };
  const ABILITIES = [
    ["stCapUpload", "upload"], ["stCapEdit", "content"], ["stCapPublish", "publish"], ["stCapCaptions", "captions"], ["stCapModerate", "moderate"], ["stCapAnalytics", "analytics"],
    ["stCapRevenue", "revenue"], ["stCapProfile", "profile"], ["stCapTidy", "tidy"], ["stCapRemove", "remove"], ["stCapPermissions", "permissions"], ["stCapOwnership", null],
  ];
  function showRoles() {
    const all = S.state.access?.roles || {}, mine = S.state.access?.role;
    const line = (key, allowed) => h("li", { class: "st-ability" + (allowed ? " is-allowed" : "") }, [icon(allowed ? "check" : "x"), h("span", { i18n: key })]);
    const list = (titleKey, items, allowed) => (items.length ? h("section", {}, [h("h3", { i18n: titleKey }), h("ul", { class: "st-abilities" }, items.map((key) => line(key, allowed)))]) : null);
    const roles = ["primaryOwner", ...ROLE_ORDER].map((role) => {
      const rights = all[role] || [], yes = [], no = [];
      for (const [key, right] of ABILITIES) {
        if (right ? rights.includes(right) : role === "primaryOwner") yes.push(key === "stCapUpload" && !rights.includes("content") ? "stCapUploadLimited" : key);
        else no.push(key);
      }
      return h("details", { open: role === mine }, [
        h("summary", {}, [
          h("span", { class: "mx-avatar mx-avatar-sm st-role-icon", "aria-hidden": "true" }, [icon(ROLE_ICONS[role])]),
          h("span", {}, [h("span", { class: "st-list-title", i18n: S.roleKey(role) }), role === mine ? h("span", { class: "mu-badge st-role-mine", i18n: "stYourRole" }) : null].filter(Boolean)),
          h("span", { class: "mx-accordion-chevron" }, [icon("chevron-down")]),
        ]),
        h("div", { class: "mx-accordion-body st-role-body" }, [h("p", { i18n: "stRoleHelp_" + role }), list("stCanDo", yes, true), list("stCantDo", no, false)].filter(Boolean)),
      ]);
    });
    S.dialog({ title: "stWhatRolesCanDo", icon: "shield-check", narrow: false, body: [h("div", { class: "mx-accordion st-roles", "data-single": "" }, roles)] }).open();
  }
  async function permissionsPage(ctx, panel) {
    panel.before(await invitationsCard(ctx));
    panel.append(h("h2", { i18n: "stSetPermissions" }), h("p", { class: "st-muted", style: "margin:0", i18n: "stSetPermissionsHelp" }));
    panel.append(h("button", { type: "button", class: "mx-btn mx-btn-tonal", style: "justify-self:start", "aria-haspopup": "dialog", onClick: () => showRoles() }, [icon("shield-question-mark"), h("span", { i18n: "stWhatRolesCanDo" })]));
    if (!S.can("permissions")) { panel.append(readOnlyNote("stPermissionsLimited")); return; }
    const list = h("div", { class: "st-stack", style: "gap:4px" }, [S.skeleton(3)]);
    const email = S.textInput("stInviteEmail", { type: "email", max: 254, autocomplete: "email" });
    let inviteRole = "editor";
    let roles = ROLE_ORDER;
    const roleSelect = S.select("stRole", { value: inviteRole, items: roleItems(roles, isPrimary()), onChange: (value) => { inviteRole = value; } });
    const invite = h("button", { type: "button", class: "mx-btn mx-btn-filled", style: "justify-self:start" }, [icon("user-plus"), h("span", { i18n: "stSendInvite" })]);
    panel.append(h("div", { class: "st-form" }, [h("div", { class: "st-field-row" }, [email, roleSelect]), invite]), h("h3", { i18n: "stPeopleWithAccess" }), list);
    async function load() {
      try {
        const data = await api("channel/permissions", { query: { channelId: ctx.channelId }, signal: ctx.signal });
        if (!ctx.alive()) return;
        roles = (data.roles || ROLE_ORDER).filter((role) => ROLE_ORDER.includes(role));
        roleSelect.setItems(roleItems(roles, isPrimary()));
        roleSelect.box.value = inviteRole;
        const rows = [h("div", { class: "st-member" }, [S.avatar(S.state.account?.displayName || S.state.account?.email || "", S.state.account?.picture, "md"), h("span", { class: "st-list-text" }, [h("span", { class: "st-list-title", i18n: data.role === "primaryOwner" ? "stYou" : "stPrimaryOwner" }), h("span", { class: "st-list-sub", i18n: "stRole_primaryOwner" })]), h("span"), h("span")])];
        if (data.role !== "primaryOwner") rows.length = 0;
        const memberRow = (item, pending) => {
          const error = h("p", { class: "st-field-error", role: "alert", style: "grid-column:1/-1" });
          const lockedOwner = !isPrimary() && item.role === "owner";
          const choose = S.select(pending ? "stInvitedAs" : "stRole", { value: item.role, items: roleItems(roles, isPrimary() || item.role === "owner"), disabled: pending || lockedOwner, onChange: async (next) => {
            const previous = item.role;
            try { await api("channel/permissions", { method: "POST", body: { channelId: ctx.channelId, action: "change", memberId: item.memberId, role: next } }); item.role = next; error.textContent = ""; S.toast(t("stRoleChanged", { role: t(S.roleKey(next)) }), "success"); }
            catch (failure) { choose.box.value = previous; error.textContent = errorText(failure, "stErrRoleChange"); }
          } });
          const remove = h("button", { type: "button", class: "mx-icon-btn", disabled: lockedOwner, "aria-label": t(pending ? "stCancelInviteFor" : "stRemoveAccessFor", { name: item.email || item.memberId }) }, [icon(pending ? "x" : "user-minus")]);
          remove.addEventListener("click", async () => {
            if (!(await S.confirm({ title: t(pending ? "stCancelInviteTitle" : "stRemoveAccessTitle"), body: t(pending ? "stCancelInviteBody" : "stRemoveAccessBody", { name: item.email || item.memberId }), confirmLabel: t(pending ? "stCancelInvite" : "stRemoveAccess"), danger: true, icon: "user-minus" }))) return;
            try { await api("channel/permissions", { method: "POST", body: { channelId: ctx.channelId, action: pending ? "cancel" : "revoke", memberId: item.memberId } }); S.toast(t(pending ? "stInviteCanceled" : "stAccessRemoved"), "success"); await load(); }
            catch (failure) { error.textContent = errorText(failure, pending ? "stErrInviteCancel" : "stErrRemoveAccess"); }
          });
          const label = choose.querySelector(".st-field-label");
          label.classList.add("mx-visually-hidden");
          return h("div", { class: "st-member" }, [S.avatar(item.email || "?", "", "md"), h("span", { class: "st-list-text" }, [h("bdi", { class: "st-list-title", text: item.email || t("stUnknownMember") }), h("span", { class: "st-list-sub", text: pending ? t("stInvitePending", { date: fmt.date(item.expiresAt) }) : t(S.roleKey(item.role)) })]), choose, remove, error]);
        };
        rows.push(...(data.members || []).map((item) => memberRow(item, false)), ...(data.invites || []).map((item) => memberRow(item, true)));
        list.replaceChildren(...rows);
        if (!rows.length) list.append(h("p", { class: "st-muted", style: "margin:0", i18n: "stNoMembers" }));
      } catch (error) { if (!S.aborted(error) && ctx.alive()) S.failure(list, error, "stErrLoadMembers", load); }
    }
    invite.addEventListener("click", async () => {
      const address = email.input.value.trim();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)) { email.setError(t("stErrEmail")); email.input.focus(); return; }
      email.setError("");
      invite.disabled = true;
      try {
        await api("channel/permissions", { method: "POST", body: { channelId: ctx.channelId, action: "invite", email: address, role: inviteRole } });
        email.input.value = "";
        S.toast(t("stInviteSent", { email: address }), "success");
        await load();
      } catch (error) {
        email.setError(error.code === "account_unavailable" ? t("stErrNoAccountForEmail") : error.code === "invalid_membership" ? t("stErrAlreadyMember") : errorText(error, "stErrInvite"));
      } finally { invite.disabled = false; }
    });
    await load();
  }

  // ------------------------------------------------------------------ Community (moderation mode, blocked words)
  async function communityPage(ctx, panel) {
    panel.append(h("h2", { i18n: "stSetCommunity" }), h("p", { class: "st-muted", style: "margin:0", i18n: "stSetCommunityHelp" }));
    if (!S.can("moderate")) { panel.append(readOnlyNote("stModerationLimited")); return; }
    const body = h("div", { class: "st-form" }, [S.skeleton(3)]);
    panel.append(body);
    let data;
    try { data = await api("studio/community", { query: { channelId: ctx.channelId, state: "held" }, signal: ctx.signal }); }
    catch (error) { if (!S.aborted(error) && ctx.alive()) S.failure(body, error, "stErrLoadModeration", ctx.rerender); return; }
    if (!ctx.alive()) return;
    const saved = { mode: data.mode || "allow_all", words: data.words || [] };
    const draft = { ...saved, words: saved.words.slice() };
    const mark = () => bar.mark(draft.mode !== saved.mode || JSON.stringify(draft.words) !== JSON.stringify(saved.words));
    const bar = saveBar(ctx, async () => {
      if (draft.mode !== saved.mode) { await api("studio/community", { method: "PATCH", body: { channelId: ctx.channelId, action: "mode", mode: draft.mode } }); saved.mode = draft.mode; }
      if (JSON.stringify(draft.words) !== JSON.stringify(saved.words)) { await api("studio/community", { method: "PATCH", body: { channelId: ctx.channelId, action: "words", words: draft.words } }); saved.words = draft.words.slice(); }
    });
    body.replaceChildren(
      S.select("stChannelModeration", { value: draft.mode, items: S.moderationItems(), help: "stChannelModerationHelp", onChange: (value) => { draft.mode = value; mark(); } }),
      S.tagsInput("stBlockedWords", { value: draft.words, help: "stBlockedWordsHelp", onChange: (words) => { draft.words = words.map((word) => word.toLocaleLowerCase()); mark(); } }),
      h("p", { class: "st-muted", style: "margin:0", i18n: "stPlatformModerationNote" }),
    );
    panel.after(bar);
  }

  // ------------------------------------------------------------------ Privacy
  function privacyPage(ctx, panel) {
    const channel = S.channel();
    const draft = {};
    const saved = { visibility: channel.visibility || "public", contactVisible: channel.contactVisible !== false };
    const set = (field, value) => { if (value === saved[field]) delete draft[field]; else draft[field] = value; bar.mark(Object.keys(draft).length > 0); };
    const bar = saveBar(ctx, async () => {
      await api("channel", { method: "PATCH", body: { channelId: ctx.channelId, ...draft } });
      Object.assign(saved, draft);
      Object.keys(draft).forEach((key) => delete draft[key]);
      await S.loadAccess(ctx.channelId);
    }, { disabled: !S.can("profile") });
    panel.append(...[h("h2", { i18n: "stSetPrivacy" }), h("p", { class: "st-muted", style: "margin:0", i18n: "stSetPrivacyHelp" }), S.can("profile") ? null : readOnlyNote()].filter(Boolean));
    const form = h("div", { class: "st-form" });
    if (isPrimary()) form.append(S.radios("stChannelVisibility", { name: S.id("vis"), value: saved.visibility, items: [{ value: "public", key: "stChannelPublic", sub: "stChannelPublicHelp", icon: "globe" }, { value: "hidden", key: "stChannelHidden", sub: "stChannelHiddenHelp", icon: "eye-off" }], onChange: (value) => set("visibility", value) }));
    else form.append(...[h("dl", { class: "st-facts" }, [h("div", {}, [h("dt", { i18n: "stChannelVisibility" }), h("dd", { i18n: saved.visibility === "hidden" ? "stChannelHidden" : "stChannelPublic" })])]), h("p", { class: "st-muted", style: "margin:0", i18n: "stVisibilityOwnerOnly" })].filter(Boolean));
    if (channel.contactEmail !== undefined) form.append(S.switchRow("stShowContactEmail", { sub: "stShowContactEmailHelp", checked: saved.contactVisible, disabled: !S.can("profile"), onChange: (value) => set("contactVisible", value) }));
    form.append(h("p", { class: "st-muted", style: "margin:0", i18n: "stPrivacyEncryptionNote" }));
    panel.append(form);
    panel.after(bar);
  }

  // ------------------------------------------------------------------ Eligibility (standing, verification)
  async function eligibilityPage(ctx, panel) {
    const channel = S.channel();
    const restricted = channel.restrictedUntil && Date.parse(channel.restrictedUntil) > Date.now();
    const standing = channel.status === "suspended" ? ["stStandingSuspended", "error", "octagon-x"] : restricted ? ["stStandingRestricted", "warn", "triangle-alert"] : channel.strikes || channel.warnings ? ["stStandingWarnings", "warn", "triangle-alert"] : ["stStandingGood", "ok", "circle-check"];
    panel.append(...[h("h2", { i18n: "stSetEligibility" }), h("p", { class: "st-muted", style: "margin:0", i18n: "stSetEligibilityHelp" }), h("dl", { class: "st-facts" }, [
      h("div", {}, [h("dt", { i18n: "stStanding" }), h("dd", {}, [S.status(standing[0], standing[1], standing[2])])]),
      restricted ? h("div", {}, [h("dt", { i18n: "stRestrictedUntil" }), h("dd", { text: fmt.dateTime(channel.restrictedUntil) })]) : null,
      h("div", {}, [h("dt", { i18n: "stWarnings" }), h("dd", { text: fmt.number(channel.warnings) })]),
      h("div", {}, [h("dt", { i18n: "stStrikes" }), h("dd", { text: fmt.number(channel.strikes) })]),
      // Strikes expire: the soonest one to expire, and how long strikes last
      channel.activeStrikes?.length ? h("div", {}, [h("dt", { i18n: "stStrikeNextExpiry" }), h("dd", { text: fmt.date(channel.activeStrikes[0].expiresAt) })]) : null,
      h("div", {}, [h("dt", { i18n: "stVerified" }), h("dd", {}, [channel.verified ? S.status("stVerifiedYes", "ok", "badge-check") : h("span", { i18n: "stVerifiedNo" })])]),
    ]), h("p", { class: "st-muted", style: "margin:0", text: t("stStrikesExpireHelp", { days: fmt.number(channel.strikeDays || 90) }) })].filter(Boolean));
    if (S.can("content")) panel.append(h("a", { class: "mx-btn mx-btn-glass", style: "justify-self:start", href: S.href(S.BASE + "/copyright") }, [icon("copyright"), h("span", { i18n: "stSeeActionsAppeals" })]));
    // SafeVideo status (safevideo.js): where the channel's videos can be seen with SafeVideo on
    let safeVideo = null;
    if (S.can("content") && S.safeVideoStatus) {
      safeVideo = S.safeVideoStatus.card(ctx);
      panel.after(safeVideo);
      if (location.hash === "#safevideo") requestAnimationFrame(() => safeVideo.scrollIntoView({ block: "start" }));
    }
    if (channel.verified) return;
    const verify = card("stVerification", [h("p", { class: "st-muted", style: "margin:0", i18n: "stVerificationHelp" })]);
    (safeVideo || panel).after(verify);
    if (!isPrimary()) { verify.append(h("p", { class: "st-muted", style: "margin:0", i18n: "stVerificationOwnerOnly" })); return; }
    const body = h("div", { class: "st-form" }, [S.skeleton(2)]);
    verify.append(body);
    const load = async () => {
      try {
        const data = await api("verification", { signal: ctx.signal });
        if (!ctx.alive()) return;
        const application = (data.applications || []).find((item) => item.channelId === ctx.channelId);
        if (application?.status === "pending") { body.replaceChildren(S.status("stVerificationPending", "info", "hourglass")); return; }
        if (!data.twoFactorEnabled) { body.replaceChildren(h("p", { style: "margin:0", i18n: "stVerificationNeeds2fa" }), h("a", { class: "mx-btn mx-btn-glass", style: "justify-self:start", href: "/account/security" }, [icon("shield-check"), h("span", { i18n: "stTurnOn2fa" })])); return; }
        const explanation = S.textInput("stVerificationWhy", { multiline: true, rows: 4, max: 4000 });
        const links = S.tagsInput("stVerificationLinks", { help: "stVerificationLinksHelp", max: 2048 });
        const submit = h("button", { type: "button", class: "mx-btn mx-btn-filled", style: "justify-self:start" }, [icon("send"), h("span", { i18n: "stApply" })]);
        const error = h("p", { class: "st-field-error", role: "alert" });
        submit.addEventListener("click", async () => {
          if (explanation.input.value.trim().length < 10) { explanation.setError(t("stErrTooShort")); return; }
          submit.disabled = true;
          try { await api("verification", { method: "POST", body: { channelId: ctx.channelId, explanation: explanation.input.value.trim(), links: links.get() } }); S.toast(t("stVerificationSent"), "success"); await load(); }
          catch (failure) { error.textContent = errorText(failure, "stErrVerification"); submit.disabled = false; }
        });
        // A declined request: the owner sees it (with the moderator's note) and can apply again
        const declined = application?.status === "declined" ? h("div", { class: "mx-alert mx-alert-warning", role: "status" }, [icon("info"), h("div", { class: "mx-alert-body" }, [h("strong", { class: "mx-alert-title", i18n: "stVerificationDeclined" }), application.note ? h("span", { dir: "auto", text: application.note }) : h("span", { i18n: "stVerificationDeclinedBody" })])]) : null;
        body.replaceChildren(...[declined, explanation, links, error, submit].filter(Boolean));
      } catch (error) { if (!S.aborted(error) && ctx.alive()) S.failure(body, error, "stErrLoadVerification", load); }
    };
    await load();
  }

  // ------------------------------------------------------------------ Transfer ownership
  const reauthText = (error, key) => (error.code === "reauthentication_required" ? t("stErrReauth") : errorText(error, key));
  async function transferPage(ctx, panel) {
    panel.append(h("h2", { i18n: "stSetTransfer" }), h("p", { class: "st-muted", style: "margin:0", i18n: "stSetTransferHelp" }));
    if (!S.can("permissions")) { panel.append(readOnlyNote("stTransferOwnerOnly")); return; }
    const body = h("div", { class: "st-form" }, [S.skeleton(2)]);
    panel.append(body);
    const act = async (action, memberId, button) => {
      button.disabled = true;
      try {
        await api("channel/transfer", { method: "POST", body: { channelId: ctx.channelId, action, memberId } });
        S.toast(t("stTransfer_" + action), "success");
        if (action === "accept") { await S.refreshChannels(ctx.channelId); await S.loadAccess(ctx.channelId); S.paintChrome(); }
        ctx.rerender();
      } catch (error) { body.querySelector("[data-transfer-error]").textContent = reauthText(error, "stErrTransfer"); button.disabled = false; }
    };
    try {
      const data = await api("channel/permissions", { query: { channelId: ctx.channelId }, signal: ctx.signal });
      if (!ctx.alive()) return;
      const error = h("p", { class: "st-field-error", role: "alert", "data-transfer-error": "" });
      const transfer = data.transfer;
      if (transfer?.canAccept) {
        const accept = h("button", { type: "button", class: "mx-btn mx-btn-filled", style: "justify-self:start" }, [icon("check"), h("span", { i18n: "stAcceptOwnership" })]);
        accept.addEventListener("click", () => act("accept", undefined, accept));
        body.replaceChildren(h("p", { style: "margin:0", i18n: "stTransferOffered" }), accept, error);
      } else if (data.role !== "primaryOwner") {
        body.replaceChildren(h("p", { class: "st-muted", style: "margin:0", i18n: "stTransferOwnerOnly" }));
      } else if (transfer) {
        const recipient = (data.members || []).find((item) => item.memberId === transfer.recipient);
        const cancel = h("button", { type: "button", class: "mx-btn mx-btn-glass", style: "justify-self:start" }, [icon("x"), h("span", { i18n: "stCancelTransfer" })]);
        cancel.addEventListener("click", () => act("cancel", undefined, cancel));
        body.replaceChildren(h("p", { style: "margin:0", text: t("stTransferPending", { name: recipient?.email || transfer.recipient }) }), cancel, error);
      } else {
        const owners = (data.members || []).filter((item) => item.role === "owner");
        if (!owners.length) { body.replaceChildren(h("p", { class: "st-muted", style: "margin:0", i18n: "stTransferNeedsOwner" }), h("a", { class: "mx-btn mx-btn-glass", style: "justify-self:start", href: S.href(S.BASE + "/settings/permissions") }, [icon("user-cog"), h("span", { i18n: "stSetPermissions" })])); return; }
        let chosen = owners[0].memberId;
        const pick = S.select("stNewPrimaryOwner", { value: chosen, items: owners.map((item) => ({ value: item.memberId, label: item.email || item.memberId })), onChange: (value) => { chosen = value; } });
        const offer = h("button", { type: "button", class: "mx-btn mx-btn-filled", style: "justify-self:start" }, [icon("arrow-right-left"), h("span", { i18n: "stOfferTransfer" })]);
        offer.addEventListener("click", async () => {
          const name = owners.find((item) => item.memberId === chosen)?.email || chosen;
          if (await S.confirm({ title: t("stOfferTransferTitle"), body: t("stOfferTransferBody", { name }), confirmLabel: t("stOfferTransfer"), danger: true, icon: "arrow-right-left" })) await act("offer", chosen, offer);
        });
        body.replaceChildren(pick, h("p", { class: "st-muted", style: "margin:0", i18n: "stTransferExpiry" }), offer, error);
      }
    } catch (error) { if (!S.aborted(error) && ctx.alive()) S.failure(body, error, "stErrLoadTransfer", ctx.rerender); }
  }

  // ------------------------------------------------------------------ Remove channel
  function removePage(ctx, panel) {
    const channel = S.channel();
    panel.classList.add("st-danger");
    panel.append(h("h2", { i18n: "stSetRemove" }), h("p", { style: "margin:0", i18n: "stSetRemoveHelp" }));
    if (!isPrimary()) { panel.append(readOnlyNote("stRemoveOwnerOnly")); return; }
    const confirmName = S.textInput(t("stTypeChannelName", { name: channel.name }), { autocomplete: "off" });
    const remove = h("button", { type: "button", class: "mx-btn mx-btn-filled is-danger", style: "justify-self:start", disabled: true }, [icon("trash-2"), h("span", { i18n: "stRemoveChannel" })]);
    const error = h("p", { class: "st-field-error", role: "alert" });
    confirmName.input.addEventListener("input", () => { remove.disabled = confirmName.input.value !== channel.name; });
    remove.addEventListener("click", async () => {
      if (!(await S.confirm({ title: t("stRemoveChannelTitle"), body: t("stRemoveChannelBody", { name: channel.name }), confirmLabel: t("stRemoveChannel"), danger: true, icon: "trash-2" }))) return;
      remove.disabled = true;
      try {
        await api("channel", { method: "DELETE", query: { id: ctx.channelId }, body: { confirmation: confirmName.input.value } });
        S.toast(t("stChannelRemoved", { name: channel.name }), "success");
        try { localStorage.removeItem("svp-studio-channel"); } catch { /* optional */ }
        await S.refreshChannels();
        const next = S.state.channels[0]?.id || "";
        await S.navigate(next ? S.BASE + "?channel=" + encodeURIComponent(next) : S.BASE + "/create-channel");
        if (next) await S.selectChannel(next);
      } catch (failure) { error.textContent = reauthText(failure, "stErrRemoveChannel"); remove.disabled = false; }
    });
    panel.append(h("div", { class: "st-form" }, [h("p", { class: "st-muted", style: "margin:0", i18n: "stRemoveKeepsAudit" }), confirmName, error, remove]));
  }

  // ------------------------------------------------------------------ section
  async function render(ctx) {
    const page = PAGES.some((item) => item.value === ctx.route.parts[0]) ? ctx.route.parts[0] : "general";
    const nav = h("nav", { class: "st-card st-settings-nav", "aria-label": t("stSettingsPages") }, [h("ul", { class: "st-list" }, PAGES.map((item) => h("li", {}, [h("a", { class: "st-list-item", href: S.href(S.BASE + "/settings/" + item.value), "aria-current": item.value === page ? "page" : null }, [icon(item.icon), h("span", { class: "st-list-title", i18n: item.key })])])))]);
    const panel = h("section", { class: "st-card", "aria-labelledby": S.id("set") });
    const column = h("div", { class: "st-stack", style: "gap:var(--st-gap);min-inline-size:0" }, [panel]);
    ctx.view.append(h("header", { class: "st-page-head" }, [h("div", {}, [h("h1", { i18n: "stSettings" }), h("p", { text: S.channel().name })])]), h("div", { class: "st-settings" }, [nav, column]));
    ctx.setTitle("stSettings", t(PAGES.find((item) => item.value === page).key));
    if (FIELDS[page]) await studioSettingsPage(ctx, panel, page);
    else if (page === "channel") channelPage(ctx, panel);
    else if (page === "permissions") await permissionsPage(ctx, panel);
    else if (page === "community") await communityPage(ctx, panel);
    else if (page === "privacy") privacyPage(ctx, panel);
    else if (page === "eligibility") await eligibilityPage(ctx, panel);
    else if (page === "transfer") await transferPage(ctx, panel);
    else removePage(ctx, panel);
    const heading = panel.querySelector("h2");
    if (heading) { heading.id = panel.getAttribute("aria-labelledby"); }
  }
  S.register("settings", { title: "stSettings", render });
  S.settingsPages = PAGES;
})();
