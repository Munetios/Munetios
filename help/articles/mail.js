// Munetios Help Center: Munetios Mail.
window.MunetiosHelp.add("mail", [
  { s: "mail-get-started", t: "Get started with Munetios Mail", p: true, k: "mailbox inbox munetios.com address forwarding open mail",
    d: "Who gets a mailbox, and finding your way around the inbox.",
    b: `## Who gets a mailbox
Accounts with an @munetios.com address get a Munetios Mail mailbox when they register. Accounts that use another email address get a forwarding address instead.
## Open Mail
Open Munetios Mail from the app launcher. If you aren't signed in, you'll see an overview of Mail with Sign in and Create an account.
## The inbox
New mail is split into Primary, Social, Promotions, Updates, and Forums. Other views include Starred, Important, Snoozed, Sent, Drafts, Scheduled, Outbox, All Mail, Archive, Spam, Trash, and Follow-ups. New mail arrives live without reloading.`,
    r: ["mail-folders-labels", "mail-write", "accounts-create"], q: [["How much storage does my mailbox have?", "50 GB."]] },
  { s: "mail-write", t: "Write and send a message", p: true, k: "compose new message send email rich text",
    d: "Compose rich text messages, and the checks Mail runs before sending.",
    b: `## Write a message
1. Choose Compose.
2. Add recipients, a subject, and your message.
3. Format text with styles, fonts, sizes, colors, highlight, alignment, lists, checklists, tables, buttons, dividers, and images with alt text.
4. Choose Send.
## Helpful checks
Mail warns you about a forgotten attachment, a missing subject, and invalid addresses before it sends.
> Drafts are recovered automatically if the page closes.`,
    r: ["mail-schedule-send", "mail-attachments", "mail-delivery-status"] },
  { s: "mail-schedule-send", t: "Schedule, prioritize, and cancel sending", k: "schedule send later cancel sending undo send priority follow-up",
    d: "Send later, mark high priority, set follow-up reminders, or cancel a queued message.",
    b: `## Options when you send
- Schedule send: pick when the message goes out. Scheduled messages wait in Scheduled.
- High priority: mark a message as important to the recipient.
- Follow-up reminder: the message appears in Follow-ups when the reminder is due.
## Cancel sending
While a message is still queued, choose Cancel sending to stop it.`,
    r: ["mail-write", "mail-delivery-status"] },
  { s: "mail-delivery-status", t: "Check delivery status", k: "delivered bounced delayed not delivered outbox tracking status",
    d: "See whether a message was sent, delivered, delayed, or bounced.",
    b: `## Statuses
Every message you send shows one of: Sending, Scheduled, Sent, Delivered, Delayed, Bounced, or Not delivered. Open the status to see details.
## If a message bounced
Check the address for typos and send it again. If it keeps bouncing, the recipient's server may be refusing it.`,
    r: ["mail-write", "troubleshooting-mail"] },
  { s: "mail-attachments", t: "Send and download attachments", k: "attach files attachment download eml",
    d: "Attach files to messages and save messages or attachments.",
    b: `## Attach files
In Compose, attach files to your message. If you mention an attachment in the text but don't attach anything, Mail reminds you before sending.
## Save messages and attachments
Open a message to download its attachments. You can also download a whole message as an .eml file, print it, or show its original headers.
> Large attachments use storage in your 50 GB mailbox.`,
    r: ["mail-full-mailbox", "mail-write"] },
  { s: "mail-folders-labels", t: "Organize mail with folders and labels", p: true, k: "folders subfolders labels favorites saved searches pin organize",
    d: "Create folders, labels, favorites, and saved searches, and pin important messages.",
    b: `## Folders and labels
Create folders with subfolders, colors, and Material Symbols icons. Add labels to messages to group them across folders.
## Find things faster
- Add folders and labels to Favorites.
- Save searches you run often.
- Pin messages to the top of a list.
## Sort and filter
Sort by newest, oldest, largest, smallest, sender, or subject. Filter by unread, starred, attachments, important, or larger than 5 MB.`,
    r: ["mail-snooze", "mail-search"] },
  { s: "mail-snooze", t: "Snooze messages and set follow-ups", k: "snooze later reminder follow up",
    d: "Hide a message until later, or get reminded to follow up.",
    b: `## Snooze
Open a message and choose Snooze. Pick later today, tomorrow, this weekend, next week, or a custom time. The message moves to Snoozed and comes back at that time.
## Follow-ups
Add a follow-up reminder to a message. It appears in Follow-ups when the reminder is due.`,
    r: ["mail-folders-labels", "mail-schedule-send"] },
  { s: "mail-search", t: "Search your mail", k: "search find messages saved searches",
    d: "Find messages and save searches you use often.",
    b: `## Search
Use the search bar at the top of Mail to find messages. Combine it with filters such as unread, starred, attachments, important, or larger than 5 MB.
## Save a search
Save a search to run it again with one click.`,
    r: ["mail-folders-labels"] },
  { s: "mail-trackers-images", t: "Block trackers and remote images", p: true, k: "trackers remote images privacy proxy load images ip address",
    d: "Why images are hidden at first, and how to load them privately.",
    b: `## What Mail blocks
Remote images and known trackers are blocked by default, so senders can't tell you opened a message. External fonts and stylesheets are blocked too, and forms are removed from messages.
## Load images
Choose Load images for one message, or Always for this sender. Images then load through the Munetios privacy proxy, so the sender never sees your IP address.`,
    r: ["mail-sender-checks", "mail-link-warnings", "privacy-no-tracking"] },
  { s: "mail-sender-checks", t: "Sender verification and spam scores", k: "spf dkim dmarc spam phishing verified sender",
    d: "How Mail shows whether a sender is real.",
    b: `## Sender authentication
Each message shows its SPF, DKIM, and DMARC results, and a spam score with reasons such as a misleading sender name, shortened links, or dangerous attachments. Messages that pretend to be from Munetios or another company, use a look-alike address, or ask for passwords or payment details in a suspicious way are flagged as possible phishing and can go to Spam.
## Act on a sender
Block sender, Trust this sender, or use one-click Unsubscribe for mailing lists.`,
    r: ["mail-link-warnings", "mail-spam"] },
  { s: "mail-link-warnings", t: "Suspicious link warnings", k: "links phishing warning http ip address",
    d: "Mail checks links before they open.",
    b: `## When Mail warns you
Mail warns before opening a link that:
- isn't encrypted (HTTP),
- hides a sign-in name,
- uses a raw IP address,
- imitates another domain, or
- shows different text than the address it opens.
If you weren't expecting the link, don't open it.`,
    r: ["mail-sender-checks", "privacy-phishing"] },
  { s: "mail-spam", t: "Manage spam and unwanted mail", k: "spam block unsubscribe junk",
    d: "Move messages to Spam, block senders, and unsubscribe.",
    b: `## Clean up your inbox
- Mark a message as spam to move it to Spam.
- Block sender to stop mail from that address.
- Use Unsubscribe on mailing lists. Mail stops accepting messages from that address, including receipts and account notices, and never sends the sender an email. To undo it, open Settings, then Blocked senders, and choose Receive again.
- Trust this sender if a message you want was flagged.
## AI-powered spam protection
In Settings, open Spam protection and turn on AI-powered spam protection to have Munetios AI check new mail too. It's off by default. Mail may arrive with a short delay, and some real messages may go to Spam by mistake, so check Spam now and then. While it's on, the sender, subject, text, links, and attachment names of new mail are sent to Munetios AI on Cloudflare.`,
    r: ["mail-sender-checks", "mail-full-mailbox"] },
  { s: "mail-full-mailbox", t: "Free up space in a full mailbox", p: true, k: "full mailbox storage 50 gb cleanup on this device quota",
    d: "What happens when your mailbox is full, and how to make room.",
    b: `## When the mailbox is full
New mail isn't lost. It's held on this device and appears in On this device. Free up space to receive mail normally again.
## Make room
1. Open the storage meter in Mail to see how much of your 50 GB is used.
2. Follow the cleanup recommendations for Trash, Spam, large mail, old attachments, and old promotions.
3. Empty Trash and Spam.`,
    r: ["mail-attachments", "troubleshooting-storage"] },
  { s: "mail-themes-fonts", t: "Change Mail themes and fonts", p: true, k: "theme appearance font accent color background high contrast customize",
    d: "Customize colors, fonts, and contrast.",
    b: `## Themes
Choose a theme, save your current look as a theme, and import or export themes to share them.
## Colors and contrast
Set an accent color or a gradient accent, a background, and high contrast.
## Fonts
Pick separate interface and message fonts. Use a font on this device, or import a WOFF2, WOFF, TTF, or OTF font file.`,
    r: ["mail-layout", "accessibility-display"] },
  { s: "mail-layout", t: "Reading pane, tabs, and conversations", k: "reading pane layout tabs threads conversations",
    d: "Change how messages open and how conversations are grouped.",
    b: `## Read your way
- Open messages in the reading pane, or in a tab.
- Resize the reading pane.
- View conversations as threads.
From a message you can reply, reply all, forward, print, download as .eml, or show the original headers.`,
    r: ["mail-themes-fonts", "mail-signatures"] },
  { s: "mail-signatures", t: "Create a signature", k: "signature sign-off",
    d: "Add a signature to your messages.",
    b: `## Signatures
Open Mail settings and choose Manage signatures to create one or more signatures. Signatures work in rich text mode.`,
    r: ["mail-write", "mail-themes-fonts"] },
  { s: "mail-html-builder", t: "Build newsletters with the HTML studio", k: "html email builder newsletter blocks source code compatibility",
    d: "Create announcements with blocks or edit HTML with compatibility checks.",
    b: `## Email builder
Build a message from blocks: header, text, image, button, divider, spacer, columns, table, footer, and custom HTML. Save components to reuse them, and set backgrounds, link color, width, corner radius, and preview text.
## HTML source editor
The editor highlights code, folds sections, and checks compatibility as you type. It warns, for example, that flexbox and CSS grid don't work in Outlook, that Gmail clips messages larger than about 102 KB, and that scripts never run in email.
> Event handlers, javascript: links, and scripts are removed before sending. Send yourself a test first.`,
    r: ["mail-personalize", "mail-write"] },
  { s: "mail-personalize", t: "Personalize messages for each recipient", k: "personalization merge fields first name",
    d: "Insert names and other details automatically.",
    b: `## Placeholders
Use {{first_name}}, {{name}}, {{email}}, {{sender_name}}, and {{date}} in a message. Personalized messages are sent individually to each recipient, so nobody sees the others.`,
    r: ["mail-html-builder"] },
  { s: "mail-link-address", t: "Link another email address", k: "link address forwarding external verify",
    d: "Receive mail from another address in your Munetios mailbox.",
    b: `## Link an address
Addresses at other providers that forward to Munetios can be verified with a code and linked to your mailbox.`,
    r: ["mail-get-started"] },
  { s: "mail-encryption", t: "How Mail is encrypted", k: "encryption tls end-to-end security",
    d: "What's encrypted in Mail, and what isn't.",
    b: `## Encryption
Mail travels encrypted between servers when the other server supports TLS, and it's encrypted at rest.
Mail isn't end-to-end encrypted. Munetios servers process messages to deliver, filter, and search them.`,
    r: ["privacy-encryption", "mail-trackers-images"] },
]);
