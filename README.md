# WAMS Registration Portal

A clickable prototype of the Woodward Academy Middle School course registration portal. It replaces the paper registration form that students carried to each teacher.

Open `index.html` in a browser. No build step or server is needed. Use the **Viewing as** menu at the top to switch roles.

## Roles

- **Student**: current information, next year's teacher recommendations (read only, with levels and Upper School course numbers), and elective selection (two year-long, or one year-long and two semester, plus an alternate). Students can request a level change from a teacher at any time. After sending it they are prompted to meet the teacher one-on-one during tutorial, with guidelines for preparing (evidence, next-level expectations, goals, a workload plan). Once a parent approves, the plan locks and changes go through a request to the teacher or counselor.
- **Parent**: everything the student sees, plus plan approval with a typed or drawn signature and date, and an academic waiver for a higher level in one course. The waiver popup carries the full disclaimer, with an acknowledgment for each point.
- **Teacher**: class-by-class rosters with sample MAP Growth scores. Each student defaults to the same level. Changing a level requires confirming it was communicated to the student and family. Each student has one note for the family and one internal note. A tracker shows how many students are at default, changed and confirmed, pending confirmation, or have an open student request. A Submit class button sits at the top and bottom of each roster and stays disabled until every change is confirmed. Changes after a family approves trigger a re-approval alert. Arts and PE teachers approve elective requests in their area.
- **Counselor / Principal / Assistant Principal**: completion status for both grades, classes waiting on teachers, elective change requests, and waiver review (Approved / Denied, comments, signature).
- **Final approval**: after a parent signs, the Principal or Assistant Principal gives final approval, one student at a time or all ready students at once. A registration is ready once the parent has signed, any waiver is decided, and no requests are open. If anything changes afterward, final approval is cleared and the family approves again. Only the Principal and Assistant Principal can decide waivers or give final approval.

## Data

- Course names, levels and Upper School course numbers come from the 2026-2027 Middle School and Upper School Scheduling and Curriculum Guides.
- Students, parents, teachers and MAP scores are sample data. The only real names are the grade-level counselors (Dr. Naima Williams, Mrs. Meredith Draper), Principal Ms. Parsons and Assistant Principal Mrs. Jackson.
- All changes are saved in the browser's local storage only. **Reset demo** restores the starting data.

## Moving to production

- **Sign-in**: Woodward single sign-on (Microsoft or Google) with existing two-step verification.
- **Access**: nightly roster sync from Veracross. Teachers see only students in their own sections, enforced on the server for every request. Parents see only their own children.
- **Audit trail**: every recommendation, approval, waiver and decision is logged with who made it and when.
