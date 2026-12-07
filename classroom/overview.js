// Munetios Classroom public overview. "Open Classroom" goes to the app when signed in, or to sign-in first.
(function () {
  "use strict";
  const icon = name => `<span class="mu-icon" aria-hidden="true">${name}</span>`;
  const work = (t, esc, title, status, badge) =>
    `<div class="mu-row"><span class="mu-icon-circle">${icon("assignment")}</span><div class="mu-row-info"><span class="mu-row-title">${esc(t(title))}</span><span class="mu-row-subtitle">${esc(t("cr_demoDue"))}</span></div><span class="mu-badge ${badge}">${esc(t(status))}</span></div>`;
  window.MunetiosOverview = {
    app: "classroom", name: "Munetios Classroom", short: "Classroom", logo: "/classroom/munetios-classroom-logo-192.png",
    continueTo: "/classroom/", openHref: "/classroom/", openKey: "cr_open",
    secondary: { key: "cr_open", href: "/signin?continue=" + encodeURIComponent("/classroom/") },
    nav: [["overview", "nav_overview"], ["features", "nav_features"], ["teachers", "nav_teachers"], ["students", "nav_students"], ["schools", "nav_schools"], ["help", "nav_help"]],
    hero: {
      title: "cr_heroTitle", text: "cr_heroText",
      demo: (t, esc) => `<div class="mu-demo-window" inert aria-hidden="true">
        <div class="mu-demo-window-bar">${icon("school")}<span>${esc(t("cr_demoClasswork"))}</span></div>
        <div class="mu-demo-window-body">
          ${work(t, esc, "cr_demoAssignment", "cr_demoTurnedIn", "mu-badge-success")}
          ${work(t, esc, "cr_f_quizzes", "cr_demoGraded", "")}
          ${work(t, esc, "cr_f_rubrics", "cr_demoMissing", "mu-badge-danger")}
        </div></div>`,
    },
    sections: [
      { id: "features", title: "featuresTitle", text: "cr_featuresText", features: [
        ["forum", "cr_f_stream", "cr_f_streamText"], ["assignment", "cr_f_classwork", "cr_f_classworkText"], ["quiz", "cr_f_quizzes", "cr_f_quizzesText"],
        ["rubric", "cr_f_rubrics", "cr_f_rubricsText"], ["grading", "cr_f_gradebook", "cr_f_gradebookText"], ["calendar_month", "cr_f_calendar", "cr_f_calendarText"],
        ["apps", "cr_f_apps", "cr_f_appsText"],
      ] },
      { id: "teachers", title: "cr_teachersTitle", text: "cr_teachersText", eyebrow: "co_present", list: ["cr_teachers1", "cr_teachers2", "cr_teachers3", "cr_teachers4", "cr_teachers5"] },
      { id: "students", title: "cr_studentsTitle", text: "cr_studentsText", eyebrow: "backpack", reversed: true, list: ["cr_students1", "cr_students2", "cr_students3", "cr_students4", "cr_students5"] },
      { id: "schools", title: "cr_schoolsTitle", text: "cr_schoolsText", eyebrow: "apartment", list: ["cr_schools1", "cr_schools2", "cr_schools3", "cr_schools4"] },
      { id: "privacy", title: "privacyTitle", text: "cr_privacyText", features: [
        ["block", "cr_p_ads", "cr_p_adsText"], ["lock_person", "cr_p_private", "cr_p_privateText"], ["lock", "cr_p_encryption", "cr_p_encryptionText"],
        ["person_search", "cr_p_minimal", "cr_p_minimalText"], ["gavel", "cr_p_laws", "cr_p_lawsText"],
      ] },
    ],
    faq: [["cr_q1", "cr_a1"], ["cr_q2", "cr_a2"], ["cr_q3", "cr_a3"], ["cr_q4", "cr_a4"], ["cr_q5", "cr_a5"]],
    help: { category: "classroom", links: [["cr_h1", "classroom-create-class"], ["cr_h2", "classroom-join-class"], ["cr_h3", "classroom-create-assignment"], ["cr_h4", "classroom-grade-return"], ["cr_h5", "classroom-gradebook"]] },
  };
})();
