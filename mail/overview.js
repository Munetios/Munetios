// Munetios Mail public overview (shown to signed-out visitors instead of the sign-in page).
(function () {
  "use strict";
  const icon = name => `<span class="mu-icon" aria-hidden="true">${name}</span>`;
  const row = (t, esc, sender, subject, badge, badgeClass) =>
    `<div class="mu-row"><span class="mu-avatar" aria-hidden="true">${esc(sender[0])}</span><div class="mu-row-info"><span class="mu-row-title" translate="no">${esc(sender)}</span><span class="mu-row-subtitle">${esc(t(subject))}</span></div><span class="mu-badge ${badgeClass}">${esc(t(badge))}</span></div>`;
  window.MunetiosOverview = {
    app: "mail", name: "Munetios Mail", short: "Mail", logo: "/wiki/images/logos/mail.png",
    continueTo: "/mail/", openHref: "/mail/",
    secondary: { key: "createAccount", href: "/signin?mode=signup&continue=" + encodeURIComponent("/mail/") },
    nav: [["overview", "nav_overview"], ["features", "nav_features"], ["ai", "mail_aiTitle"], ["privacy", "nav_privacy"], ["customization", "nav_customization"], ["help", "nav_help"]],
    hero: {
      title: "mail_heroTitle", text: "mail_heroText",
      demo: (t, esc) => `<div class="mu-demo-window" inert aria-hidden="true">
        <div class="mu-demo-window-bar">${icon("inbox")}<span>${esc(t("mail_demoPrimary"))}</span><span class="mu-badge mu-badge-success">${icon("shield")}${esc(t("mail_demoTrackers"))}</span></div>
        <div class="mu-demo-window-body">
          ${row(t, esc, "Sam Ortiz", "mail_demoSubject1", "mail_demoVerified", "mu-badge-success")}
          ${row(t, esc, "Skyway Travel", "mail_demoSubject2", "mail_demoUpdates", "")}
          ${row(t, esc, "Northwind Shop", "mail_demoSubject3", "mail_demoPromotions", "")}
        </div></div>`,
    },
    sections: [
      { id: "features", title: "featuresTitle", text: "mail_featuresText", features: [
        ["alternate_email", "mail_f_address", "mail_f_addressText"], ["cloud", "mail_f_storage", "mail_f_storageText"], ["folder_open", "mail_f_organize", "mail_f_organizeText"],
        ["code", "mail_f_html", "mail_f_htmlText"], ["attach_file", "mail_f_attach", "mail_f_attachText"], ["edit_note", "mail_f_write", "mail_f_writeText"],
      ] },
      { id: "ai", title: "mail_aiTitle", text: "mail_aiText", features: [
        ["auto_awesome", "mail_aiOverview", "mail_aiOverviewText"], ["edit_note", "mail_aiWrite", "mail_aiWriteText"],
      ] },
      { id: "privacy", title: "privacyTitle", text: "mail_privacyText", features: [
        ["block", "mail_p_ads", "mail_p_adsText"], ["visibility_off", "mail_p_trackers", "mail_p_trackersText"], ["verified_user", "mail_p_senders", "mail_p_sendersText"],
        ["link_off", "mail_p_links", "mail_p_linksText"], ["lock", "mail_p_encryption", "mail_p_encryptionText"],
      ] },
      { id: "customization", title: "mail_customTitle", text: "mail_customText", features: [
        ["palette", "mail_c_themes", "mail_c_themesText"], ["font_download", "mail_c_fonts", "mail_c_fontsText"], ["contrast", "mail_c_colors", "mail_c_colorsText"],
        ["view_quilt", "mail_c_layout", "mail_c_layoutText"], ["signature", "mail_c_signatures", "mail_c_signaturesText"],
      ] },
    ],
    faq: [["mail_q1", "mail_a1"], ["mail_q2", "mail_a2"], ["mail_q3", "mail_a3"], ["mail_q4", "mail_a4"], ["mail_q5", "mail_a5"], ["mail_q6", "mail_a6"]],
    help: { category: "mail", links: [["mail_h1", "mail-get-started"], ["mail_h2", "mail-folders-labels"], ["mail_h3", "mail-trackers-images"], ["mail_h4", "mail-themes-fonts"], ["mail_h5", "mail-full-mailbox"]] },
  };
})();
