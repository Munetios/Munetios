// Education: students, teachers, Munetios Classroom (linked school), grade levels, and student safety.
import { t, formatDate } from "../i18n.js";
import { orgApi, classroom } from "../api.js";
import { h, icon, button, badge, pageHeader, section, loadInto, empty, notice, field, input, select, table, dialog, toastSuccess, toastError, errorText, confirmAction } from "../ui.js";
import { renderPolicy } from "../policy.js";
import { renderUsers, renderCollection } from "./directory.js";

export async function render(page, ctx, [view]) {
  if (view === "students") return renderUsers(page, ctx, { fixedType: "student", titleKey: "nav_students", subtitleKey: "studentsSubtitle" });
  if (view === "teachers") return renderUsers(page, ctx, { fixedType: "teacher", titleKey: "nav_teachers", subtitleKey: "teachersSubtitle" });
  if (view === "classrooms") return classrooms(page, ctx);
  if (view === "grades") return renderCollection(page, ctx, { path: "grade-levels", titleKey: "nav_gradeLevels", subtitleKey: "gradesSubtitle", permission: "education.manage", iconName: "stairs", filterKey: "gradeLevelId", positions: true });
  if (view === "safety") return safety(page, ctx);
}

async function safety(page, ctx) {
  ctx.title(t("nav_studentSafety"));
  page.append(pageHeader(t("nav_studentSafety"), { subtitle: t("safetySubtitle") }));
  await renderPolicy(page, ctx, "students", { description: t("studentsPolicyHow") });
  await renderPolicy(page, ctx, "classroom", { title: "Munetios Classroom", description: t("classroomPolicyHow") });
  page.append(notice(t("safetyNoCompliance")), notice(t("safetyFiltering"), { title: "Munetios WebFilter" }), h("a.mu-btn", { href: "#/webfilter/policies" }, icon("filter_alt"), h("span", t("nav_filteringPolicies"))));
}

