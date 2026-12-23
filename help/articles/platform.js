// Munetios Help Center: Privacy and security, Accessibility, and Troubleshooting.
window.MunetiosHelp.add("privacy", [
  { s: "privacy-encryption", t: "How Munetios encrypts your data", p: true, k: "encryption end-to-end at rest server keys what can munetios see",
    d: "What's end-to-end encrypted, what's encrypted at rest, and who can read it.",
    b: `## End-to-end encrypted
- Notes, tasks, meals, events, and photo details sync with end-to-end encryption. Only your devices can read them.
- Locked Munetios Office documents and spreadsheets, and Drive Locked files, are end-to-end encrypted.
- Photo and video bytes are encrypted on your device with a key for each item.
## Encrypted at rest with server-managed keys
Unlocked Munetios Office files and regular Drive files are encrypted at rest. Munetios servers can decrypt them to serve authorized requests. Classroom answers, feedback, and private comments are encrypted at rest the same way.
## Email
Mail is encrypted between servers when the other server supports TLS and encrypted at rest. It isn't end-to-end encrypted.
## Passwords and sessions
Passwords are stored only as salted scrypt hashes, and only SHA-256 hashes of session tokens are stored.`,
    r: ["privacy-sharing", "privacy-account-security", "drive-locked"] },
  { s: "privacy-no-tracking", t: "No ads and no tracking", k: "ads tracking analytics favicon proxy",
    d: "Munetios apps don't include analytics or advertising scripts.",
    b: `## Examples
- Search loads website icons through a server-side proxy that sends no cookies, no referrer, and a generic User-Agent.
- Mail blocks remote images, external fonts and stylesheets, and known trackers by default.
- Maps live traffic uses anonymous reports with no account, device, or trip ID.
- The Help Center remembers article feedback only on your device.`,
    r: ["privacy-encryption", "mail-trackers-images"] },
  { s: "privacy-sharing", t: "Share without giving up privacy", k: "sharing roles stop sharing access",
    d: "How sharing works across Munetios apps.",
    b: `## Sharing
Sharing needs a Munetios account, and only the owner can add people, change roles, or stop sharing. Collaborators can leave at any time.
- Munetios Office and Sheets: Editor, Suggester, and Viewer, with Restricted or Anyone with the link.
- Drive: Viewer, Commenter, and Editor, plus links with a password, expiry, and download restriction.
- Calendar and Photos: Editor and Viewer.
- Classroom: teachers, co-teachers, and students, with student work visible only to that student and their teachers.
> Removing someone stops future access, but it can't remove copies they already made.`,
    r: ["omniwrite-share", "drive-share-people", "calendar-share"] },
  { s: "privacy-account-security", t: "Keep your account secure", k: "security password 2fa sessions devices",
    d: "Passwords, two-factor authentication, and sessions.",
    b: `## Account security
- Passwords need at least 12 characters. Changing your password signs out your other devices.
- Two-factor authentication uses six-digit authenticator codes with replay prevention, and recovery codes.
- Sessions expire after seven days. Review signed-in devices and sign out of any of them.
- Sign-in attempts are rate limited.`,
    r: ["accounts-2fa", "accounts-devices"] },
  { s: "privacy-your-data", t: "Control your data", k: "export delete data account control",
    d: "Export, delete synced data, or delete your account.",
    b: `## Your choices
- Export your data as JSON in Account settings > Data & privacy.
- Delete synced data from Munetios servers. Your devices keep their data.
- Delete your account and its synced data permanently.
- Turning sync off on one device keeps the cloud copies.`,
    r: ["accounts-export", "accounts-delete"] },
  { s: "privacy-phishing", t: "Avoid phishing and scams", k: "phishing scam fake email password",
    d: "Spot fake messages and links.",
    b: `## Stay safe
- Munetios Mail flags messages that pretend to be from Munetios and warns about suspicious links.
- Check sender verification (SPF, DKIM, and DMARC) on messages that ask you to sign in.
- Munetios won't ask for your password or recovery codes by email.
- Sign in only on Munetios pages.`,
    r: ["mail-link-warnings", "mail-sender-checks"] },
  { s: "privacy-ai", t: "On-device AI", k: "ai on device eraser model",
    d: "Where Munetios uses AI, and where it runs.",
    b: `## AI in Munetios
The Photos AI eraser runs on your device after a one-time model download. Your photos never leave your device. Munetios Classroom doesn't use AI on student work.`,
    r: ["photos-ai-eraser"] },
  { s: "privacy-photo-location", t: "Remove location from photos", k: "location exif camera details download",
    d: "Strip location and camera details when you download.",
    b: `## Remove details
When you download photos from Munetios Photos, you can remove location and camera details.`,
    r: ["photos-download"] },
  { s: "privacy-school", t: "Student privacy with WebFilter and Classroom", k: "student privacy school monitoring ferpa coppa teacher screen",
    d: "What schools can and can't see.",
    b: `## WebFilter
Teachers can view screens and send commands only on devices enrolled in the school's WebFilter workspace, and only Admins and the Teachers assigned to a class.
## Classroom
Students only see their own grades, submissions, and feedback. Classmates see names, not email addresses. Classroom has no ads or analytics.
## Laws
Schools should review their obligations under laws such as FERPA and COPPA.`,
    r: ["classroom-privacy", "webfilter-screen-viewing"] },
]);

