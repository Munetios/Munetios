// Munetios Help Center: Munetios Calendar.
window.MunetiosHelp.add("calendar", [
  { s: "calendar-get-started", t: "Get started with Munetios Calendar", p: true, k: "calendar views day week month agenda",
    d: "Plan privately with seven views and end-to-end encryption.",
    b: `## Views
Day, 4 days, Week, Month, Year, Agenda, and Timeline. Show week numbers, hide weekends, choose Comfortable or Spacious density, and highlight your working hours and days.
## Accounts
Calendar works without an account. Sign in to sync your events, birthdays, and settings with end-to-end encryption and to share calendars.`,
    r: ["calendar-create-event", "calendar-quick-add", "calendar-share"] },
  { s: "calendar-create-event", t: "Create an event", p: true, k: "new event create time zone repeat guests location reminder",
    d: "Add an event with times, repeats, reminders, and guests.",
    b: `## Create
1. Choose Create > Event.
2. Add a title, start and end (each can have its own time zone), and a location or video call link.
3. Set repeat (daily, weekdays, weekly, monthly, yearly, or custom with an end date or count), guests, labels, reminders, a description, and a color.
4. Save.
Calendar warns you when an event overlaps another. Event types are Event, Focus time, and Out of office.`,
    r: ["calendar-quick-add", "calendar-reminders"] },
  { s: "calendar-quick-add", t: "Ask Munetios AI to add an event", k: "ask munetios ai quick add natural language event task gpt-oss tomorrow",
    d: "Describe an event in your own words, and Munetios AI adds it.",
    b: `## Ask Munetios AI
1. In the sidebar, describe what you need, such as "Lunch with Ana Friday at 1 for 90 minutes at Cafe Rio".
2. Press Enter or choose Ask Munetios AI. The event is added right away.
3. Choose Edit to change it or Undo to remove it.
You can ask for several things at once, for events that repeat, last several days, or are in another time zone, and for reminders, focus time, and time out of office.
## Tasks
When you ask for a task, choose Add in Tasks. Munetios Tasks opens with the task ready, and you add it there.
## Privacy
Your text, the date and time, the day you have open, your time zone, and your language go to GPT-OSS on Cloudflare. Your existing events are never sent, and nothing is kept. Safety filters check each request and reply. AI can make mistakes, so check the details.
If Munetios AI isn't available, choose Add without AI. Calendar then reads simple dates and times itself.`,
    r: ["calendar-create-event", "tasks-quick-add"] },
  { s: "calendar-birthdays", t: "Add birthdays", k: "birthday reminders gift ideas",
    d: "Track birthdays, even without the year.",
    b: `## Birthdays
Choose Create > Birthday and add a name and date (the year is optional), with morning reminders and notes for gift ideas. Your own birthday from Account settings appears too.`,
    r: ["accounts-profile", "calendar-create-event"] },
  { s: "calendar-calendars", t: "Create calendars and use labels", k: "calendars colors labels show only favorites",
    d: "Separate work, family, or sports with colors and labels.",
    b: `## Calendars
Create calendars for work, family, or sports, each with its own color, and show only one at a time.
## Labels and favorite days
Organize events with labels. Favorite days put a star on the days that matter in every view.`,
    r: ["calendar-share"] },
  { s: "calendar-share", t: "Share a calendar", p: true, k: "share calendar editor viewer collaborators",
    d: "Share with Munetios accounts as Editor or Viewer.",
    b: `## Share
Share a calendar with people by their Munetios account email, as Editor (make changes to events) or Viewer (see all event details). Changes arrive live.
## Stop sharing
Stopping sharing removes their access; the calendar stays on your devices. People can leave a shared calendar at any time.
> Shared calendars are encrypted in the browser, and Munetios keeps the calendar's key so the people you add can open it.`,
    r: ["calendar-calendars", "privacy-sharing"] },
  { s: "calendar-reminders", t: "Reminders and notifications", k: "reminders notifications background desktop",
    d: "Get reminders in the browser, even when Calendar is closed.",
    b: `## Desktop notifications
Turn on desktop notifications in Settings > Notifications to see reminders while the tab is in the background.
## Background reminders
Signed-in users can turn on background reminders to get reminders even when Calendar is closed. Open Calendar occasionally to refresh recurring reminders.`,
    r: ["calendar-create-event", "troubleshooting-notifications"] },
  { s: "calendar-import-export", t: "Import and export .ics files", k: "import export ics move from another calendar",
    d: "Move events from other calendar apps and back.",
    b: `## Import
Export an .ics file from your other calendar app, then choose Import .ics file in Calendar.
## Export
Export all events as .ics from Settings > Data and sync, or download a single event as .ics from the event.`,
    r: ["calendar-backup", "classroom-calendar"] },
  { s: "calendar-backup", t: "Back up, restore, and print", k: "backup restore print delete all data",
    d: "Keep a copy of your calendars or start over.",
    b: `## Data and sync
Settings > Data and sync has Sync with Munetios account, export all events, import, back up, restore, print, and delete all data.`,
    r: ["calendar-import-export"] },
  { s: "calendar-deleted", t: "Restore deleted events", k: "recently deleted restore 30 days",
    d: "Deleted events and birthdays are kept for 30 days.",
    b: `## Recently deleted
Open Recently deleted to restore events and birthdays, or delete them forever sooner. After 30 days they're removed.`,
    r: ["calendar-backup"] },
  { s: "calendar-time-zones", t: "Time zones and world clock", k: "time zone secondary world clock",
    d: "Set your time zone, a secondary zone, and world clocks.",
    b: `## Time zones
In Settings > Formatting, choose your time zone and an optional secondary time zone. Events can use their own time zone for the start and end.
## World clock
Add clocks for other time zones to the sidebar.`,
    r: ["calendar-formatting"] },
  { s: "calendar-formatting", t: "Date, time, and AM / PM format", k: "time format nm an am pm week start date format",
    d: "Choose date and time formats, meridiem symbols, and the first day of the week.",
    b: `## Formatting
Settings > Formatting sets the date and time format, the morning and afternoon symbols (AM and PM by default), and the start of the week.`,
    r: ["calendar-time-zones"] },
  { s: "calendar-holidays", t: "Show holidays for your country", k: "holidays country",
    d: "Holidays computed for your country.",
    b: `## Holidays
Choose your holidays country in Settings > General. Holidays are computed for that country.`,
    r: ["calendar-time-zones"] },
  { s: "calendar-insights", t: "Insights and the command palette", k: "insights statistics command palette",
    d: "See how you spent your time and find any action.",
    b: `## Insights
Insights summarize a period: number of events, time booked, the busiest day, and time by calendar.
## Command palette
The command palette finds any action, such as Go to date or Switch light and dark theme.`,
    r: ["accessibility-keyboard"] },
  { s: "calendar-meet", t: "Add Munetios Meet to an event", k: "meet video call link meeting",
    d: "Schedule a meeting from Meet and save it as an event.",
    b: `## From Meet
When you schedule a meeting in Munetios Meet, you can send it to Calendar. The event editor opens prefilled with the meeting link, and nothing is saved until you save it.`,
    r: ["meet-schedule", "calendar-create-event"] },
  { s: "calendar-tasks-meals", t: "Tasks and Meals inside Calendar", k: "tasks meals pages",
    d: "Calendar includes Tasks and Meals pages.",
    b: `## Tasks and Meals
Calendar has Tasks and Meals pages, so you can plan your day, your to-dos, and your meals in one place. See [Munetios Meals](#/c/meals) and [Munetios Tasks](#/c/tasks).`,
    r: ["meals-get-started", "tasks-get-started"] },
]);
