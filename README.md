# WAMS Registration Portal

A clickable prototype of the Woodward Academy Middle School course registration portal. It replaces the paper registration form that students carried to each teacher.

Open `index.html` in a browser. No build step or server is needed. The same page is published as a Claude artifact; `index.html` is that page wrapped in a full HTML document (doctype, viewport and icon) so it also works on its own or on a web server. `favicon.svg` is the tab icon as a separate file, and `docs/` holds the proposal and user guide PDF (written Dec 7, before the Dec 8 changes below). Use the **Viewing as** menu at the top to switch roles, **Back to sign-in** to return to the start, and **Reset demo** to restore the sample data.

## Every page

- A **Help** button opens a help center with short video placeholders for that role.
- People with more than one role (for example a teacher who is also a parent, or a teacher who is also a department head) get a role switch in the header.
- A **what to do next** banner with one button, tailored to the person.
- **Key dates** with days left; anything overdue turns red. Dates are set in Settings.
- A collapsible **How this works** card, **?** help buttons with instructions and who to ask, and tap-to-learn course and level details.
- Three status colors: green done, slate waiting on someone, gold your turn.

## Roles

- **Student**: current information, next year's recommendations (read only, with Upper School course numbers), elective selection with eligibility filters and schedule checks, 1 to 3 backup choices in order of preference (at least one is required to submit), and a **Submit my electives** step that explains what happens next. Students can request a level change; they are then prompted to meet the teacher in tutorial, with preparation guidelines. Students can make changes until a parent signs.
- **Parent**: everything the student sees, a child switcher for families with more than one student, **Send back** to the student, signature (typed or drawn) with the date and an agreement to sign electronically (date, time and device are recorded), an academic waiver with a full disclaimer and acknowledgments, a printable plan, a **Who to ask** contact list, a **Request for changes after final approval** (sent to the Principal and Assistant Principal; can be withdrawn while waiting), a **Messages** thread shared with teachers and the counselor, access for both parents in separate households (either can sign, both are notified, history shows who signed), and an **Español** option for family pages (the Spanish text is a draft and should be reviewed).
- **Teacher**: a home screen of class cards with progress, class rosters with semester grades and sample MAP Growth scores (Math, Reading, Language Usage), "Possible move up" and "Check placement" hints, bulk level changes, a tracker (default, changed and confirmed, pending confirmation, open requests) where each count can be clicked to show only those students, a Submit class button at the top and bottom of each roster, and a **practice mode** that works on a throwaway copy. Requests covers student level-change requests and, for arts and PE, elective approvals. Messages holds a conversation thread for each student.
- **Department head**: teaches too, so My classes holds their own rosters. The Department head tab holds Level changes, Consistency and Course demand. Every level change a teacher approves, in any grade, comes to the head with the teacher's notes, grade and MAP scores; the head can Approve, Deny (the recommendation returns to the default and the teacher and family are notified) or Send to admin. Department heads do not review waivers. Heads of PE, Art and Performing Arts also see elective requests for their areas.
- **Counselor / Principal / Assistant Principal**: completion tracking with dated progress (click any step to see exactly who is missing it, with a Remind button per person and Remind all), reminders to teachers, students and families, final approval (one at a time or all ready), sending approved plans to Veracross (simulated), automatic reminders before each due date, a staff-only Reports tab (summer tutoring requirements, level-change trends by department and teacher, waiver outcomes, and **Past years**: search any earlier year's archive by student and open a read-only copy of that year's registration), waivers (the Principal and Assistant Principal can decide any open waiver), requests for changes after final approval (approving removes final approval, takes the plan out of Veracross and reopens it; a parent signs again), feedback sent from every page, elective change requests, course demand, export for scheduling (CSV with course numbers), each student's history, a list of students, families and teachers who haven't signed in yet (with an email reminder), a read-only **view as** mode for counselors and IT (logged in the student's history), and settings (dates, registration window, section size, course catalog and numbers, practice mode for teachers, and **Start a new school year**, which saves a downloadable read-only archive, clears every plan and moves the dates forward one year). Registration sheets (PDF) can be downloaded for one student, ticked students or a whole grade. Counselors see everything the Principal and Assistant Principal see. Only IT, the Principal and the Assistant Principal send plans to Veracross. Only the Principal and Assistant Principal can decide waivers, give final approval or change settings.
- **IT support**: everything the Principal and Assistant Principal see, read only, plus an IT tools tab to find any student, parent or teacher and view the portal exactly as they see it; recent view-as sessions are listed.

## Data

- Course names, levels, descriptions and Upper School course numbers come from the 2026-2027 Middle School and Upper School Scheduling and Curriculum Guides.
- Students, parents, teachers, department heads, grades and MAP scores are sample data. Real names: Principal Jessica Parsons, Assistant Principal Shannon Jackson, and counselors Naima Williams (7th grade) and Meredith Draper (8th grade).
- Last year's waiver outcomes in Reports are sample data.
- Changes are saved in the browser's local storage only. Nothing is emailed: reminders, signed copies and notices appear in the person's Updates in the portal. The live version would also send them by email.
- Registration sheet PDFs use jsPDF from cdnjs, so creating them needs an internet connection.

## Moving to production

- **Sign-in**: Woodward single sign-on (Microsoft or Google) with existing two-step verification.
- **Access**: nightly roster sync from Veracross. Teachers see only students in their own sections, enforced on the server for every request. Department heads see only their department's level changes. Parents see only their own children.
- **Notifications**: reminders and status changes sent by email or Veracross message.
- **Audit trail**: every recommendation, approval, waiver and decision is logged with who made it and when.

## Latest changes
- Family pages have three tabs: the plan, Messages and Help. Current classes and staff history are collapsed until opened.
- Staff tabs are grouped: Students, Requests, Reports and Settings. The completion list has search, a status filter and sorting.
- Plainer family wording, such as "backup choice" in place of "alternate". Grades still read "8th → rising 9th".
- One main button per screen, at the bottom right. Big actions show an Undo button for 10 seconds.
- Accessibility: skip link, focus kept inside pop-ups, tab roles. An axe-core scan of the main views reports no WCAG A or AA issues.
- Department heads teach too: a My classes tab holds their own roster, and the Department head tab holds Waivers, Level changes and Course demand.
- Every level change a teacher approves, in any grade, goes to the department head under Level changes, kept separate from waivers.
- Current class and MAP details are stacked: the course, level and teacher on one line with the grade underneath, and one MAP score per line.
- Teachers and their classes come from the 2026-27 teaching schedule. Each teacher has sample students, grades and MAP scores. Department heads: Jonathan Lee (English), Bella Gibson (Math), Nikki Moody (Science), Mendy Trotter (Social Studies), George Westlund (Literature), Patricia O'Sullivan (World Language), Eileen McWhorter (PE), Ryan Heming (Art) and Stephen Rotz (Performing Arts).
- Heads of PE, Art and Performing Arts see elective requests and course demand for their areas. Classes that need no recommendation, such as Strategies and Tools, show as reference rosters.
- Students are placed into the actual sections (blocks) from the teaching schedule. Academic and art classes hold up to 18 students; performing arts and PE classes hold up to 28.
- Rising 8th graders can ask a PE teacher to approve Physical Conditioning for Sports. The request appears under the PE teacher's Requests.
- Jonathan Lee and George Westlund are the sample teachers who are also parents.
- One alphabetical teacher list on the sign-in screen and in the Viewing as menu. Department heads appear in it and open their combined view: their classes, department head work and, if they have a child here, the parent view.
- Admin "Haven't signed in yet" shows three stacked lists: students, families ("Family of ...") and teachers, one per line. The student completion list collapses under its search and filters.
- Confetti in Woodward colors (no sound) when a student submits electives, a parent signs the plan, or a teacher submits a class. It is skipped for people who turn on reduced motion.

## Ease-of-use round (Dec 7)
- Updates button in the header for students, parents and teachers, with a count of new items, a short history and "Go there" links. One line under the banner shows the newest update instead of stacked notices.
- When a family must sign again, the signature box shows exactly what changed, who changed it and when.
- After signing, a signed copy (PDF) goes to every parent on file (email in the live version), and the other parent sees it in Updates.
- Before students submit electives, the portal points out things to double-check (approvals needed, missing or duplicate backup choice, prerequisites, semester timing).
- Add-to-calendar links for due dates and for the tutorial date in a level-change request.
- Teachers can save and reuse comments for families.
- Department heads, the Principal and the Assistant Principal can approve several level changes or waivers at once with one signature.
- Staff pages list what needs attention first; finished items are collapsed.
- Settings: import MAP scores and grades from CSV files, with a row-by-row check before anything changes (roster files are checked only).
- Reports: access log of every view and change to a student record, with search, filter and copy as CSV.
- Guided tour from the sign-in screen walks through the whole process, role by role.

## Dec 7 (afternoon)
- Waivers go straight to the Principal and Assistant Principal. Department heads no longer see waivers.
- Department heads review teacher level changes only: Approve, Deny, or Send to admin. Changes sent to admin appear under Requests › Level changes for the Principal and AP.
- Every comment box and note is labeled "Student and family can see this" or "Internal · staff only."
- MAP scores show Math, Reading and Language for every student, one per line.
- Recommendation consistency report (Reports, and a Consistency tab for each department head).
- Automatic reminders in Settings: choose days before each due date and who is reminded; the upcoming schedule is listed.
- Staff-only "Level change and waiver log" on each student record: teacher level changes and department head decisions, student requests and their outcomes, and waiver requests and decisions.
- Parents can edit a waiver request (it keeps its place in line) or withdraw it with a confirmation, only until the Principal or AP decides and only before the waiver deadline. Edits and withdrawals notify the other parent and the administrators, and earlier versions are kept in the staff log.
- After a denial, a family may submit one new waiver before the deadline, for a different class only.
- Counselors and IT see everything the Principal and AP see (Students, Requests, Reports, Settings, Updates, student logs). Only the Principal and AP can decide or approve. IT also has an IT tools tab for view-as.
- Registration sheets (PDF) for administrators, counselors and IT: 11 x 8.5 landscape, modeled on the 2025-26 scheduling sheet. Includes student information, current courses with level, block and first-semester grade, next year's Semester 1 and Semester 2 courses with course numbers (rising 9th), alternates, the teacher's final recommendation, department head approvals, electives with approval status, the HP/AP overload check, signatures and approvals, and every recommendation change, request and waiver. Download one student from their record, ticked students, or a whole grade (one PDF, alphabetical by last name; history continues onto a second page only when needed).
- Registration sheets also show any summer requirement and the Veracross export date. Batches can be ordered by last name or by homeroom, and can be limited to students with final approval.
- Cleaner sheet layout: current course, level and S1 grade in separate columns; year-long courses span both semesters; one Alternate column; a Recommendation column that says As recommended, Updated from X *, or Waiver approved; full update details in the log below.
- Final sheet design: large bold student name, status box, core and electives sections, exceptions-only recommendation column, compact signatures grid, and a key for * and †.
- Sheet column renamed Level change: 'Teacher rec: up from CP', 'Teacher rec: down from HP' or 'Waiver: up from EP', measured against the default (this year's) level.

## Dec 8
- Completion tab: click any step (Teacher recommendations, Electives submitted, Parents signed, Waivers decided, Final approval) to see exactly who is missing it. Teachers, students and families each have a Remind button, and each list has Remind all. Each list shows the wording of the reminder and when each person was last reminded. Waivers and Final approval lists link to the tab where they are decided.
- Teacher class tracker: each count (complete at default, changed and confirmed, pending confirmation, open student requests) is a filter that shows only those students. Select all then selects only the students showing. The "still needs your confirmation" warning has a Show it link.
- Electives: students choose at least 1 and up to 3 backup choices, in order. The registration sheet, export, course demand and the family view show all of them.
- Request for changes after final approval: parents ask from the plan page; the Principal or Assistant Principal approves (the plan reopens, a parent signs again) or denies with a note to the family. Shown under Requests › After final approval, in the student's history and on the registration sheet.
- Feedback button at the top of every page. Feedback goes to Reports › Feedback for the Principal, Assistant Principal, counselors and IT, with filters and New / Reviewed / Done.
- Settings › Start a new school year: download the archive, then type START and the new year to confirm. Past years stay listed and downloadable. Undo is available right after.
- Practice mode for teachers (Home tab): a yellow bar shows it is on, nothing is saved or sent, and leaving practice mode or switching roles puts everything back. Admins can turn it off in Settings.
- Past years (Reports › Past years) for every administrator, counselor and IT: pick a school year, search by name or student ID, and open a read-only record showing recommendations with level changes, electives and backup choices, signature, final approval, Veracross date, waivers and requests, and history. Each student record also has a Previous years section. The demo includes a sample 2025-2026 archive for this year's 8th graders; archives made with Start a new school year appear here automatically.
- The admin Requests tab "Elective requests" is now "Electives and Tools", since Tools approvals are at the top of it.

## Dec 14
- Veracross sync (Students › Veracross sync, plus a summary card on IT tools): every student is Sent, Ready to send, Needs resending, Failed (with the Veracross error), Changed and waiting for final approval, or Not ready. Filters, Send ready and changed, Retry failed, a Send button per student, and a sync history. IT, the Principal and the AP can send; counselors see the status. Shown only on admin and IT pages, on the admin student record and on registration sheets; teachers, students and families never see it.
- A plan that changes after it was sent is marked Needs resending automatically.
- Course demand: click any Requests or Alternates number to see the students under that row, with where the request came from (teacher recommendation, waiver, elective choice, backup choice) and how far along each student is. Works for department heads too. Estimated sections use 18 for academic and art and 28 for PE and performing arts (both set in Settings).
- Find a student: the same search box (name, student ID or parent) at the top of every admin page.