window.MunetiosHelp.add("accessibility", [
  { s: "accessibility-keyboard", t: "Use Munetios with a keyboard", p: true, k: "keyboard navigation shortcuts tab skip link command palette",
    d: "Navigate every app without a mouse.",
    b: `## Everywhere
- Press Tab to move between controls, and Shift + Tab to go back.
- Munetios pages include a Skip to content link.
- Escape closes dialogs, menus, and side panels.
- In menus, use the arrow keys.
## App shortcuts
Munetios Office, Calendar, and Tasks have command palettes. Search has keyboard shortcuts such as \`/\` to focus the search bar.`,
    r: ["search-shortcuts", "accessibility-screen-reader"] },
  { s: "accessibility-screen-reader", t: "Use a screen reader", k: "screen reader aria labels nvda voiceover",
    d: "Labels, landmarks, and announcements for assistive technology.",
    b: `## What to expect
Munetios pages use headings, landmarks, labeled buttons, and status announcements for toasts. Icons are decorative and hidden from screen readers; buttons have text labels.`,
    r: ["accessibility-keyboard"] },
  { s: "accessibility-display", t: "Change contrast, colors, and transparency", k: "contrast dark mode light mode reduce transparency high contrast",
    d: "Light and dark themes, high contrast, and solid surfaces.",
    b: `## Options
- Every app has light, dark, and system themes.
- Mail has a high contrast option.
- Search and Photos have Reduce Transparency.
- Text in Munetios apps is at least 18 pixels.`,
    r: ["mail-themes-fonts", "search-appearance"] },
  { s: "accessibility-motion", t: "Reduce motion", k: "reduce motion animation animated sky",
    d: "Turn off animations.",
    b: `## Reduce motion
Munetios apps respect your device's reduce motion setting. In Weather, you can also turn off Animated sky.`,
    r: ["weather-units"] },
  { s: "accessibility-read-aloud", t: "Have text read aloud", k: "read aloud text to speech voice",
    d: "Read aloud in Munetios Office and SupaNotes, and Text to Speech in Search.",
    b: `## Read aloud
- Munetios Office reads documents with play, pause, stop, voice, and speed controls.
- SupaNotes reads notes with your device's voices.
- Search's Text to Speech speaks buttons and labels when you select them (Advanced settings).`,
    r: ["omniwrite-read-aloud", "supanotes-read-aloud"] },
  { s: "accessibility-captions", t: "Captions in Meet and Drive", k: "captions subtitles deaf hard of hearing",
    d: "See live captions in meetings and captions on videos.",
    b: `## Captions
- Munetios Meet shows live captions. You choose whether to caption your own speech.
- Drive's video player shows captions from a matching .vtt or .srt file.
- Munetios Office videos can have captions you type or import as WebVTT or SRT.`,
    r: ["meet-captions", "drive-preview"] },
  { s: "accessibility-language", t: "Change the language", p: true, k: "language translate spanish french portuguese",
    d: "Every Munetios app supports 17 languages.",
    b: `## Languages
English (United States and United Kingdom), Spanish (Latin America, Spain, and United States), French (France and Canada), German, Italian, Portuguese (Brazil and Portugal), Chinese (Simplified and Traditional), Korean, Arabic, Hindi, and Corsican.
## Change it
Use the language picker in each app's settings, or in the footer of overview pages and the Help Center. Your choice is remembered on this device.
> Help Center articles are currently written in English. The Help Center itself is translated.`,
    r: ["search-country-language"] },
  { s: "accessibility-voice", t: "Voice input", k: "voice typing voice search dictation",
    d: "Type and search with your voice.",
    b: `## Voice
- Munetios Office voice typing: Ctrl + D.
- Search voice search: Ctrl + K, and hands-free Voice mode.
- Maps: search places by voice.`,
    r: ["omniwrite-writing-tools", "search-voice"] },
  { s: "accessibility-zoom", t: "Make things bigger", k: "zoom bigger text size",
    d: "Zoom pages without breaking layouts.",
    b: `## Zoom
Use your browser's zoom (Ctrl and + or Ctrl and -). Munetios layouts adapt to phones, tablets, and desktops, so zoomed pages stay usable.`,
    r: ["accessibility-display"] },
]);

