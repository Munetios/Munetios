// Munetios WebFilter public overview (webfilter.munetios.com and /webfilter/welcome).
// Signed-out visitors to the dashboard are sent here; signed-in visitors see "Open dashboard".
(function () {
  "use strict";
  const icon = name => `<span class="mu-icon" aria-hidden="true">${name}</span>`;
  const rule = (t, esc, site, action, danger) =>
    `<div class="mu-row"><span class="mu-icon-circle${danger ? " mu-icon-circle-danger" : ""}">${icon(danger ? "block" : "check_circle")}</span><div class="mu-row-info"><span class="mu-row-title" translate="no">${esc(site)}</span><span class="mu-row-subtitle">${esc(t(action))}</span></div><label class="mu-switch"><input type="checkbox" checked tabindex="-1"><span class="mu-switch-track"></span></label></div>`;
  const classDemo = (t, esc) => `<div class="mu-demo-window" inert aria-hidden="true">
    <div class="mu-demo-window-bar">${icon("school")}<span translate="no">${esc(t("wf_demoClass"))}</span></div>
    <div class="mu-demo-window-body">
      ${rule(t, esc, "docs.example.edu", "wf_allow", false)}
      ${rule(t, esc, "games.example.com", "wf_block", true)}
      <div class="mu-row"><div class="mu-row-info"><span class="mu-row-title">${esc(t("wf_allowlist"))}</span></div><label class="mu-switch"><input type="checkbox" tabindex="-1"><span class="mu-switch-track"></span></label></div>
    </div></div>`;
  window.MunetiosOverview = {
    app: "webfilter", name: "Munetios WebFilter", short: "WebFilter", logo: "/webfilter/icons/icon-128.png",
    continueTo: "/webfilter/", openHref: "/webfilter/", openKey: "wf_open",
    nav: [["overview", "nav_overview"], ["features", "nav_features"], ["parents", "nav_parents"], ["schools", "nav_schools"], ["teachers", "nav_teachers"], ["help", "nav_help"]],
    hero: {
      title: "wf_heroTitle", text: "wf_heroText",
      demo: (t, esc) => `<div class="mu-demo-window" inert aria-hidden="true">
        <div class="mu-demo-window-bar">${icon("public")}<span>${esc(t("wf_demoGlobal"))}</span></div>
        <div class="mu-demo-window-body">
          ${rule(t, esc, "example.org/games", "wf_block", true)}
          ${rule(t, esc, "casino.example", "wf_hardBlock", true)}
          ${rule(t, esc, "encyclopedia.example", "wf_allow", false)}
        </div></div>`,
    },
    sections: [
      { id: "features", title: "featuresTitle", text: "wf_featuresText", features: [
        ["rule", "wf_f_sites", "wf_f_sitesText"], ["text_fields", "wf_f_keywords", "wf_f_keywordsText"], ["category", "wf_f_categories", "wf_f_categoriesText"],
        ["checklist", "wf_f_allowlist", "wf_f_allowlistText"], ["gpp_maybe", "wf_f_permissions", "wf_f_permissionsText"], ["travel_explore", "wf_f_check", "wf_f_checkText"],
        ["front_hand", "wf_f_requests", "wf_f_requestsText"], ["devices", "wf_f_devices", "wf_f_devicesText"], ["safety_check", "wf_f_safe", "wf_f_safeText"],
        ["extension", "wf_f_deploy", "wf_f_deployText"],
      ] },
      { id: "parents", title: "wf_parentsTitle", text: "wf_parentsText", eyebrow: "family_restroom", list: ["wf_parents1", "wf_parents2", "wf_parents3", "wf_parents4"] },
      { id: "schools", title: "wf_schoolsTitle", text: "wf_schoolsText", eyebrow: "apartment", reversed: true, list: ["wf_schools1", "wf_schools2", "wf_schools3", "wf_schools4"] },
      { id: "teachers", title: "wf_teachersTitle", text: "wf_teachersText", eyebrow: "co_present", list: ["wf_teachers1", "wf_teachers2", "wf_teachers3", "wf_teachers4", "wf_teachers5"], demo: classDemo },
      { id: "privacy", title: "privacyTitle", text: "wf_privacyText", features: [
        ["devices", "wf_p_devices", "wf_p_devicesText"], ["admin_panel_settings", "wf_p_scope", "wf_p_scopeText"], ["cloud_off", "wf_p_lookups", "wf_p_lookupsText"], ["key", "wf_p_keys", "wf_p_keysText"],
      ] },
    ],
    faq: [["wf_q1", "wf_a1"], ["wf_q2", "wf_a2"], ["wf_q3", "wf_a3"], ["wf_q4", "wf_a4"], ["wf_q5", "wf_a5"]],
    help: { category: "webfilter", links: [["wf_h1", "webfilter-install-extension"], ["wf_h2", "webfilter-block-allow"], ["wf_h3", "webfilter-allowlist-only"], ["wf_h4", "webfilter-remote-devices"], ["wf_h5", "webfilter-access-requests"]] },
  };
})();
