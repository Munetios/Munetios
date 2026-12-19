// Munetios Help Center: Munetios Classroom.
window.MunetiosHelp.add("classroom", [
  { s: "classroom-get-started", t: "Get started with Munetios Classroom", p: true, k: "classroom teacher student role first time",
    d: "Choose teacher or student, then create or join a class.",
    b: `## Sign in and choose a role
1. Open Munetios Classroom and sign in with your Munetios account. Without signing in, you'll see the Classroom overview.
2. Choose I'm a teacher or I'm a student. Teachers can create classes; anyone can join classes as a student.
You can change this later in Classroom Settings, unless your school's administrator set your account as a student.
## The dashboard
Your classes appear as cards (or a list), with search, filters for Teaching and Enrolled, upcoming and missing work, work to review, upcoming class meetings, and recent announcements.`,
    r: ["classroom-create-class", "classroom-join-class"] },
  { s: "classroom-create-class", t: "Create a class", p: true, k: "create class new class teacher section subject room",
    d: "Teachers create classes and share a class code.",
    b: `## Create
1. Choose Create class (or + in the top bar).
2. Enter a class name, and optionally a section, subject, and room. If you belong to a school, you can link the class to it.
3. Choose Create. The class opens with its banner and class code.
## Next steps
- Share the [class code](#/a/classroom-class-code) or [invite people](#/a/classroom-invite).
- Customize the color and banner in [class settings](#/a/classroom-settings).`,
    r: ["classroom-invite", "classroom-class-code", "classroom-settings"] },
  { s: "classroom-join-class", t: "Join a class", p: true, k: "join class code invitation student",
    d: "Join with a class code or accept an invitation.",
    b: `## With a class code
1. Choose Join class.
2. Enter the code from your teacher. Codes are 5 to 10 letters or numbers.
3. Choose Join.
## With an invitation
Invitations sent to your email address appear at the top of your dashboard. Choose Accept or Decline. Links like classroom/#/join/code open Join class with the code filled in.
> Couldn't join? Check the code with your teacher. Codes can be reset, and teachers can turn off joining with the code.`,
    r: ["classroom-get-started", "troubleshooting-classroom"] },
  { s: "classroom-class-code", t: "Share or reset the class code", k: "class code reset copy display join link",
    d: "Copy, display, or reset the code students use to join.",
    b: `## Use the code
Select the class code on the banner to copy it, copy an invite link, or display it large for the room.
## Reset or turn off
Teachers can reset the code; the old one stops working and students who already joined stay in the class. In Settings > Class code and invitations you can turn off joining with the code, or hide the code from students.`,
    r: ["classroom-invite"] },
  { s: "classroom-invite", t: "Invite students and co-teachers", k: "invite email co-teacher students mail",
    d: "Invite people by email and write the invitation in Munetios Mail.",
    b: `## Invite
1. Open People.
2. Select the add-person button next to Teachers or Students.
3. Enter email addresses, separated by commas, spaces, or new lines.
4. Keep "Write an invitation email in Munetios Mail" on to open a prefilled draft, then choose Invite.
People with a Munetios account also get a Classroom notification. Pending invitations are listed under Invited, where you can revoke them.`,
    r: ["classroom-people", "classroom-class-code"] },
  { s: "classroom-stream", t: "Post announcements on the Stream", k: "stream announcement post schedule comments",
    d: "Share updates, schedule them, and discuss them.",
    b: `## Post
Select "Announce something to your class", write your announcement, add attachments, and choose Post. Teachers can also schedule an announcement or save it as a draft.
## Comments
Open class comments under an announcement to reply. Teachers choose whether students can post and comment in [settings](#/a/classroom-permissions).`,
    r: ["classroom-permissions", "classroom-create-assignment"] },
  { s: "classroom-create-assignment", t: "Create an assignment", p: true, k: "assignment create classwork due date points rubric topic",
    d: "Create work with instructions, attachments, points, and a due date.",
    b: `## Create
1. Open Classwork and choose Create > Assignment.
2. Add a title and optional instructions. Instructions support italic, underline, strikethrough, lists, and links.
3. Add attachments from Munetios Drive, upload files, create a new document, or add a link.
4. Choose who it's for (all students or some), the points, the due date, a topic, and a grade category.
5. Choose Assign, Schedule, or Save draft.
## Options
- Students can unsubmit.
- Accept work after the due date.
- Write an email to students in Munetios Mail after you assign.`,
    r: ["classroom-kinds", "classroom-rubrics", "classroom-attachments"] },
  { s: "classroom-kinds", t: "Types of classwork", k: "quiz question material project ungraded assignment",
    d: "Assignments, quizzes, questions, materials, projects, and ungraded activities.",
    b: `## Types
- Assignment and Project: work students turn in, usually graded.
- Quiz: multiple choice, checkbox, and short answer questions scored automatically.
- Question: one short answer or multiple choice question. You can let students see classmates' answers after they answer.
- Material: information and files, with nothing to turn in.
- Ungraded activity: work to turn in without points.
## Statuses
Draft, Scheduled, Assigned, Turned in, Done late, Returned, Missing, and Graded.`,
    r: ["classroom-quizzes", "classroom-create-assignment"] },
  { s: "classroom-quizzes", t: "Create a quiz that grades itself", k: "quiz automatic grading correct answers short answer",
    d: "Mark correct answers and let Classroom score turned-in quizzes.",
    b: `## Build a quiz
1. Choose Create > Quiz.
2. Add questions. For multiple choice and checkboxes, add choices and mark the correct ones. For short answers, list accepted answers separated by commas, or leave it empty to grade it yourself.
3. Set points for each question. Leave the quiz's points empty to use the total.
## Scoring
When a student turns in a quiz, Classroom scores it and sets a draft grade. Students don't see the correct answers or their score until you return their work.`,
    r: ["classroom-grade-return", "classroom-kinds"] },
  { s: "classroom-topics", t: "Organize classwork with topics", k: "topics organize rename delete",
    d: "Group classwork into topics.",
    b: `## Topics
Choose Create > Topic in Classwork. Pick a topic when you create work, filter Classwork by topic, and rename or delete topics from their menu. Deleting a topic keeps its classwork, without a topic.`,
    r: ["classroom-create-assignment"] },
  { s: "classroom-schedule", t: "Schedule work and save drafts", k: "schedule draft publish later",
    d: "Publish work later, or keep it as a draft.",
    b: `## Schedule
In the editor, choose Schedule and pick a date and time in the future. Scheduled work publishes automatically, and students are notified.
## Drafts
Save draft keeps work visible only to teachers. Published work can't go back to a draft.`,
    r: ["classroom-create-assignment"] },
  { s: "classroom-attachments", t: "Attach Drive files and OmniWrite documents", k: "attachments drive omniwrite copy each student upload link starter text pre type search folders access request",
    d: "Share files with students, give each student a copy, and type starter text.",
    b: `## Add attachments
Use Drive to pick files from Munetios Drive, Upload to add files (they're saved in your Drive under Munetios Classroom), New document to create an OmniWrite document, or Link.
## Add from Drive
Search your Drive, or browse Recent, My Drive, Shared with me, and Starred. Filter by file type, open folders, and select as many files as you need. Each file shows its owner, date, and size.
## Starter text
Choose Edit document on one of your OmniWrite documents (New document opens it right away) and type the text students should start with, then choose Done. When each student gets a copy, every copy starts with your text.
## Student access for documents
For OmniWrite documents and Office files, choose Students can view, Students can edit, or Make a copy for each student (the default for documents). When you assign the work, Classroom shares the file with the assigned students in Munetios Drive, or makes a copy for each student in the class folder and shares it with them as an editor. Encrypted files are shared with the keys students need.
Students who join later get access automatically the next time a teacher opens the class. A student can also choose Ask for access, which notifies the teachers, and their Classroom shares the document right away.
> Locked Drive files can't be shared, so students can't open them.`,
    r: ["classroom-turn-in", "drive-share-people"] },
  { s: "classroom-turn-in", t: "Turn in an assignment", p: true, k: "turn in submit mark as done unsubmit student",
    d: "Add your work and turn it in, or unsubmit to change it.",
    b: `## Turn in
1. Open the assignment.
2. In Your work, add files from Drive, upload, create a document, or add a link. For questions and quizzes, answer the questions.
3. Choose Turn in (or Mark as done when there's nothing to attach) and confirm.
When you turn in Drive files, your teachers get comment access to them.
## Unsubmit
Choose Unsubmit to change your work, then turn it in again. Your teacher may turn this off, and some work doesn't accept late submissions.`,
    r: ["classroom-turn-in-omniwrite", "classroom-private-comments"] },
  { s: "classroom-turn-in-omniwrite", t: "Write and turn in documents", k: "omniwrite turn in floating button document assignment your copy view only",
    d: "Write in OmniWrite inside Classroom, then turn in from the same page.",
    b: `## Documents open in Classroom
Documents from an assignment open on their own page in Classroom, with the full OmniWrite editor inside it. Your copy is listed in Your work as "Your copy of" the teacher's document. Files you can only view open read-only, and PDFs, images, and text files open in Classroom too. Use the open button at the top to open the file in OmniWrite or Drive instead.
## Turn in
Choose Turn in at the top of the page. In OmniWrite on its own, use the floating Turn in button at the bottom right.
## What it does
1. Waits for OmniWrite to finish saving to Drive.
2. Attaches the document to your work if it isn't attached yet.
3. Gives your teachers comment access in Drive.
4. Turns in your work.
After you turn in, the button changes to Unsubmit when your teacher allows it.`,
    r: ["classroom-turn-in", "omniwrite-drive"] },
  { s: "classroom-private-comments", t: "Private comments and class comments", k: "private comments class comments teacher student",
    d: "Talk privately with your teacher, or with the whole class.",
    b: `## Private comments
Private comments on an assignment are visible only to you and your teachers. They're encrypted at rest.
## Class comments
Class comments are visible to everyone in the class. Teachers decide whether students can comment.`,
    r: ["classroom-turn-in", "classroom-privacy"] },
  { s: "classroom-grade-return", t: "Grade and return work", p: true, k: "grade return feedback draft grade review student work",
    d: "Review submissions, add feedback, and return grades.",
    b: `## Review
1. Open an assignment and choose Student work (or Review work).
2. Filter by status, and type draft grades directly in the table, or open a student.
3. In a student's view, score the rubric, enter a draft grade, write feedback, and add private comments. Use the arrows to move between students.
## Return
Select students and choose Return, or choose Return in a student's view. Students then see their grade, feedback, and rubric scores. Returning work without a grade is allowed; Classroom tells you how many have no grade.`,
    r: ["classroom-rubrics", "classroom-gradebook"] },
  { s: "classroom-rubrics", t: "Create and use rubrics", k: "rubric criteria levels scoring",
    d: "Score work against criteria that add up to a draft grade.",
    b: `## Create a rubric
In the editor, choose Add criterion. Each criterion has a title, an optional description, and levels with points and titles.
## Score with a rubric
In a student's view, choose a level for each criterion. When every criterion is scored and the grade box is empty, Classroom calculates the draft grade from the rubric, scaled to the assignment's points.`,
    r: ["classroom-grade-return"] },
  { s: "classroom-gradebook", t: "Use the gradebook", p: true, k: "gradebook grades overall weighted categories csv export",
    d: "See every grade, sort and filter, and export a CSV file.",
    b: `## Gradebook
Open Grades in a class. Teachers see students, assignment columns, grades (draft grades are marked), missing and late indicators, and overall grades. Sort by name or overall grade, filter by grade category, and show only students with missing or late work.
## Export
Choose Export CSV to download the gradebook. Column headings use your language.
## Students
Students see only their own work and grades, plus their overall grade when the teacher turns that on.`,
    r: ["classroom-grade-settings", "classroom-grade-return"] },
  { s: "classroom-grade-settings", t: "Set up grade categories and weights", k: "grading categories weighted total points missing zero overall",
    d: "Choose how overall grades are calculated.",
    b: `## Overall grade calculation
In Settings > Grading choose Total points, Weighted by category, or No overall grade.
## Categories
Add grade categories with weights (for example Homework 25% and Tests 75%) and pick a category for each assignment. Only categories with graded work count.
## More options
- Show overall grade to students.
- Count missing work as zero until it's graded.`,
    r: ["classroom-gradebook"] },
  { s: "classroom-people", t: "Manage people in a class", k: "people remove mute co-teacher owner transfer",
    d: "Mute students, remove members, and transfer ownership.",
    b: `## Students
Use a student's menu to email them, mute or unmute them, or remove them. Muted students can't post or comment.
## Co-teachers
Co-teachers can manage the class, but only the owner can delete it or remove co-teachers. The owner can make a co-teacher the class owner and become a co-teacher.`,
    r: ["classroom-invite", "classroom-permissions"] },
  { s: "classroom-permissions", t: "Choose who can post and comment", k: "student permissions post comment stream",
    d: "Control student posting and how classwork appears on the Stream.",
    b: `## Student permissions
In Settings > Stream, choose Students can post and comment, Students can only comment, or Only teachers can post or comment.
## Classwork on the Stream
Show attachments and details, show condensed notifications, or hide notifications.`,
    r: ["classroom-settings"] },
  { s: "classroom-settings", t: "Customize class settings", k: "settings color banner name description appearance notifications privacy",
    d: "Change details, appearance, codes, grading, notifications, and privacy.",
    b: `## Settings
- Class details: name, section, subject, room, and description.
- Appearance: class color (or a custom color) and banner.
- Class code and invitations.
- Stream permissions, grading, and notifications (students get Classroom notifications for new posts).
- Privacy: whether students can see the class list.
- Munetios apps: Meet link, Drive class folder, Calendar, and WebFilter.
Choose Save changes to apply them.`,
    r: ["classroom-permissions", "classroom-archive"] },
  { s: "classroom-calendar", t: "Class calendar and Munetios Calendar", k: "calendar events schedule ics due dates meetings",
    d: "See due dates and class meetings, and add them to Munetios Calendar.",
    b: `## Calendar
The Calendar tab and the Calendar page show due dates and class meetings by month, or as an agenda on small screens. Teachers can add class meetings that repeat, with a location and a Meet link.
## Munetios Calendar
Choose Add to Munetios Calendar. Calendar creates a "Munetios Classroom" calendar and keeps it up to date each time you sync again. You can also download an .ics file for any calendar app.`,
    r: ["classroom-meet", "calendar-import-export"] },
  { s: "classroom-meet", t: "Add a Munetios Meet link", k: "meet video meeting link class",
    d: "Put a meeting link on the class banner.",
    b: `## Add a link
In Settings > Munetios apps, paste a Meet link or choose Create meeting, then Save. The link appears on the class banner and class cards. Where Meet runs on its own site, Create meeting opens Meet in a new tab so you can create the meeting and paste its link.
Guests can still join Munetios Meet meetings without an account when the host allows it.`,
    r: ["meet-start", "classroom-calendar"] },
  { s: "classroom-webfilter", t: "Manage class websites with WebFilter", k: "webfilter websites allow block allowlist class connect",
    d: "Connect a class to a WebFilter class and manage its websites.",
    b: `## Connect
1. In Settings > Munetios apps, find Class websites.
2. Choose your WebFilter workspace and one of the WebFilter classes you manage, then Connect.
## Manage websites
Add Allow, Always allow, or Block rules, remove rules, and turn Allowlist only on or off for the connected class. Changes go through WebFilter, which checks your permissions and the current policy version. Devices get the change at their next sync.
> You need to be a WebFilter Admin or the Teacher assigned to that class. Monitoring and remote device commands stay in the WebFilter console.`,
    r: ["webfilter-classes", "webfilter-allowlist-only"] },
  { s: "classroom-files", t: "Class files and the Drive folder", k: "files drive folder class folder",
    d: "Find files attached in a class.",
    b: `## Files
The Files tab lists files attached to posts in the class, and the files you turned in. Teachers can create a class folder in Munetios Drive and open it from Files or Settings.`,
    r: ["classroom-attachments"] },
  { s: "classroom-todo", t: "See what's due with To-do", k: "to-do assigned missing done student work",
    d: "Students see assigned, missing, and finished work in one place.",
    b: `## To-do
Open To-do to see Assigned, Missing, and Done work across your classes. Filter by class. Missing work is work past its due date that isn't turned in.`,
    r: ["classroom-turn-in"] },
  { s: "classroom-notifications", t: "Classroom notifications", k: "notifications bell new work returned comments",
    d: "Get notified about new work, returned work, and comments.",
    b: `## Notifications
The bell shows new work, new announcements, returned work, grade updates, private comments, turned-in work (for teachers), and invitations. Choose Mark all as read to clear them. Read notifications are removed after 90 days.`,
    r: ["classroom-private-comments"] },
  { s: "classroom-archive", t: "Archive, restore, leave, or delete a class", k: "archive restore delete leave class",
    d: "Archived classes are read-only and can be restored.",
    b: `## Archive
Archive a class from its card menu or Settings. It becomes read-only for everyone and moves to Archived classes. Restore it anytime.
## Leave
Students and co-teachers can leave a class from Settings.
## Delete
Only the owner can delete a class, and only after archiving it. Deleting removes all posts, submissions, grades, and comments for everyone. Files stay in each person's Munetios Drive.`,
    r: ["classroom-settings"] },
  { s: "classroom-schools", t: "Schools and administrators", k: "school admin administrator teachers only",
    d: "Create a school, add members, and see the school's classes.",
    b: `## Create a school
Teachers can create a school in Classroom Settings > Schools and become its administrator.
## Administrators
Administrators add members by their Munetios accounts as administrators, teachers, or students, see the school's classes, and can open and archive them. They can't post or grade. Turn on Only teachers create classes so students in your school can't switch to a teacher profile.`,
    r: ["school-admin-help", "classroom-privacy"] },
  { s: "classroom-privacy", t: "Privacy and student data in Classroom", k: "privacy ferpa coppa student data encryption",
    d: "How Classroom protects student information.",
    b: `## Privacy
- No ads and no analytics.
- Students only ever receive their own grades, submissions, feedback, and private comments. The server enforces this.
- Classmates see each other's names, not email addresses, and teachers can hide the class list from students.
- Connections use HTTPS. Answers, feedback, and private comments are encrypted at rest. Classroom isn't end-to-end encrypted: the server decrypts them to show them to you and your teachers.
## For schools
Schools should review their obligations under laws such as FERPA and COPPA before using Classroom with students.`,
    r: ["privacy-school", "classroom-schools"] },
]);