window.MunetiosHelp.add("troubleshooting", [
  { s: "troubleshooting-sign-in", t: "Can't sign in", p: true, k: "can't sign in login problems password 2fa locked",
    d: "Fix common sign-in problems.",
    b: `## Check these first
1. Make sure you're using the right email address. Use Forgot email? if you added a recovery email.
2. Check your password. Reset it if you forgot it.
3. If you use two-factor authentication, check your device's clock and try a fresh code, or use a recovery code.
4. If you see a message about too many attempts, wait a few minutes. Sign-in attempts are rate limited.`,
    r: ["accounts-password", "accounts-recovery-codes"] },
  { s: "troubleshooting-sync", t: "Data isn't syncing", k: "sync not working couldn't sync paused",
    d: "Get sync working again.",
    b: `## Try this
1. Check the account menu for the sync status.
2. If it says Sync is paused on this device, turn sync on in Account settings > Sync.
3. If it says Couldn't sync, your changes are saved on this device. Check your connection and choose Sync now.
4. Make sure you're signed in to the same account on every device.
5. If storage is full, free up space; items that don't fit retry later.`,
    r: ["accounts-sync-status", "troubleshooting-storage"] },
  { s: "troubleshooting-storage", t: "Storage is full", k: "storage full quota space",
    d: "Free up space in your account, Drive, Mail, or Photos.",
    b: `## Where storage is used
- Sync storage: 50 GB per account for synced data.
- Munetios Drive: 50 GB per account, including versions and Trash.
- Munetios Mail: a 50 GB mailbox.
## Free up space
Empty Trash in Drive and Mail, remove large photos and videos, and delete old versions.`,
    r: ["drive-storage", "mail-full-mailbox", "photos-storage"] },
  { s: "troubleshooting-uploads", t: "Uploads are slow or stuck", k: "upload stuck slow resume",
    d: "Resume interrupted uploads.",
    b: `## Uploads resume
Drive and Photos upload in chunks and resume where they stopped. Keep the page open, check your connection, and wait; uploads wait while you're offline and continue when you're back.
## Still stuck
Make sure you have enough storage, then try the upload again.`,
    r: ["drive-upload", "photos-backup"] },
  { s: "troubleshooting-offline", t: "Using Munetios offline", k: "offline no connection works offline",
    d: "Which apps work without a connection.",
    b: `## Offline
Munetios Office, Calendar, Tasks, SupaNotes, Photos, and Meals work offline and sync later. Drive can keep files available offline. Pages show a notice when you're offline.`,
    r: ["drive-offline"] },
  { s: "troubleshooting-loading", t: "A page won't load", p: true, k: "loading spinner blank page error try again",
    d: "What to do when a page shows an error or doesn't load.",
    b: `## Try this
1. Choose Try again on the error message.
2. Check your internet connection.
3. Reload the page.
4. If you were signed out, sign in again.
5. Clear the site's cached data for the app, then reload.
Munetios pages stop waiting after a short time and show an error with Try again, instead of loading forever.`,
    r: ["troubleshooting-browser", "troubleshooting-rate-limit"] },
  { s: "troubleshooting-browser", t: "Supported browsers", k: "browser chrome edge firefox safari update",
    d: "Use a current browser for the best experience.",
    b: `## Browsers
Use a current version of Chrome, Edge, Firefox, or Safari. Some features depend on your browser: for example, Meet captions of your own speech need browser speech support, and the WebFilter extension runs on Chrome and Edge.`,
    r: ["troubleshooting-loading"] },
  { s: "troubleshooting-notifications", t: "Notifications don't appear", k: "notifications reminders not showing permission",
    d: "Allow notifications in your browser.",
    b: `## Allow notifications
1. Open your browser's site settings for the app.
2. Allow notifications.
3. In Calendar, turn on desktop notifications, and background reminders if you want reminders when Calendar is closed.
Classroom notifications appear in Classroom's bell.`,
    r: ["calendar-reminders", "classroom-notifications"] },
  { s: "troubleshooting-install", t: "Install a Munetios app", k: "install pwa app home screen",
    d: "Add Munetios apps to your device.",
    b: `## Install
Many Munetios apps can be installed. Use your browser's install option, such as Install app in the address bar or Add to Home Screen on a phone.`,
    r: ["supanotes-install"] },
  { s: "troubleshooting-mail", t: "Mail isn't arriving", k: "mail not arriving missing email spam",
    d: "Find missing messages.",
    b: `## Check these
1. Look in Spam, All Mail, and On this device.
2. Check whether your mailbox is full.
3. Check that the sender used the right address.
4. For messages you sent, open the delivery status to see whether they bounced.`,
    r: ["mail-full-mailbox", "mail-delivery-status"] },
  { s: "troubleshooting-meet", t: "Camera or microphone problems in Meet", k: "camera microphone not working meet audio video connection",
    d: "Fix device and connection problems.",
    b: `## Devices
1. Allow camera and microphone access for the site.
2. Choose the right devices in Meet's settings.
3. Close other apps that might be using the camera.
## Connection
Meet connects participants directly. On very restrictive networks, people may not be able to connect.`,
    r: ["meet-devices"] },
  { s: "troubleshooting-documents", t: "A document won't open", k: "document won't open recovery omniwrite",
    d: "Recover documents in Munetios Office.",
    b: `## Recover
Munetios Office offers recovery choices when a document can't be opened, such as restoring the last version that opened. You can also open Version History.`,
    r: ["omniwrite-versions"] },
  { s: "troubleshooting-rate-limit", t: "Too many requests", k: "rate limit too many requests captcha wait",
    d: "Why some apps ask you to wait.",
    b: `## Rate limits
Some actions are limited to protect accounts and services, such as sign-in attempts, class codes, weather requests, and Search sources. Wait a few minutes and try again, or complete the CAPTCHA if one is shown.`,
    r: ["search-captcha"] },
  { s: "troubleshooting-classroom", t: "Problems with Munetios Classroom", k: "classroom can't join can't see assignment missing class",
    d: "Fix common Classroom problems.",
    b: `## Can't join a class
Check the code with your teacher. The code may have been reset, joining may be turned off, or the class may be archived. Too many tries makes you wait a few minutes.
## Can't see an assignment
It may be scheduled for later, saved as a draft, or assigned to other students.
## Can't turn in
The assignment may not accept work after the due date. Quizzes and questions need an answer first.
## Can't open an attached file
Ask your teacher to check the file's sharing in Munetios Drive. Locked files can't be shared.`,
    r: ["classroom-join-class", "classroom-turn-in"] },
  { s: "school-admin-help", t: "Ask your school or organization", k: "school admin teacher organization webfilter classroom help access",
    d: "Who to ask about WebFilter rules and Classroom access.",
    b: `## WebFilter
If a site is blocked on a school device, send an access request from the block page, or ask your teacher. Rules, categories, and devices are managed by your school's WebFilter Admins and Teachers.
## Classroom
Ask your teacher for class codes, invitations, and grades. School administrators manage school membership and whether students can create classes.`,
    r: ["webfilter-access-requests", "classroom-schools"] },
]);
