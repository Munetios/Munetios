// Munetios Help Center: Munetios Tasks.
window.MunetiosHelp.add("tasks", [
  { s: "tasks-get-started", t: "Get started with Munetios Tasks", p: true, k: "tasks to-do guest sync",
    d: "Fast, private tasks that work offline.",
    b: `## How it works
Tasks work offline in guest mode. Signing in syncs tasks, categories, and task attachments with end-to-end encryption. Local data is kept separately for each account and for guest mode.
## Smart lists
Tasks, Today, Upcoming, Overdue, Completed, Favorites, Categories, In Progress, Archived, and Trash.`,
    r: ["tasks-quick-add", "tasks-views"] },
  { s: "tasks-quick-add", t: "Ask Munetios AI to add tasks", p: true, k: "ask munetios ai quick add natural language priority tag category repeat event gpt-oss",
    d: "Describe tasks in your own words, and Munetios AI adds them.",
    b: `## Ask Munetios AI
1. At the top of Tasks, describe what you need, such as "Remind me to call Sam tomorrow at noon, high priority".
2. Press Enter or choose Create. The task is added right away.
3. Choose Edit to change it or Undo to remove it.
You can ask for several tasks at once. Munetios AI can set the date, time, priority, tags, category, repeat, time estimate, notes, and a checklist.
## Shortcuts you can type
- Priority: !low, !medium, !high, !urgent
- Tag: #tag
- Category: @category
- Time estimate: ~30m
## Calendar events
When you ask for an event, choose Add in Calendar. Munetios Calendar opens with the event ready, and you save it there.
## Privacy
Your text, the date and time, your time zone, and your language go to GPT-OSS on Cloudflare. Your existing tasks are never sent, and nothing is kept. Safety filters check each request and reply. AI can make mistakes, so check the details.
If Munetios AI isn't available, choose Add without AI. Tasks then reads the date, time, and shortcuts itself.`,
    r: ["tasks-details", "calendar-quick-add"] },
  { s: "tasks-details", t: "Edit task details", k: "details priority repeat checklist description links",
    d: "Priority, repeat, tags, checklist items, and more.",
    b: `## Details
Set priority, repeat (the next occurrence is scheduled automatically), tags, an estimate, links, a description, a category, a status, and checklist items.`,
    r: ["tasks-snooze", "tasks-time-tracking"] },
  { s: "tasks-views", t: "Board, Calendar, and Insights views", k: "board kanban calendar insights",
    d: "See tasks as a board, on a calendar, or as statistics.",
    b: `## Views
- Board: drag tasks between To do, In progress, and Completed.
- Calendar: see tasks by due date and add a task on any day.
- Insights: active tasks, done today, done in the last 7 days, completion rate, streaks, time tracked, and breakdowns by category, priority, and tag.`,
    r: ["tasks-goals"] },
  { s: "tasks-snooze", t: "Pin, snooze, and archive tasks", k: "pin snooze archive duplicate template",
    d: "Keep tasks where you need them.",
    b: `## Actions
Pin to top, snooze (in 15 minutes, 1 hour, 3 hours, tonight, tomorrow morning, or next week), duplicate, archive, mark as in progress, and save as a template.`,
    r: ["tasks-details", "tasks-templates"] },
  { s: "tasks-time-tracking", t: "Track time on a task", k: "timer time tracking estimate",
    d: "Time a task and compare it with your estimate.",
    b: `## Time tracking
Start the timer on a task. Tracked time is compared with your estimate.`,
    r: ["tasks-focus"] },
  { s: "tasks-focus", t: "Use the focus timer", k: "focus timer pomodoro breaks",
    d: "Alternate focus sessions and breaks.",
    b: `## Focus timer
The focus timer alternates focus sessions and breaks. You can change their lengths.`,
    r: ["tasks-goals"] },
  { s: "tasks-goals", t: "Set a daily goal and build a streak", k: "goal streak daily",
    d: "Choose how many tasks to finish each day.",
    b: `## Goals
Set a daily goal for how many tasks to finish, and build a streak of days you reach it.`,
    r: ["tasks-views"] },
  { s: "tasks-categories", t: "Organize with categories and tags", k: "categories tags organize",
    d: "Group tasks by category and tag.",
    b: `## Categories and tags
Add tasks to categories, or type @category when you ask Munetios AI. Add #tags to filter tasks later.`,
    r: ["tasks-sort-filter"] },
  { s: "tasks-sort-filter", t: "Sort, filter, and select many tasks", k: "sort filter bulk select undo",
    d: "Find tasks fast and change many at once.",
    b: `## Sort and filter
Sort by your own order, due date, priority, newest, or title. Filter by priority and tag.
## Select many
Select many tasks to move, archive, complete, or trash them. Undo is always available.`,
    r: ["tasks-categories"] },
  { s: "tasks-templates", t: "Templates and Later", k: "templates later",
    d: "Reuse task setups and park ideas for later.",
    b: `## Templates
Save a task as a template to reuse it. Templates and Later are in the sidebar.`,
    r: ["tasks-snooze"] },
  { s: "tasks-share", t: "Share tasks", k: "share task link",
    d: "Share tasks and custom task links.",
    b: `## Share
Share a task, or create a custom task link to send to someone.`,
    r: ["tasks-get-started"] },
  { s: "tasks-export", t: "Export tasks", k: "export ics csv markdown backup",
    d: "Export as calendar, spreadsheet, or Markdown.",
    b: `## Export
Export your tasks as a calendar (.ics), a spreadsheet (.csv), or Markdown (.md). Import the .ics into Munetios Calendar to see due dates there.`,
    r: ["tasks-guest-move", "calendar-import-export"] },
  { s: "tasks-guest-move", t: "Move guest tasks into your account", k: "guest backup import sign in move",
    d: "Keep tasks you made before signing in.",
    b: `## Move guest tasks
1. As a guest, export a backup.
2. Sign in.
3. Import the backup.`,
    r: ["tasks-export"] },
  { s: "tasks-command-palette", t: "Use the command palette", k: "command palette search keyboard",
    d: "Search tasks, views, and actions from the keyboard.",
    b: `## Command palette
Open the command palette to search tasks, views, and actions.`,
    r: ["accessibility-keyboard"] },
]);
