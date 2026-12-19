// Munetios Help Center: Munetios WebFilter.
window.MunetiosHelp.add("webfilter", [
  { s: "webfilter-get-started", t: "Get started with WebFilter", p: true, k: "webfilter workspace console admin teacher school",
    d: "Create a workspace, set rules, and enforce them with the extension.",
    b: `## How WebFilter works
Admins and Teachers sign in to the WebFilter console with their Munetios accounts. The Munetios WebFilter extension enforces the rules on Chrome and Edge computers and Chromebooks. Each workspace is a separate organization with its own rules, devices, collaborators, and extension ID.
## Set up
1. Open WebFilter and sign in.
2. Create a workspace.
3. Add rules, categories, and classes.
4. [Install the extension](#/a/webfilter-install-extension) on your devices.`,
    r: ["webfilter-install-extension", "webfilter-block-allow", "webfilter-collaborators"] },
  { s: "webfilter-install-extension", t: "Install the WebFilter extension", p: true, k: "extension install deploy google admin chrome edge crx update url",
    d: "Deploy the signed extension to Chromebooks and computers.",
    b: `## Deploy
1. In the console, open Extension Download & Deployment.
2. The console builds a signed package for your workspace.
3. Deploy it through Google Admin using the extension ID, or install it on Chrome or Edge.
Chrome and Edge keep it up to date through the workspace's update URL.
## Check a device
The extension popup shows the device name, connection, last sync, and how UserCSS applies to the current page.`,
    r: ["webfilter-remote-devices", "webfilter-get-started"] },
  { s: "webfilter-block-allow", t: "Block or allow a website", p: true, k: "block allow always allow website rule url domain hard block",
    d: "Add Allow, Always allow, Block, and Hard block rules for everyone or one class.",
    b: `## Add a rule
1. Open Web Filter Rules.
2. Choose Global (everyone) or a class.
3. Choose Allow a site, Always allow a site, or Block a site.
4. Enter a whole website, part of a website (such as example.org/games), or a word in the address. Add several at once, one per line, with an optional note.
## Rule types
- Allow opens a site.
- Always allow opens a site even when a Block rule or a blocked word matches. It must match a domain or URL, not a keyword.
- Block stops it.
- Hard block can't be bypassed, not even by Always allow or a bypass password.
A class's own rules come before Global rules for that class.`,
    r: ["webfilter-check-url", "webfilter-allowlist-only", "webfilter-categories"] },
  { s: "webfilter-allowlist-only", t: "Use Allowlist only during a test", p: true, k: "allowlist only test exam approved sites",
    d: "Block every website except the allowed ones.",
    b: `## Turn it on
Turn on Allowlist only for the whole organization, or for one class, for example during a test. Only websites on an allow rule open. The WebFilter block page and browser pages stay reachable.`,
    r: ["webfilter-block-allow"] },
  { s: "webfilter-keywords", t: "Block pages by keyword", k: "blocked text keywords words address",
    d: "Block addresses that contain specific words.",
    b: `## Blocked text
Add words to Blocked text. Pages whose address contains them are blocked, and the words are removed when students type or paste them. Websites on an allow rule are exempt.`,
    r: ["webfilter-block-allow"] },
  { s: "webfilter-categories", t: "Block categories of websites", k: "categories games social media gambling unrated",
    d: "Block whole categories such as Games or Social media.",
    b: `## Categories
Block categories such as Education, Reference, Search engines, Productivity, News, Social media, Chat and messaging, Video and streaming, Music and audio, Games, and Gambling. More than 5,000 well-known sites, plus .edu and .gov addresses, are in the built-in list. Everything else is Unrated, which you can block too.
## Custom categories
Admins can create custom categories. The most specific domain wins.
> No website is ever looked up online to categorize it.`,
    r: ["webfilter-block-allow"] },
  { s: "webfilter-check-url", t: "Find out why a site is blocked", k: "check url why blocked reason",
    d: "See exactly which rule blocks or allows a site.",
    b: `## Check a URL
Use Check a URL and pick a class. WebFilter shows whether a Global block rule, a class rule, an allow rule, Allowlist only, or a temporary block decides it.
## On the block page
The block page explains the reason: an organization-wide rule, a class rule, Allowlist only, blocked text, or a blocked category.`,
    r: ["webfilter-access-requests"] },
  { s: "webfilter-classes", t: "Set up classes", k: "classes class rules period teachers devices",
    d: "Group devices by class and choose who manages each.",
    b: `## Classes
Create a class (for example, Period 3 Biology) and choose which Teachers manage it. Each class shows its rules, styles, and device count. Teachers can switch Global rules off for their own class without affecting other classes.`,
    r: ["webfilter-collaborators", "classroom-webfilter"] },
  { s: "webfilter-collaborators", t: "Add Admins and Teachers", k: "collaborators admin teacher roles members",
    d: "Give staff Admin or Teacher access with their Munetios accounts.",
    b: `## Roles
- Admin: manage everything, including Global rules, categories, classes, devices, collaborators, settings, and deployment.
- Teacher: allow and block sites for assigned classes, change Global rules for them, and manage devices in those classes.
## Add someone
Open Collaborators and add an existing Munetios account by email, then choose their role and classes. The server enforces assigned classes on every request. View as lets Admins preview the console as a Teacher.`,
    r: ["webfilter-classes"] },
  { s: "webfilter-remote-devices", t: "Manage remote devices", p: true, k: "devices lock screen notice open tab close tab temporary block",
    d: "See devices and send commands such as Lock screen.",
    b: `## Device status
Devices report about every 30 seconds, and connected devices also wait for live commands. For each device you see the current website, open tabs, online or locked status, and pending commands.
## Commands
Lock screen and Unlock screen (with an optional message), Push notice, Send latest rules, Open tab and Close tab, Temporary block, and Clear temporary blocks. A 24-hour history shows whether each command is Waiting, Delivered, Done, or Failed.`,
    r: ["webfilter-screen-viewing", "webfilter-offline-device"] },
  { s: "webfilter-screen-viewing", t: "Student screen viewing", k: "screen viewing monitoring privacy",
    d: "See the latest screen image from enrolled devices.",
    b: `## Screen viewing
Screen viewing shows the latest screen image from devices enrolled in your workspace. Screen previews may be paused for privacy.
> Only Admins and the Teachers assigned to a class can view its devices, and only on devices enrolled with the extension.`,
    r: ["webfilter-remote-devices", "privacy-school"] },
  { s: "webfilter-access-requests", t: "Approve access requests", p: true, k: "access request block page approve deny student",
    d: "Students ask from the block page; Teachers approve or deny.",
    b: `## Requests
From the block page, students can send an access request. Teachers approve or deny it in Access requests. Approving adds an allow rule.`,
    r: ["webfilter-bypass"] },
  { s: "webfilter-bypass", t: "Set a bypass password", k: "bypass password temporary access",
    d: "Let staff open a blocked site on a device for a while.",
    b: `## Bypass password
Admins set a bypass password (at least 6 characters). Teachers and Admins can type it on any block page to open the site on that device for a set number of minutes. Share it only with staff; every use is recorded. Hard block rules can't be bypassed.`,
    r: ["webfilter-access-requests"] },
  { s: "webfilter-safesearch", t: "Enforce SafeSearch and YouTube Restricted Mode", k: "safesearch youtube restricted mode videos",
    d: "Force safe search results and restrict YouTube.",
    b: `## Safe modes
Enforce SafeSearch and YouTube Restricted Mode for the organization or a class, and block or allow individual YouTube videos. Munetios Search runs in School Mode on managed devices.`,
    r: ["search-school-mode"] },
  { s: "webfilter-usercss", t: "Control UserCSS", k: "usercss styles allowed partially blocked sandbox",
    d: "Decide where students' custom styles can run.",
    b: `## Lists
- Allowed URLs: full UserCSS runs inside the security sandbox.
- Partially blocked URLs: only colors, backgrounds, and text style are kept.
- Blocked URLs: the website keeps its default look.
The sandbox removes risky CSS such as script vectors, unsafe resources, overlays, and attempts to hide WebFilter notices.`,
    r: ["webfilter-block-allow"] },
  { s: "webfilter-offline-device", t: "What happens when a device is offline", k: "offline device rules commands",
    d: "Rules keep working; commands wait.",
    b: `## Offline devices
Rules keep working from the last synced policy. Commands run at the next check-in.`,
    r: ["webfilter-remote-devices"] },
  { s: "webfilter-claim", t: "Move an older browser-only workspace", k: "claim legacy workspace key",
    d: "Claim a workspace with its legacy organization key.",
    b: `## Claim a workspace
Claim it once with the legacy organization key from the original browser and your Munetios account. Rules and devices are kept. Then add former collaborators with their Munetios accounts.`,
    r: ["webfilter-collaborators"] },
  { s: "webfilter-families", t: "Use WebFilter at home", k: "parents family home children",
    d: "Families can use the same tools as schools.",
    b: `## At home
1. Create a workspace with your Munetios account.
2. Install the extension on your family's Chrome or Edge computers and Chromebooks.
3. Block categories such as Games or Gambling, turn on Allowlist only when you want only approved sites, and enforce SafeSearch.
Your children can send access requests from the block page, and you approve or deny them.`,
    r: ["webfilter-categories", "webfilter-access-requests"] },
]);
