/*
 * Links between Munetios apps. On production subdomains (mail.munetios.com, classroom.munetios.com, …) each app has
 * its own host; locally and on beta.munetios.com every app shares one origin under a path.
 *   MunetiosAppLinks.url("drive", "#/file/abc")  →  https://drive.munetios.com/drive/#/file/abc   or   /drive/#/file/abc
 */
(function () {
  "use strict";
  const PRODUCTION = {
    search: ["https://www.munetios.com", "/"], mail: ["https://mail.munetios.com", "/mail/"], drive: ["https://drive.munetios.com", "/drive/"],
    omniwrite: ["https://write.munetios.com", "/omniwrite/"], calendar: ["https://calendar.munetios.com", "/calendar/"], classroom: ["https://classroom.munetios.com", "/classroom/"],
    meet: ["https://meet.munetios.com", "/meet/"], photos: ["https://photos.munetios.com", "/photos/"], tasks: ["https://tasks.munetios.com", "/tasks/"],
    supanotes: ["https://notes.munetios.com", "/supanotes/"], maps: ["https://maps.munetios.com", "/maps/"], webfilter: ["https://webfilter.munetios.com", "/webfilter/"],
    weather: ["https://weather.munetios.com", "/weather/"], help: ["https://help.munetios.com", "/help/"], wiki: ["https://wiki.munetios.com", "/wiki/"],
    meals: ["https://calendar.munetios.com", "/calendar/meals/"], accounts: ["https://accounts.munetios.com", "/account/"],
    admin: ["https://admin.munetios.com", "/admin/"],
    calculator: ["https://calculator.munetios.com", "/"], games: ["https://games.munetios.com", "/"],
  };
  const LOCAL = {
    search: "/", mail: "/mail/", drive: "/drive/", omniwrite: "/omniwrite/", calendar: "/calendar/", classroom: "/classroom/", meet: "/meet/", photos: "/photos/",
    tasks: "/tasks/", supanotes: "/supanotes/", maps: "/maps/", webfilter: "/webfilter/", weather: "/weather/", help: "/help/", wiki: "/wiki/", meals: "/meals/", accounts: "/account/", admin: "/admin/",
    calculator: "https://calculator.munetios.com/", games: "https://games.munetios.com/",
  };
  const host = location.hostname;
  const production = /\.munetios\.com$/.test(host) && host !== "beta.munetios.com";
  // Paths on the root of production subdomains drop the app folder (write.munetios.com/?drive=…); keeping it also works.
  function url(app, suffix) {
    const extra = suffix || "";
    if (production && PRODUCTION[app]) {
      const [origin, path] = PRODUCTION[app];
      return origin + path + extra;
    }
    return (LOCAL[app] || "/") + extra;
  }
  // Only same-site relative paths are accepted as a destination after signing in.
  function safeContinue(value, fallback) {
    return typeof value === "string" && /^\/(?!\/)[^\s\\]*$/.test(value) && !value.startsWith("/signin") ? value : fallback;
  }
  window.MunetiosAppLinks = Object.freeze({ url, production, safeContinue });
})();
