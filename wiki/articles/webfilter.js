(() => {
  "use strict";
  const W = window.MunetiosWiki;
  const { fig, pair, note, faq, table, link } = W.helpers;
  W.register({
    slug: "webfilter",
    title: "Munetios WebFilter",
    short: "WebFilter",
    logo: "images/logos/webfilter.svg",
    category: "education",
    tagline: "Web filter rules, categories, classroom controls, UserCSS policies, remote devices, and extension deployment for schools.",
    url: "/webfilter/",
    updated: "2026-12-18",
    shots: [
      { src: "webfilter-desktop.jpg", phone: "webfilter-phone.jpg", caption: "Web Filter Rules: check a URL, Global rules, and Allowlist only." },
      { src: "webfilter-categories-desktop.jpg", caption: "Categories: block whole categories of websites for the school or one class." },
      { src: "webfilter-classes-desktop.jpg", caption: "Classes group devices and assign Teachers." },
      { src: "webfilter-comparison-desktop.jpg", caption: "Earlier version of the built-in comparison page (November 2026)." },
      { src: "webfilter-blocked-desktop.jpg", phone: "webfilter-blocked-phone.jpg", caption: "The block page students see." },
      { src: "webfilter-welcome-desktop.jpg", phone: "webfilter-welcome-phone.jpg", caption: "The WebFilter welcome page." },
    ],
    facts: {
      developer: "Munetios",
      type: "School web filter and device management",
      path: "/webfilter/",
      platforms: "Web console; Chrome and Edge extension (Chromebooks and computers)",
      encryption: "Admin keys and enrollment tokens stored only as SHA-256 hashes",
      sync: "Devices check in about every 30 seconds, plus live commands",
      sharing: "Admin and Teacher roles, scoped to classes",
      languages: "17 languages",
    },
    related: ["search", "accounts", "privacy"],
    sections: [
      {
        id: "overview", title: "Overview", icon: "shield",
        html: `
<p><strong>Munetios WebFilter</strong> lets schools manage website access, classroom rules, and browser extensions. Admins and Teachers sign in with their Munetios Accounts to a web console, and the Munetios WebFilter browser extension enforces the rules on school Chromebooks and computers. Each <strong>workspace</strong> is a separate organization with its own rules, devices, collaborators, and extension ID.</p>
${pair("webfilter-desktop.jpg", "webfilter-phone.jpg", "The WebFilter console.")}`,
      },
      {
        id: "rules", title: "Web filter rules", icon: "rule",
        html: `
<p>Block or allow websites for the whole school or for one class.</p>
<ul>
<li><strong>Global rules</strong> apply to every class. <strong>Class rules</strong> come first for that class, before Global rules. Teachers can change Global rules for their own class without affecting other classes.</li>
<li>Each rule matches a <strong>whole website</strong>, <strong>part of a website</strong> (such as <code>example.org/games</code>), or a <strong>word in the address</strong>. Add several rules at once, one per line, with an optional note.</li>
<li><strong>Allowlist only</strong> blocks every website except allowed ones, for example during a test.</li>
<li><strong>Blocked text:</strong> pages whose address contains these words are blocked, and the words are removed when students type or paste them.</li>
<li><strong>Check a URL</strong> shows exactly why a site is blocked or allowed, for any class: a Global block rule, a class rule, an allow rule, Allowlist only, or a temporary block.</li>
</ul>
<p>The WebFilter block page and browser pages are always reachable.</p>`,
      },
      {
        id: "categories", title: "Categories", icon: "category",
        html: `
${fig("webfilter-categories-desktop.jpg", "Categories with the website category checker and Global category switches.")}
<p>Block whole categories such as Education, Reference, Search engines, Productivity, News, Social media, Chat and messaging, Video and streaming, Music and audio, Games, and Gambling. More than 5,000 well-known sites, plus <code>.edu</code> and <code>.gov</code> addresses, are in the built-in category list; everything else is <em>Unrated</em>, which you can block too. No website is ever looked up online. Admins can create custom categories, and the most specific domain wins.</p>`,
      },
      {
        id: "classes", title: "Classes and collaborators", icon: "school",
        html: `
<p>Group devices by class (for example, Period 3 Biology) and choose which Teachers manage each one. Each class shows its rules, styles, and device count.</p>
${table(["Role", "Can"], [["Admin", "Manage the whole organization: Global rules, categories, classes, devices, collaborators, settings, and deployment"], ["Teacher", "Allow and block sites for assigned classes, change Global rules for them, and manage devices in those classes"]])}
<p>Admins add existing Munetios Accounts by email in <strong>Collaborators</strong>. The server enforces assigned classes on every request, and edits require the current policy revision so nobody overwrites someone else's changes. <strong>View as</strong> lets Admins preview the console as a Teacher.</p>`,
      },
      {
        id: "usercss", title: "UserCSS policies", icon: "format_paint",
        html: `
<p>Students can personalize websites with UserCSS, and WebFilter decides where it may run:</p>
${table(["List", "Effect"], [["Allowed URLs", "Full UserCSS runs inside the security sandbox; risky CSS is always removed"], ["Partially blocked URLs", "Only colors, backgrounds, and text style are kept"], ["Blocked URLs", "The website keeps its default look"]])}
<p>UserCSS never styles WebFilter restricted pages. The sandbox removes script execution vectors, unsafe <code>url()</code> resources (only HTTPS on api.munetios.com and fonts.googleapis.com), z-index above 9999, clickjacking and full-screen overlays, CSS-based data exfiltration and keystroke tracking, CSS escapes, and attempts to hide WebFilter notices. Admins can allow specific <code>@import</code> URLs.</p>`,
      },
      {
        id: "devices", title: "Remote devices", icon: "devices",
        html: `
<p>Managed devices running the extension report status about every 30 seconds, and connected devices also wait for live commands so actions happen right away. For each device you can see the current website, open tabs, online or locked status, and pending commands. Commands include:</p>
${table(["Command", "What it does"], [
  ["Lock screen / Unlock screen", "Locks the device, with an optional message such as “Eyes up front, please.”"],
  ["Push notice", "Shows a message from the school"],
  ["Send latest rules", "Syncs the policy immediately"],
  ["Open tab / Close tab", "Opens an http or https address, or closes a specific tab"],
  ["Temporary block", "Blocks a website on that device for a number of minutes"],
  ["Clear temporary blocks", "Removes temporary blocks"],
])}
<p>A 24-hour command history shows whether each command is Waiting, Delivered, Done, or Failed. Student screen viewing shows the latest screen image from enrolled devices.</p>`,
      },
      {
        id: "requests", title: "Access requests and bypass", icon: "mark_email_unread",
        html: `<p>From the block page, students can send an <strong>access request</strong> that Teachers approve or deny, and Admins can set a <strong>bypass password</strong> (stored as a salted scrypt hash) for temporary website access. The block page explains the reason: an organization-wide rule, a class rule, Allowlist only, blocked text, or a blocked category.</p>
${fig("webfilter-blocked-desktop.jpg", "The block page shows the address, the reason, and a way back.")}`,
      },
      {
        id: "deploy", title: "Extension download and deployment", icon: "extension",
        html: `
<p>Install the Munetios WebFilter extension on school Chromebooks and computers so your rules apply there. The console builds a signed package for your workspace, and Chrome and Edge keep it up to date through the workspace's update URL. You can deploy it through Google Admin using the extension ID. The extension popup shows the device name, connection, last sync, and how UserCSS applies to the current page.</p>
${note("Workspace keys", "The admin key and enrollment token are stored only as SHA-256 hashes on the server.", "success")}`,
      },
      {
        id: "compare", title: "Comparison", icon: "compare_arrows",
        html: `
<p>Reviewed December 18, 2026. Supported = documented capability (including equivalents); partial = related feature with limitations; unsupported = documented incompatibility. A dash means no comparison is provided. Links open the supporting documentation or source code. Classroom capabilities may require GoGuardian Teacher, Securly Classroom, or Lightspeed Classroom. Munetios capabilities were reviewed in source, not tested on enrolled devices. Availability varies by plan, device, and setup.</p>
${table(["Feature","Munetios WebFilter","GoGuardian Admin + Teacher","Securly Filter + Classroom","Lightspeed Filter + Classroom"], [
  ["Website allow and block rules","<a href=\"https://github.com/Munetios/Munetios/blob/27aeab0af1c43f52209a0e126f18d3b510463968/webfilter/webfilter-engine.js\" target=\"_blank\" rel=\"noopener noreferrer\">Supported</a>","<a href=\"https://docs2.goguardian.com/products/admin/block-and-allow-websites\" target=\"_blank\" rel=\"noopener noreferrer\">Supported</a>","<a href=\"https://support.securly.com/hc/en-us/articles/360048097514-Filter-How-to-Allow-or-Block-Websites-Domains-or-Keywords-in-Securly-Filter\" target=\"_blank\" rel=\"noopener noreferrer\">Supported</a>","<a href=\"https://www.lightspeedsystems.com/solutions/safety-wellness/web-filtering/\" target=\"_blank\" rel=\"noopener noreferrer\">Supported</a>"],
  ["Category blocking","<a href=\"https://github.com/Munetios/Munetios/blob/27aeab0af1c43f52209a0e126f18d3b510463968/webfilter/webfilter-engine.js\" target=\"_blank\" rel=\"noopener noreferrer\">Supported</a>","<a href=\"https://docs2.goguardian.com/products/admin/create-a-filtering-policy\" target=\"_blank\" rel=\"noopener noreferrer\">Supported</a>","<a href=\"https://support.securly.com/hc/en-us/articles/360048097514-Filter-How-to-Allow-or-Block-Websites-Domains-or-Keywords-in-Securly-Filter\" target=\"_blank\" rel=\"noopener noreferrer\">Supported</a>","<a href=\"https://www.lightspeedsystems.com/solutions/safety-wellness/web-filtering/\" target=\"_blank\" rel=\"noopener noreferrer\">Supported</a>"],
  ["Classroom website rules","<a href=\"https://github.com/Munetios/Munetios/blob/27aeab0af1c43f52209a0e126f18d3b510463968/webfilter/webfilter.js\" target=\"_blank\" rel=\"noopener noreferrer\">Supported</a>","<a href=\"https://docs2.goguardian.com/products/teacher/scenes-overview\" target=\"_blank\" rel=\"noopener noreferrer\">Supported</a>","<a href=\"https://support.securly.com/hc/en-us/articles/22825023538455-Classroom-How-do-I-use-Access-Plans\" target=\"_blank\" rel=\"noopener noreferrer\">Supported</a>","<a href=\"https://www.lightspeedsystems.com/lightspeed-platform/\" target=\"_blank\" rel=\"noopener noreferrer\">Supported</a>"],
  ["URL keyword rules","<a href=\"https://github.com/Munetios/Munetios/blob/27aeab0af1c43f52209a0e126f18d3b510463968/webfilter/webfilter-engine.js\" target=\"_blank\" rel=\"noopener noreferrer\">Supported</a>","<a href=\"https://docs2.goguardian.com/products/admin/filtering-with-wildcards\" target=\"_blank\" rel=\"noopener noreferrer\">Supported</a><br><small>Wildcard URL patterns</small>","<a href=\"https://support.securly.com/hc/en-us/articles/360048097514-Filter-How-to-Allow-or-Block-Websites-Domains-or-Keywords-in-Securly-Filter\" target=\"_blank\" rel=\"noopener noreferrer\">Supported</a>","—"],
  ["Always Allow (rule precedence)","<a href=\"https://github.com/Munetios/Munetios/blob/27aeab0af1c43f52209a0e126f18d3b510463968/webfilter/webfilter-engine.js\" target=\"_blank\" rel=\"noopener noreferrer\">Supported</a><br><small>Overrides ordinary blocks and URL keywords, not Hard Block or mandatory safety rules.</small>","<a href=\"https://docs2.goguardian.com/products/admin/block-and-allow-websites\" target=\"_blank\" rel=\"noopener noreferrer\">Partial support</a><br><small>Allow priority depends on policy hierarchy.</small>","<a href=\"https://support.securly.com/hc/en-us/articles/205742208-Filter-What-are-the-different-types-of-policies\" target=\"_blank\" rel=\"noopener noreferrer\">Partial support</a><br><small>Global Allow bypasses proxy scanning; precedence differs.</small>","<a href=\"https://www.lightspeedsystems.com/he/blog/lightspeed-filter-policy-check-up/\" target=\"_blank\" rel=\"noopener noreferrer\">Partial support</a><br><small>Custom Allow overrides categories.</small>"],
  ["Hard Block (non-bypassable requests)","<a href=\"https://github.com/Munetios/Munetios/blob/27aeab0af1c43f52209a0e126f18d3b510463968/webfilter/extension/background.js\" target=\"_blank\" rel=\"noopener noreferrer\">Supported</a><br><small>Non-bypassable policy block; frames and matching requests are blocked.</small>","<a href=\"https://docs2.goguardian.com/products/admin/troubleshoot-iframe-filtering\" target=\"_blank\" rel=\"noopener noreferrer\">Partial support</a><br><small>Optional embedded-content filtering.</small>","—","<a href=\"https://www.lightspeedsystems.com/blog/lightspeed-roadmap-what-we-launched-since-june-and-whats-coming-next/\" target=\"_blank\" rel=\"noopener noreferrer\">Partial support</a><br><small>Security categories and custom block lists cannot be overridden by teachers.</small>"],
  ["Embedded iframe blocking","<a href=\"https://github.com/Munetios/Munetios/blob/27aeab0af1c43f52209a0e126f18d3b510463968/webfilter/extension/background.js\" target=\"_blank\" rel=\"noopener noreferrer\">Supported</a><br><small>Matching blocked frames are redirected.</small>","<a href=\"https://docs2.goguardian.com/products/admin/troubleshoot-iframe-filtering\" target=\"_blank\" rel=\"noopener noreferrer\">Supported</a><br><small>Optional embedded-content setting.</small>","<a href=\"https://support.securly.com/hc/en-us/articles/33090570749975-Filter-How-to-allow-embedded-content-on-Securly-Filter\" target=\"_blank\" rel=\"noopener noreferrer\">Partial support</a><br><small>Embedded-content filtering with referer/origin exceptions.</small>","<a href=\"https://www.lightspeedsystems.com/solutions/safety-wellness/web-filtering/\" target=\"_blank\" rel=\"noopener noreferrer\">Partial support</a><br><small>Embedded YouTube filtering.</small>"],
  ["Ad blocking","<a href=\"https://github.com/Munetios/Munetios/blob/27aeab0af1c43f52209a0e126f18d3b510463968/webfilter/extension/background.js\" target=\"_blank\" rel=\"noopener noreferrer\">Supported</a><br><small>Known advertising requests; admin-site exemptions and no main-frame blocking.</small>","<a href=\"https://docs2.goguardian.com/products/dns/addeflect\" target=\"_blank\" rel=\"noopener noreferrer\">Supported</a><br><small>AdDeflect on GoGuardian DNS networks.</small>","<a href=\"https://support.securly.com/hc/en-us/articles/27869173702423-Filter-Securly-Filter-Category-Examples\" target=\"_blank\" rel=\"noopener noreferrer\">Supported</a><br><small>Block the Web Ads category.</small>","—"],
  ["Tracker blocking","<a href=\"https://github.com/Munetios/Munetios/blob/27aeab0af1c43f52209a0e126f18d3b510463968/webfilter/extension/background.js\" target=\"_blank\" rel=\"noopener noreferrer\">Supported</a><br><small>Known tracking requests; same privacy exemptions.</small>","<a href=\"https://docs2.goguardian.com/products/dns/addeflect\" target=\"_blank\" rel=\"noopener noreferrer\">Partial support</a><br><small>Ad-based tracking reduction.</small>","—","—"],
  ["Enforce SafeSearch","<a href=\"https://github.com/Munetios/Munetios/blob/27aeab0af1c43f52209a0e126f18d3b510463968/webfilter/extension/background.js\" target=\"_blank\" rel=\"noopener noreferrer\">Supported</a>","<a href=\"https://docs2.goguardian.com/products/admin/global-config\" target=\"_blank\" rel=\"noopener noreferrer\">Supported</a>","<a href=\"https://support.securly.com/hc/en-us/articles/360050706114-Filter-How-does-Securly-Filter-filter-image-searches\" target=\"_blank\" rel=\"noopener noreferrer\">Supported</a>","<a href=\"https://www.lightspeedsystems.com/en_au/blog/from-safe-search-to-safer-search/\" target=\"_blank\" rel=\"noopener noreferrer\">Supported</a>"],
  ["YouTube Restricted Mode","<a href=\"https://github.com/Munetios/Munetios/blob/27aeab0af1c43f52209a0e126f18d3b510463968/webfilter/extension/background.js\" target=\"_blank\" rel=\"noopener noreferrer\">Supported</a>","<a href=\"https://docs2.goguardian.com/products/admin/youtube-filtering\" target=\"_blank\" rel=\"noopener noreferrer\">Supported</a>","<a href=\"https://support.securly.com/hc/en-us/articles/360060892533-Filter-How-to-check-YouTube-settings-on-Google-Workspace\" target=\"_blank\" rel=\"noopener noreferrer\">Supported</a><br><small>Google Workspace settings can take precedence.</small>","<a href=\"https://www.lightspeedsystems.com/he/blog/lightspeed-filter-policy-check-up/\" target=\"_blank\" rel=\"noopener noreferrer\">Supported</a>"],
  ["Individual YouTube video rules","<a href=\"https://github.com/Munetios/Munetios/blob/27aeab0af1c43f52209a0e126f18d3b510463968/webfilter/webfilter-engine.js\" target=\"_blank\" rel=\"noopener noreferrer\">Supported</a>","<a href=\"https://docs2.goguardian.com/products/admin/youtube-filtering\" target=\"_blank\" rel=\"noopener noreferrer\">Supported</a>","<a href=\"https://support.securly.com/hc/en-us/articles/360060892533-Filter-How-to-check-YouTube-settings-on-Google-Workspace\" target=\"_blank\" rel=\"noopener noreferrer\">Supported</a>","<a href=\"https://www.lightspeedsystems.com/tr/blog/edtech-top-lightspeed-filter-features/\" target=\"_blank\" rel=\"noopener noreferrer\">Supported</a>"],
  ["Scenes / reusable classroom rules","<a href=\"https://github.com/Munetios/Munetios/blob/27aeab0af1c43f52209a0e126f18d3b510463968/webfilter/webfilter.js\" target=\"_blank\" rel=\"noopener noreferrer\">Supported</a><br><small>Reusable Lesson and Free Time scenes.</small>","<a href=\"https://docs2.goguardian.com/products/teacher/scenes-overview\" target=\"_blank\" rel=\"noopener noreferrer\">Supported</a><br><small>GoGuardian Teacher Scenes.</small>","<a href=\"https://support.securly.com/hc/en-us/articles/22825023538455-Classroom-How-do-I-use-Access-Plans\" target=\"_blank\" rel=\"noopener noreferrer\">Supported</a><br><small>Equivalent reusable Access Plans.</small>","<a href=\"https://www.lightspeedsystems.com/blog/lightspeed-roadmap-what-we-launched-since-june-and-whats-coming-next/\" target=\"_blank\" rel=\"noopener noreferrer\">Partial support</a><br><small>Class Web Rules; shared Web Rules Library is in early access.</small>"],
  ["Free Time scene (override ordinary site blocks)","<a href=\"https://github.com/Munetios/Munetios/blob/27aeab0af1c43f52209a0e126f18d3b510463968/webfilter/webfilter-engine.js\" target=\"_blank\" rel=\"noopener noreferrer\">Supported</a><br><small>Timed class allow list overrides ordinary blocks; Hard Block still wins.</small>","<a href=\"https://docs2.goguardian.com/products/teacher/scenes-overview\" target=\"_blank\" rel=\"noopener noreferrer\">Unsupported</a><br><small>Teacher Scenes cannot override Admin policy blocks.</small>","<a href=\"https://support.securly.com/hc/en-us/articles/115011786608-Filter-How-does-temporarily-allow-sites-work\" target=\"_blank\" rel=\"noopener noreferrer\">Partial support</a><br><small>Delegated temporary access, not an equivalent timed scene.</small>","<a href=\"https://www.lightspeedsystems.com/blog/lightspeed-roadmap-what-we-launched-since-june-and-whats-coming-next/\" target=\"_blank\" rel=\"noopener noreferrer\">Partial support</a><br><small>Teacher unblock ends with session; limited by IT.</small>"],
  ["Schedule sites","<a href=\"https://github.com/Munetios/Munetios/blob/27aeab0af1c43f52209a0e126f18d3b510463968/webfilter/webfilter.js\" target=\"_blank\" rel=\"noopener noreferrer\">Supported</a><br><small>Per-site rules, selected weekdays and times.</small>","<a href=\"https://docs.goguardian.com/products/admin/configure-at-home-filtering\" target=\"_blank\" rel=\"noopener noreferrer\">Partial support</a><br><small>Scheduled at-home filtering.</small>","<a href=\"https://support.securly.com/hc/en-us/articles/4405219863319-Filter-How-to-set-up-Time-Based-Policies\" target=\"_blank\" rel=\"noopener noreferrer\">Partial support</a><br><small>Time-based policies, rather than individual rule schedules.</small>","<a href=\"https://www.lightspeedsystems.com/products/lightspeed-filter/\" target=\"_blank\" rel=\"noopener noreferrer\">Supported</a><br><small>Scheduled access for supported sites/services; scope may differ.</small>"],
  ["Student screen viewing","<a href=\"https://github.com/Munetios/Munetios/blob/27aeab0af1c43f52209a0e126f18d3b510463968/webfilter/extension/background.js\" target=\"_blank\" rel=\"noopener noreferrer\">Supported</a><br><small>Browser-tab snapshots during authorized viewing sessions; not full desktop control.</small>","<a href=\"https://docs2.goguardian.com/products/teacher/active-screens-view\" target=\"_blank\" rel=\"noopener noreferrer\">Supported</a>","<a href=\"https://support.securly.com/hc/en-us/articles/8828762202263-Classroom-How-do-I-get-started-using-Securly-Classroom\" target=\"_blank\" rel=\"noopener noreferrer\">Supported</a>","<a href=\"https://www.lightspeedsystems.com/lightspeed-platform/\" target=\"_blank\" rel=\"noopener noreferrer\">Supported</a>"],
  ["Remote tab management","<a href=\"https://github.com/Munetios/Munetios/blob/27aeab0af1c43f52209a0e126f18d3b510463968/webfilter/extension/background.js\" target=\"_blank\" rel=\"noopener noreferrer\">Supported</a>","<a href=\"https://docs2.goguardian.com/products/teacher/commands-overview\" target=\"_blank\" rel=\"noopener noreferrer\">Supported</a>","<a href=\"https://support.securly.com/hc/en-us/articles/7308774532119-Classroom-What-to-do-when-a-student-is-off-task\" target=\"_blank\" rel=\"noopener noreferrer\">Supported</a>","<a href=\"https://www.lightspeedsystems.com/blog/10-lightspeed-classroom-features-for-back-to-school-thatll-make-you-say-where-has-this-been-all-my-life/\" target=\"_blank\" rel=\"noopener noreferrer\">Supported</a>"],
  ["Remote lock and unlock","<a href=\"https://github.com/Munetios/Munetios/blob/27aeab0af1c43f52209a0e126f18d3b510463968/webfilter/extension/background.js\" target=\"_blank\" rel=\"noopener noreferrer\">Supported</a><br><small>Browser lock, not operating-system lock.</small>","<a href=\"https://docs2.goguardian.com/products/teacher/commands-overview\" target=\"_blank\" rel=\"noopener noreferrer\">Supported</a>","<a href=\"https://support.securly.com/hc/en-us/articles/8828762202263-Classroom-How-do-I-get-started-using-Securly-Classroom\" target=\"_blank\" rel=\"noopener noreferrer\">Supported</a>","<a href=\"https://help.lightspeedsystems.com/s/article/kb-3968761998-lightspeed-classroom---lock-unlock-screens?language=en_US\" target=\"_blank\" rel=\"noopener noreferrer\">Supported</a>"],
  ["Remote device controls (browser/session)","<a href=\"https://github.com/Munetios/Munetios/blob/27aeab0af1c43f52209a0e126f18d3b510463968/webfilter/extension/background.js\" target=\"_blank\" rel=\"noopener noreferrer\">Supported</a><br><small>Push notices, sync policy, open/close tabs, lock and temporary block.</small>","<a href=\"https://docs2.goguardian.com/products/teacher/commands-overview\" target=\"_blank\" rel=\"noopener noreferrer\">Supported</a><br><small>Teacher session commands.</small>","<a href=\"https://support.securly.com/hc/en-us/articles/8828762202263-Classroom-How-do-I-get-started-using-Securly-Classroom\" target=\"_blank\" rel=\"noopener noreferrer\">Supported</a><br><small>Classroom session controls.</small>","<a href=\"https://www.lightspeedsystems.com/en_sg/blog/empower-teachers-with-visibility-and-control-how-districts-drive-classroom-focus-and-edtech-effectiveness/\" target=\"_blank\" rel=\"noopener noreferrer\">Supported</a><br><small>Classroom session controls.</small>"],
  ["Student access requests","<a href=\"https://github.com/Munetios/Munetios/blob/27aeab0af1c43f52209a0e126f18d3b510463968/webfilter/webfilter.js\" target=\"_blank\" rel=\"noopener noreferrer\">Supported</a>","<a href=\"https://docs2.goguardian.com/products/admin/customize-the-block-page\" target=\"_blank\" rel=\"noopener noreferrer\">Partial support</a><br><small>Custom block-page request form.</small>","<a href=\"https://support.securly.com/hc/en-us/articles/4409675842967-Filter-How-can-teachers-allow-blocked-sites-for-students\" target=\"_blank\" rel=\"noopener noreferrer\">Supported</a><br><small>Requires configuration and on-site IP.</small>","<a href=\"https://www.lightspeedsystems.com/en_sg/blog/students-lost-14-5-school-days-last-year-heres-how-teachers-are-taking-them-back/\" target=\"_blank\" rel=\"noopener noreferrer\">Partial support</a><br><small>A blocked attempt can prompt the teacher to grant access in eligible categories.</small>"],
  ["Temporary website access","<a href=\"https://github.com/Munetios/Munetios/blob/27aeab0af1c43f52209a0e126f18d3b510463968/webfilter/webfilter-engine.js\" target=\"_blank\" rel=\"noopener noreferrer\">Supported</a>","<a href=\"https://docs2.goguardian.com/products/admin/configure-bypass-passwords\" target=\"_blank\" rel=\"noopener noreferrer\">Supported</a><br><small>Admin bypass passwords.</small>","<a href=\"https://support.securly.com/hc/en-us/articles/115011786608-Filter-How-does-temporarily-allow-sites-work\" target=\"_blank\" rel=\"noopener noreferrer\">Supported</a>","<a href=\"https://www.lightspeedsystems.com/blog/lightspeed-roadmap-what-we-launched-since-june-and-whats-coming-next/\" target=\"_blank\" rel=\"noopener noreferrer\">Supported</a><br><small>Teacher unblock during class; IT-defined categories.</small>"],
  ["Sandboxed UserCSS","<a href=\"https://github.com/Munetios/Munetios/blob/27aeab0af1c43f52209a0e126f18d3b510463968/webfilter/webfilter-engine.js\" target=\"_blank\" rel=\"noopener noreferrer\">Supported</a>","—","—","—"],
  ["Partially Block UserCSS","<a href=\"https://github.com/Munetios/Munetios/blob/27aeab0af1c43f52209a0e126f18d3b510463968/webfilter/webfilter-engine.js\" target=\"_blank\" rel=\"noopener noreferrer\">Supported</a><br><small>UserCSS limited to permitted visual properties; not partial website blocking.</small>","—","—","—"],
  ["Munetios School Mode","<a href=\"https://github.com/Munetios/Munetios/blob/27aeab0af1c43f52209a0e126f18d3b510463968/webfilter/extension/background.js\" target=\"_blank\" rel=\"noopener noreferrer\">Supported</a><br><small>Munetios-specific integration.</small>","—","—","—"]
])}
${note("About this table", "See the linked source for each confirmed or partial capability.")}`,
      },
      {
        id: "switching", title: "Switching instructions", icon: "swap_horiz",
        html: `
<p>Move your school’s web filtering rules and classroom workflows to Munetios WebFilter at your own pace. <a href="/webfilter/#/switching">Open switching instructions in WebFilter</a>.</p>
${note("Plan the transition before changing device policies", "Munetios WebFilter enforces rules in supported Chrome and Edge browsers using its extension. It does not replace network DNS filtering, system-wide agents, device management, or student safety services. Keep required protections in place, use a managed test group, and have a rollback plan.", "warning")}
<p>This guide is for a manual migration; Munetios WebFilter does not automatically import competitor CSVs or transfer historical logs, credentials, device enrollments, or class rosters.</p>
<h3>Switch from GoGuardian</h3>
<ol><li>In GoGuardian Admin, open Filtering &gt; Policies. Export each applicable policy’s website rules as CSV; record which organizational units and groups use it, including inherited rules.</li>
<li>Record category settings, SafeSearch, YouTube rules, and any app or extension policies separately because the website CSV does not contain these settings.</li>
<li>Recreate Teacher Scenes as Munetios Lesson scenes with Allow only or Block lists. Review Admin policy precedence: use Hard block for non-bypassable websites and use Always allow only for intentional exceptions.</li>
<li>After the pilot succeeds, follow GoGuardian’s product-specific offboarding guide. Keep any extensions required by services your organization still uses.</li></ol>
<p>Official documentation: <a href="https://docs2.goguardian.com/products/admin/filtering-policies" target="_blank" rel="noopener noreferrer">GoGuardian policy export</a> · <a href="https://docs2.goguardian.com/products/teacher/scenes-overview" target="_blank" rel="noopener noreferrer">GoGuardian Scenes</a> · <a href="https://docs2.goguardian.com/products/org-management/end-goguardian-subscription" target="_blank" rel="noopener noreferrer">GoGuardian offboarding</a></p>
<h3>Switch from Securly</h3>
<ol><li>Ask Securly Support to export your Allow and Block lists as CSV. Record Global and custom policies, assigned groups, time-based policies, categories, and YouTube settings separately.</li>
<li>Move website entries into Munetios Global or class rules. Recreate Classroom Access Plans as Lesson scenes; use Schedule sites for recurring website restrictions.</li>
<li>Inventory your Securly extension, SmartPAC, DNS, certificates, and any other Securly services. Consult support before changing shared extensions or network settings. Avoid running conflicting filtering extensions on the pilot group.</li></ol>
<p>Official documentation: <a href="https://support.securly.com/hc/en-us/articles/27312663049751-Filter-Can-I-export-my-allow-list-and-block-lists" target="_blank" rel="noopener noreferrer">Securly list export</a> · <a href="https://support.securly.com/hc/en-us/articles/22825023538455-Classroom-How-do-I-use-Access-Plans" target="_blank" rel="noopener noreferrer">Securly Access Plans</a> · <a href="https://support.securly.com/hc/en-us/articles/33474972845847-Filter-Securly-Filtering-How-to-choose-the-right-filtering-method" target="_blank" rel="noopener noreferrer">Securly filtering methods</a> · <a href="https://support.securly.com/hc/en-us/articles/115015664228-Filter-Securly-is-not-filtering-anything-on-my-network-What-do-I-do-to-troubleshoot" target="_blank" rel="noopener noreferrer">Securly filter compatibility</a></p>
<h3>Switch from Lightspeed</h3>
<ol><li>Review your Lightspeed Filter custom allow and block lists, categories, video rules, and group policies. Ask Lightspeed Support about exporting your configuration, or record the relevant website entries securely.</li>
<li>Recreate Classroom Web Rules lists as Munetios Lesson scenes. Review teacher unblock exceptions and set intentional temporary access or Free Time scenes where appropriate.</li>
<li>Inventory Lightspeed SmartAgents, network DNS filtering, MDM, and other services. Keep protections required outside the browser, and contact Lightspeed Support for product-specific retirement instructions.</li></ol>
<p>Official documentation: <a href="https://www.lightspeedsystems.com/solutions/safety-wellness/web-filtering/" target="_blank" rel="noopener noreferrer">Lightspeed filtering policies</a> · <a href="https://www.lightspeedsystems.com/solutions/engagement-impact/cheating-prevention/" target="_blank" rel="noopener noreferrer">Lightspeed Web Rules</a> · <a href="https://www.lightspeedsystems.com/solutions/security-compliance/byod-iot-protection/" target="_blank" rel="noopener noreferrer">Lightspeed network protection</a> · <a href="https://help.lightspeedsystems.com/" target="_blank" rel="noopener noreferrer">Lightspeed support portal</a></p>
<h3>Switch from another web filter</h3>
<ol><li>Export or securely record website allow and block rules, category settings, class groups, schedules, exceptions, and deployment policies.</li>
<li>Separate website rules from device, network, app-management, and safety settings. Contact your existing provider for export and offboarding instructions if needed.</li></ol>

<h3>Set up Munetios WebFilter</h3>
<ol><li>Choose or create a school workspace. In Classes and Collaborators, recreate class groups and assign the correct admin and teacher permissions.</li>
<li>Open Web Filter Rules. Extract the website column from exported CSV files and separate allow and block entries. Paste one website or URL per line into Add rules (not the whole CSV). Select Global or the appropriate class, and review domain, URL, and keyword matching. Do not paste wildcards without checking how they translate.</li>
<li>Recreate categories, Site safety settings, YouTube rules, Schedule sites, and teacher Scenes separately. Ordinary Allow does not override explicit blocks or URL keywords; Always allow overrides ordinary rules but not Hard block or mandatory safety restrictions.</li>
<li>Use Check a URL in Web Filter Rules to validate expected allow/block outcomes before rollout. Open Extension Download &amp; Deployment and publish or obtain the workspace’s extension ID and install URL. Follow the Google Admin or Microsoft Intune instructions for a small managed pilot group.</li>
<li>Check enrollment in Remote Devices and test allowed and blocked sites, frame blocking, schedule changes, SafeSearch, YouTube, screen viewing, and classroom controls on the actual pilot devices. Test off-campus coverage if required; resolve gaps before expanding.</li>
<li>Coordinate the approved cutover with IT. Expand in stages with rollback instructions and maintain required coverage. Retire only the old filtering components that are no longer needed, using the original provider’s instructions.</li></ol>
<p>Official documentation: <a href="https://support.google.com/chrome/a/answer/6306504" target="_blank" rel="noopener noreferrer">Chrome deployment</a> · <a href="https://learn.microsoft.com/deployedge/microsoft-edge-manage-extensions-policies" target="_blank" rel="noopener noreferrer">Edge deployment</a></p>
<p>Reviewed December 18, 2026</p>`,
      },
      {
        id: "faq", title: "Frequently asked questions", icon: "help",
        html: faq([
          ["What if a device is offline?", "Rules keep working from the last synced policy. Commands run at the next check-in."],
          ["Can Teachers change rules for the whole school?", "No. Global rules are managed by Admins. Teachers can override them only for their assigned classes."],
          ["Can I move an older browser-only workspace?", "Yes. Claim it once with the legacy organization key and a Munetios Account. Rules and devices are kept."],
        ]),
      },
    ],
  });
})();
