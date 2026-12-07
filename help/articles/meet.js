// Munetios Help Center: Munetios Meet.
window.MunetiosHelp.add("meet", [
  { s: "meet-start", t: "Start or join a meeting", p: true, k: "start meeting join code link new meeting instant",
    d: "Start a meeting right away or join with a code or link.",
    b: `## Start
Open Munetios Meet and start a new meeting, or create one for later. Share the meeting link or code with the people you're inviting.
## Join
Open a meeting link, or enter a code on the Meet home page. Before you join, check your camera and microphone on the pre-join screen.`,
    r: ["meet-guests", "meet-schedule", "meet-devices"] },
  { s: "meet-guests", t: "Join as a guest without an account", p: true, k: "guest no account join name",
    d: "People without a Munetios account can join when the host allows guests.",
    b: `## Guests
Guests enter a name that's shown to everyone in the meeting, then join or ask to join. A host can make a meeting only for people with a Munetios account; guests then see "This meeting is only for people with a Munetios Account."`,
    r: ["meet-waiting-room", "meet-start"] },
  { s: "meet-schedule", t: "Schedule a meeting", k: "schedule later recurring calendar",
    d: "Create scheduled or recurring meetings.",
    b: `## Schedule
Create a meeting for later, a scheduled meeting with a start time and duration, or a recurring meeting (daily, weekdays, weekly, every two weeks, or monthly). You can send it to Munetios Calendar.`,
    r: ["calendar-meet", "meet-invitations"] },
  { s: "meet-invitations", t: "Invite people", k: "invite invitations email",
    d: "Invite people to a meeting.",
    b: `## Invitations
From a meeting, invite people. They can accept or decline, and you can revoke an invitation.`,
    r: ["meet-schedule"] },
  { s: "meet-waiting-room", t: "Admit people and lock a meeting", k: "waiting room admit lock host",
    d: "Control who gets in.",
    b: `## Admission
Hosts admit people who ask to join. Lock meeting so no one else can join or ask to join.`,
    r: ["meet-host-controls", "meet-guests"] },
  { s: "meet-host-controls", t: "Host controls", k: "host controls mute chat screen share permissions",
    d: "What hosts can control during a meeting.",
    b: `## Host controls
Hosts manage admission, chat restrictions, screen sharing rules, activity rules, and who can record. Nobody can turn on someone else's camera or microphone; hosts can only send a request. All of this is enforced by the server.`,
    r: ["meet-waiting-room", "meet-record"] },
  { s: "meet-devices", t: "Camera, microphone, and effects", k: "camera microphone noise suppression background blur effects",
    d: "Choose devices, reduce noise, and blur or replace your background.",
    b: `## Devices
Choose your camera, microphone, and speaker in Settings or on the pre-join screen.
## Effects
- Noise suppression reduces background noise.
- Background effects blur or replace your background. You can add your own background images.`,
    r: ["troubleshooting-meet", "meet-layout"] },
  { s: "meet-chat", t: "Chat and share files in a meeting", k: "chat messages attachments private message reactions",
    d: "Send messages, files, and reactions.",
    b: `## Chat
Send messages to everyone, or a private message to one person. Attach files (up to 25 MB). Private-message attachments can be downloaded only by the sender and the recipient. Attachments are deleted when the meeting ends.
## Reactions
React to messages and send meeting reactions.`,
    r: ["meet-host-controls"] },
  { s: "meet-hand", t: "Raise your hand", k: "raise hand",
    d: "Let the host know you want to speak.",
    b: `## Raise your hand
Choose Raise hand. Everyone sees that your hand is raised until you lower it.`,
    r: ["meet-chat"] },
  { s: "meet-captions", t: "Turn on captions", k: "captions subtitles speech accessibility",
    d: "Caption your speech and see other people's captions.",
    b: `## Captions
Turn on Captions and choose whether to caption your speech. If your browser can't caption speech, you can still see other people's captions.`,
    r: ["accessibility-captions", "meet-record"] },
  { s: "meet-record", t: "Record a meeting", k: "record recording local device",
    d: "Recordings are made and saved on your device.",
    b: `## Recording
Choose Record. The recording is made and saved on this device; meeting media is never stored on Munetios servers. Everyone in the meeting, and anyone who joins later, is told when recording starts. Meet's interface sounds are never recorded.
## Who can record
The host decides who can record. You can pause and resume, and see your recording history.`,
    r: ["meet-host-controls", "meet-privacy"] },
  { s: "meet-activities", t: "Use meeting activities", k: "activities whiteboard poll q&a notes breakout timer games",
    d: "Whiteboard, polls, Q&A, notes, breakout rooms, and more.",
    b: `## Activities
Whiteboard, Collaborative drawing, Poll, Questions and answers, Collaborative notes, Breakout rooms, Timer, Stopwatch, Random picker, Shared presentation, Meeting agenda, Brainstorming, Word Hunt, and Anagrams.`,
    r: ["meet-host-controls"] },
  { s: "meet-layout", t: "Change the layout", k: "layout tiles speaker view",
    d: "Choose how people appear on your screen.",
    b: `## Layout
Open Layout to change how participant tiles are arranged. Your choice only affects your screen.`,
    r: ["meet-devices"] },
  { s: "meet-screen-share", t: "Share your screen", k: "screen share present",
    d: "Present your screen when the host allows it.",
    b: `## Share
Choose Share screen and pick a screen, window, or tab. The host's screen sharing rule decides who can share.`,
    r: ["meet-host-controls"] },
  { s: "meet-privacy", t: "Meet privacy and encryption", k: "encryption privacy dtls srtp media server",
    d: "How audio and video travel, and what's stored.",
    b: `## Encryption
Audio and video are encrypted in transit (DTLS-SRTP). Participants connect directly to each other, so meeting media never passes through Munetios servers. This isn't end-to-end encryption through a media server, and Meet says so.
## What's stored
Meetings, invitations, history, saved links, preferences, blocked people, and recording details are stored. Recordings and meeting media aren't.`,
    r: ["meet-record", "privacy-encryption"] },
  { s: "meet-history", t: "Meeting history", k: "history past meetings",
    d: "See meetings you joined when you're signed in.",
    b: `## History
Sign in to see your meeting history on the Meet history page.`,
    r: ["meet-start"] },
]);