// The Classroom school is linked by its ID. The console reads it with the administrator's own Classroom access,
// so only schools where this administrator is a Classroom school admin can be linked or managed here.
async function classrooms(page, ctx) {
  ctx.title(t("nav_classrooms"));
  const manage = ctx.can("education.manage");
  page.append(pageHeader(t("nav_classrooms"), { subtitle: t("classroomsSubtitle"), actions: [h("a.mu-btn", { href: "/classroom/", target: "_blank", rel: "noopener" }, icon("open_in_new"), h("span", t("openClassroom")))] }));
  const body = h("div.ad-page");
  page.append(body);
  const linked = () => ctx.org.settings.integrations?.classroomSchoolId || null;
  const setLink = async id => {
    await orgApi(ctx.org.id, "/integrations/classroom", { method: "PUT", body: { id } });
    await ctx.reloadOrg();
    toastSuccess(t(id ? "classroomLinkedToast" : "classroomUnlinkedToast"));
    load();
  };
  const load = () => loadInto(body, async () => {
    const boot = await classroom("/bootstrap").catch(error => ({ error }));
    const schoolId = linked();
    let school = null;
    if (schoolId && !boot.error) school = await classroom(`/schools/${encodeURIComponent(schoolId)}`).catch(error => ({ error }));
    return { boot, school, schoolId };
  }, ({ boot, school, schoolId }) => {
    if (boot.error) return notice(errorText(boot.error, "err_loadClassroom"), { tone: "warning" });
    const adminSchools = (boot.schools || []).filter(s => s.role === "admin");
    if (!schoolId) {
      const create = manage ? button(t("createSchool"), { icon: "add", kind: "primary", onclick: () => {
        const name = input({ value: ctx.org.name, maxlength: 200 });
        dialog({ title: t("createSchool"), iconName: "school", submitLabel: t("create"), body: [h("p.ad-dialog-text.mu-muted", t("createSchoolIntro")), field(t("schoolName"), name)],
          async submit() {
            try {
              if (boot.profile?.role !== "teacher") await classroom("/profile", { method: "PUT", body: { role: "teacher" } });
              const { school: created } = await classroom("/schools", { method: "POST", body: { name: name.value.trim() } });
              await setLink(created.id);
              return true;
            } catch (error) { throw errorText(error, "err_linkClassroom"); }
          } });
      } }) : null;
      return [section(t("linkClassroom"), h("p.ad-dialog-text", t("linkClassroomIntro")),
        adminSchools.length ? h("ul.ad-plain-list", adminSchools.map(s => h("li.ad-row", icon("school"), h("span.ad-row-main", h("span", s.name)),
          manage ? button(t("link"), { icon: "link", onclick: () => setLink(s.id).catch(error => toastError(error, "err_linkClassroom")) }) : null))) : h("p.mu-muted", t("noClassroomSchools")),
        create)];
    }
    if (!school || school.error) {
      return section(t("linkedSchool"), notice(t(school?.error?.status === 403 || school?.error?.status === 404 ? "classroomNoAccess" : "err_loadClassroom"), { tone: "warning" }),
        manage ? button(t("unlink"), { icon: "link_off", onclick: () => setLink(null).catch(error => toastError(error, "err_linkClassroom")) }) : null);
    }
    const s = school.school;
    const teachersOnly = h("input", { type: "checkbox", checked: s.teachersOnly, disabled: !manage, "aria-label": t("teachersOnly") });
    teachersOnly.addEventListener("change", () => classroom(`/schools/${s.id}`, { method: "PATCH", body: { teachersOnly: teachersOnly.checked } }).then(() => toastSuccess(t("settingsSaved"))).catch(error => { teachersOnly.checked = !teachersOnly.checked; toastError(error, "err_linkClassroom"); }));
    const addMember = () => {
      const email = input({ type: "email", maxlength: 254, dir: "ltr" });
      const role = select(["teacher", "student", "admin"].map(r => [r, t("schoolRole_" + r)]), "teacher");
      dialog({ title: t("addToSchool"), iconName: "person_add", submitLabel: t("add"), body: [field(t("emailAddress"), email), field(t("col_role"), role)],
        async submit() {
          try { await classroom(`/schools/${s.id}/members`, { method: "POST", body: { email: email.value.trim(), role: role.value } }); }
          catch (error) { throw errorText(error, "err_addToSchool"); }
          toastSuccess(t("memberAdded"));
          load();
          return true;
        } });
    };
    return [
      section(s.name,
        h("div.ad-policy-row", h("div.ad-policy-text", h("span", t("teachersOnly")), h("span", t("teachersOnlyHelp"))), h("div.ad-policy-control", h("label.mu-switch", teachersOnly, h("span.mu-switch-track")))),
        manage ? h("div.ad-inline-actions", button(t("addToSchool"), { icon: "person_add", kind: "primary", onclick: addMember }),
          button(t("unlink"), { icon: "link_off", onclick: () => confirmAction({ title: t("unlink"), message: t("unlinkClassroomBody"), confirmLabel: t("unlink"), danger: false, run: () => setLink(null) }).catch(error => toastError(error, "err_linkClassroom")) })) : null),
      section(t("classesCount", { count: school.classes.length }), school.classes.length ? table([
        { label: t("className"), render: c => h("span.ad-row-main", h("span", c.name), h("span", c.section || "")) },
        { label: t("owner"), render: c => c.owner },
        { label: t("nav_students"), render: c => String(c.students) },
        { label: t("col_status"), render: c => badge(t(c.archived ? "archived" : "status_active"), c.archived ? "" : "success") },
      ], school.classes, { caption: t("classesCount", { count: school.classes.length }) }) : empty("school", t("noClasses"))),
      section(t("schoolMembers"), school.members.length ? table([
        { label: t("col_name"), render: m => h("span.ad-row-main", h("span", m.name), h("span", m.email)) },
        { label: t("col_role"), render: m => t("schoolRole_" + m.role) },
        { label: t("added"), render: m => formatDate(m.addedAt) },
        { label: "", render: m => manage ? button(t("remove"), { icon: "person_remove", onclick: () => confirmAction({
          title: t("removeFromSchool"), message: t("removeFromSchoolBody", { email: m.email }), confirmLabel: t("remove"),
          run: async () => { await classroom(`/schools/${s.id}/members/${m.id}`, { method: "DELETE" }); toastSuccess(t("memberRemoved")); load(); },
        }).catch(error => toastError(error, "err_addToSchool")) }) : "" },
      ], school.members, { caption: t("schoolMembers") }) : empty("group", t("noMembers"))),
      notice(t("classroomPrivacy"), { tone: "lock" }),
    ];
  }, "err_loadClassroom");
  await load();
}
