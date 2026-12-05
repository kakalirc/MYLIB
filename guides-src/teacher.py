"""Teacher guide wording."""
from guide import Guide, steps, note, table, chips, box, g2, g3, h3, bullets, screen, call
import common


def guide():
    g = Guide('teacher', 'Teacher', 'Step-by-step help for teachers: classes, attendance, homework, '
              'the Question Bank, practice papers and your earnings.')
    common.getting_started(g, 'the admin or your colleagues')

    g.add('whatsnew', 'Start here', 'What’s new in this edition', 'The biggest additions since the last guide.', g2(
        box('Pending Action Items', 'One list of everything waiting for you, with a count on the menu and a gold strip on your Dashboard.'),
        box('Teacher Home & navigation', 'A redesigned dashboard with quick actions, a live day summary and searchable navigation. First login includes a one-time LIB Teaching Methodology and student lifecycle walkthrough; daily feature tips remain separate.'),
        box('Student 360°', 'A student-and-subject view of class balance, upcoming classes, attendance history, study plans and homework.'),
        box('Class Frequency', 'Set how many classes each student has on each weekday. The office uses it for fees and the schedule.'),
    ) + g2(
        box('Mark demos done', 'After a demo, press <b>✓ Mark done</b> and add a line on how it went.'),
        box('Class timings to correct', 'Classes at 00:00, 01:00 or 02:00 are placeholders: put in the real time.'),
    ) + note('Where to find it', 'Pending Action Items is at the top of the menu, under Dashboard, with Star Teacher below it when it is on. Class Frequency Setup is in the My Classes group. '
             'Use the searchable left menu on desktop or open Menu and use its search field or the bottom navigation on mobile. The first-login teaching-methodology walkthrough is shown once per teacher account; choose Continue later to save your place and resume on a later login. Revisit the guidance at any time through Help & Search. Daily feature tips are separate and may appear when an eligible feature is available; Open Feature takes you to the related screen. '
             'Tap <b>?</b> next to a heading in the app for quick help on that screen.', 'tip'), new=True)

    g.add('portal', 'Overview', 'Your portal', 'Your available tabs depend on the access the admin has enabled for your account. Your student and class information is limited to your own teaching assignments.', table(
        ['Tab', 'What you do there'], [
            ['Dashboard', 'Daily welcome, today’s classes, quick actions, earnings, alerts and AI tools'],
            ['Pending Action Items', 'Everything waiting for you, one tap to each'],
            ['Class Schedule', 'Create, run and export your timetable'],
            ['My Students Class Frequency / Class Frequency Setup', 'Review or update each student’s weekly classes per subject'],
            ['My Students', 'Contacts, subjects and class balances of your students'],
            ['Student 360°', 'A student-and-subject view of learning progress, class history and next actions'],
            ['Study Plans', 'Topic roadmap for each student and subject'],
            ['Homework', 'Assign, track and review homework'],
            ['Question Bank*', 'Review questions, build practice papers, mark attempts'],
            ['Research*', 'Lesson prep, student insights, question research, resources'],
            ['Knowledge Arena', 'Play available grade-appropriate learning games'],
            ['Analytics', 'Demo Analysis, Class Delivery Intelligence and Teacher Performance Intelligence'],
            ['Availability', 'Weekly windows, leave and the free-slots report'],
            ['My Attendance Report', 'Your history and your students’ balances'],
            ['Give Attendance', 'Record the classes you have held'],
            ['My Profile', 'Contact details, bank and UPI, online class link, photo'],
            ['Setup', 'Change your password'],
        ]))

    g.add('methodology', 'Start here', 'LIB Teaching Methodology and the student lifecycle', 'Open Student 360° → LIB Methodology (the first tab) for the teaching principles, then use Student Lifecycle for the operational workflow.', steps([
        ('Understand the learner', 'In Student 360° → Overview, review the learner’s grade, board, current level, strengths, learning gaps, goals, subjects, class balance, attendance, homework and progress.'),
        ('Plan the learning journey', 'Maintain a topic-wise Study Plan with clear objectives, sequence and milestones. Update each topic as Not started, In progress or Done.'),
        ('Prepare before every class', 'Use Research → Lesson Prep where available to prepare the chapter flow, explanations, examples, common mistakes and practice questions. Check generated material against the prescribed textbook and the Study Plan.'),
        ('Deliver an effective class', 'Recap previous learning, explain and demonstrate the concept, encourage participation and check understanding through questions. Record attendance promptly in Give Attendance.'),
        ('Practise and reinforce', 'Assign relevant homework or practice. Review submissions, give specific marks and constructive feedback, and identify what needs reinforcement.'),
        ('Evaluate and improve', 'Review learning outcomes, identify gaps, update the Study Plan and record important observations. Use Student 360° to plan the next step and flag low balances or renewal needs early.'),
    ]) + h3('The ten-stage Student Lifecycle') + table(['Stage', 'Expected teacher action'], [
        ['1. Student Assigned', 'Confirm the student is assigned to your teaching subjects.'],
        ['2. Student 360° – Review', 'Review profile, subjects, subscription, balance and history.'],
        ['3. Class Planning & Scheduling', 'Check weekly frequency and the actual class schedule.'],
        ['4. Study Plan', 'Create or maintain the topic-wise learning roadmap.'],
        ['5. Lesson Planning & Teaching', 'Prepare the next lesson and teach to a clear learning outcome.'],
        ['6. Attendance & Class Records', 'Record attendance accurately in the existing Give Attendance workflow.'],
        ['7. Homework & Assessments', 'Assign practice, review submissions and provide feedback.'],
        ['8. Progress Review', 'Review outcomes and identify learning gaps.'],
        ['9. Notes & Follow-ups', 'Record observations and parent follow-ups in the existing notes workflow.'],
        ['10. Ongoing Student Management', 'Review class balance, renewals and student history.'],
    ]) + note('The LIB teaching cycle', 'Understand → Plan → Teach → Practise → Evaluate → Improve. A class is successful when the student understands the concept and can demonstrate that understanding independently. The Student Lifecycle tab shows each stage’s status and an Open action for its existing workflow.', 'tip') + note('First-login walkthrough', 'The guided introduction appears once per teacher account. Continue later saves your place for the next login. After completion, it does not appear automatically again; this guide and Help & Search remain available whenever you need a refresher.', 'tip'), new=True)

    g.add('dashboard', 'Overview', 'Dashboard', 'Everything you need at the start of the day.', g3(
        '<div class="stat"><div class="big">Given</div><div class="s">Classes given today</div></div>',
        '<div class="stat"><div class="big">Earned</div><div class="s">Earned this month so far</div></div>',
        '<div class="stat"><div class="big">Renew</div><div class="s">Students needing renewal</div></div>',
    ) + table(['Card', 'What it shows'], [
        ['Today’s classes', 'Time, student, subject, type and status'],
        ['My earnings', 'Hidden until you enter your password'],
        ['Month in review', 'Last month’s classes and earnings'],
        ['Student milestones', 'Alerts at 25, 50, 100 and 200 classes'],
        ['Low balance alert', 'Students down to their last few classes'],
        ['Not seen in a while', 'No class for 10 days or more'],
        ['My demo classes', 'Mark demos done; status and bonus earned'],
        ['Expiring soon', 'Classes about to lapse'],
        ['Study plans', '“X without a plan”: tap it to go straight to Study Plans'],
    ]))

    g.add('pending', 'Overview', 'Pending Action Items', 'Everything waiting for you, in one place.', bullets([
        'The number on the menu and the gold strip on your Dashboard count every item. Tap an item to go straight to it.',
        'Attendance can be given only for the current month, so mark every class before the month ends.',
    ]) + table(['Counted item', 'What to do'], [
        ['Today’s classes not done', 'Today’s classes whose time has passed'],
        ['Class timings to correct', 'Classes at 00:00, 01:00 or 02:00'],
        ['Schedule setup', 'No Class Frequency or no upcoming classes'],
        ['Demos to mark done', 'Demos you have given'],
        ['Homework and papers', 'Work your students have submitted'],
        ['No study plan', 'Students without a plan yet'],
        ['Unread messages', 'Chats, notifications and announcements'],
        ['Availability not set', 'Add your weekly hours'],
    ]) + note('Keep an eye on', 'Reminders, not counted: lesson prep, expiring classes, renewals, low balances, students not seen, '
              'late homework or papers, your open support tickets.', 'tip'), new=True)

    g.add('star', 'Overview', 'Star Teacher', 'A monthly points game, just for fun, when the office switches it on.', bullets([
        'Find it below Pending Action Items. Only you see your own points.',
        'Points for classes marked the same day, remarks, homework given and reviewed within 48 hours, practice papers, study plans, '
        'lesson prep, shared resources, demos, renewals and using the app.',
        'The <b>+number</b> next to it in the menu is what you can earn right now: open <b>Earn now</b> to see how.',
    ]) + chips([
        ('Bronze', 'c-orange', '100 points in the month'),
        ('Silver', 'c-grey', '250 points'),
        ('Gold', 'c-gold', '450 points'),
        ('Platinum', 'c-char', '700 points'),
    ]) + note('Trophy shelf', 'Badges you earn stay on your trophy shelf, even after the month ends.', 'tip'), new=True)

    g.add('frequency', 'Classes', 'Class Frequency and class timings together', 'Configure the recurring weekly pattern and the actual time for every class in one guided workflow.', steps([
        ('Open Student 360', 'Go to Student 360°, select the student and subject, then choose <b>Set up frequency & timings</b>.'),
        ('Choose class type', 'Select Individual or Group where both are available.'),
        ('Set weekday frequency', 'Enter the number of classes on Monday through Sunday. Use zero for days with no class.'),
        ('Enter each class time', 'A separate time field appears for every weekly occurrence. Enter a valid time for each one.'),
        ('Preview the schedule', 'Review the dates, weekdays and times before confirming.'),
        ('Confirm', 'The weekly frequency and times are saved together, then the app updates future Pending classes using the existing scheduling rules.'),
    ]) + note('Important rules', ['Each class is 60 minutes.',
                                 'Past, overdue and completed classes must be preserved.',
                                 'Subscription limits, teacher leave, Group shared slots and Individual time conflicts still apply.',
                                 'The standalone Class Frequency Setup remains available for frequency-only maintenance.']) + h3('Existing placeholder class times') + bullets([
        'Older classes may still show placeholder times: <b>00:00</b> for Group, <b>01:00</b> or <b>02:00</b> for Individual.',
        'Review the weekly pattern and correct the time for each occurrence before generating future classes.',
    ]), new=True)

    g.add('schedule', 'Classes', 'Class schedule', 'My Schedule has three separate tabs: Timetable, Weekly Pattern and Extra Class. Attendance is recorded in one place.', h3('Timetable') + bullets([
        'Switch between <b>Today</b> and <b>By month</b>; filter by student and subject, review existing classes, edit permitted Pending classes and export.',
    ]) + h3('Weekly Pattern') + bullets([
        'Set recurring weekday frequency and the time for every occurrence, preview the generated timetable and confirm.',
        'Every class is 60 minutes.',
    ]) + h3('Extra Class') + bullets([
        'Use the separate <b>Extra Class</b> tab to add a one-off class, for example a makeup.',
        'Choose the student, subject, Group / Individual type, date and time. The form displays the shared subscription-pool balance.',
        'MY LIB checks the existing subscription pool and scheduled-class limit through the same server-side scheduling function. If no subscription credits are available or the limit is reached, scheduling is refused.',
    ]) + h3('Attendance') + bullets([
        'Record Present or Absent, count, mode and remarks only in <b>Give Attendance</b>.',
        'When attendance is saved, the matching timetable entry changes to Done automatically. Do not record the same class again from the timetable.',
        'Edit a pending class date and time, or undo a linked attendance record where permitted. Export to Excel.',
    ]) + note('Rules', ['Individual students never share a slot.', 'You cannot schedule on your own leave days.',
                        'Students and parents see the schedule read-only.']))

    g.add('attendance', 'Classes', 'Give attendance and your report', 'Keep the register accurate.', h3('Give Attendance') + steps([
        ('Choose the class', 'Pick the student, subject, type and mode.'),
        ('Mark it', 'Present or Absent, with remarks if needed.'),
        ('Check the balance', 'The form shows how many classes that student has left.'),
    ]) + note('Watch out', ['The app warns you if the student has no classes left or the entry is a duplicate.',
                            'You can record the current month only, never a future date. A gold box says so; from the 25th it turns red '
                            'and counts down the days until the month locks. For an earlier month, call the admin (tap the number).'], 'warn')
        + h3('My Attendance Report') + bullets([
            'Classes taught, by date, student and subject.',
            'Total present, absent and students taught.',
            'Subscription balances for every student mapped to you.',
        ]))

    g.add('availability', 'Classes', 'Availability, leave and free slots', 'Tell the centre when you can teach and when you cannot.', g3(
        box('Availability', ['Weekly windows for each day', 'Advisory only: classes can still be booked outside when needed']),
        box('Leave', ['From and to dates, with a reason', 'Blocks new scheduling in that window', 'Classes already booked stay as they are']),
        box('Free slots report', ['Free time inside your availability, after booked classes', 'For one day, or the month from today']),
    ))

    g.add('mystudents', 'Students', 'My Students', 'Everything about the students enrolled with you, in one list.', bullets([
        'One card per active student in your subjects: student and parent contact details, and their subjects.',
        'For each subject: classes subscribed, used and left, and the next expiry date.',
        'Search by student name, parent, phone or email.',
        'Fees and payments are not shown. Ask the admin about those.',
    ]))

    g.add('studentworkspace', 'Students', 'Student 360°: the student 360° view',
        'Use one student-and-subject view to prepare lessons and understand what needs attention.',
        steps([
            ('Choose the student', 'Open Student 360° and select a student from your own teaching assignments.'),
            ('Choose the subject', 'Select the subject you teach. The workspace is scoped to that student and subject.'),
            ('Review the overview', 'Check the shared class balance, weekly class frequency, next class, recent class records, study-plan progress and homework status.'),
            ('Take the next action', 'Use the section buttons to open the existing Study Plans, Homework, Attendance, Class Schedule, Class Frequency Setup or Lesson Prep workflow.'),
            ('Review attendance history', 'Choose Last 3 months, Last 6 months, Current financial year, a specific calendar month, All available history or a custom date range in Student Attendance History, then Export Excel if needed. This is a teacher-only view of students mapped to your assignments—not Admin Student Maintenance. History is read-only; existing month-locks, permissions and shared-balance rules remain unchanged. Only saved attendance entries count, not scheduled classes.'),
        ]))

    g.add('studyplans', 'Students', 'Study Plans', 'A topic roadmap for each student and subject.', steps([
        ('Open the plan', 'In the Study Plans tab (it opens in Report view), tap a student’s row, then pick the subject.'),
        ('Switch to edit', 'Tap <b>Edit</b>. Tap <b>+ Add topic</b> to add topics one at a time, with optional notes.'),
        ('Or fill it for you', 'Tap <b>✨ Suggest topics</b> or <b>📚 Add topics from textbook</b>.'),
        ('Order and tidy', 'Drag the ☰ handle to reorder; tap ✕ to delete a topic.'),
        ('Save', 'Students and parents can see the plan straight away.'),
    ]) + h3('Topic status') + chips([
        ('Not started', 'c-grey', 'The default when a topic is created'),
        ('In progress', 'c-gold', 'Currently being covered'),
        ('Done', 'c-green', 'Topic completed'),
    ]) + note('Good to know', ['One plan per student per subject.', 'Unlinking a textbook keeps it in the library.',
                               'Students and parents see the plan read-only.']))

    g.add('homework', 'Students', 'Homework: assigning', 'Tap <b>+ Add Homework</b> in the Homework tab.', steps([
        ('Choose student and subject', 'Pick any student mapped to you.'),
        ('Describe the work', 'Enter a title (required) and a description. The box is large, so give detailed instructions.'),
        ('Set the due date and Total Marks', 'For example 20: the student’s score will be out of this.'),
        ('Attach a file (optional)', 'Tap <b>Choose File</b> to add a PDF, image or document for the student.'),
        ('Link a Study Plan topic (optional)', 'Then tap Save.'),
    ]) + note('Editing', 'Tap <b>Edit</b> on any homework card to change it, whatever its status. The form reopens filled in.', 'tip'))

    g.add('homework2', 'Students', 'Homework: tracking and review', 'Filter the list to focus on what needs action.', chips([
        ('Assigned', 'c-grey', 'Waiting for the student to submit (the default view)'),
        ('Submitted', 'c-gold', 'The student has submitted: ready for your review'),
        ('Reviewed', 'c-green', 'You have given marks and feedback'),
        ('LATE', 'c-red', 'Past the due date; still shows under Assigned'),
    ]) + table(['Button', 'What it does'], [
        ['✓ Mark complete', 'For work done in class: moves Assigned to Submitted'],
        ['Mark reviewed', 'Enter marks and written feedback, then Save Review'],
        ['Reopen', 'Moves it back to Assigned if the student needs to redo it'],
        ['Remind', 'Opens WhatsApp with a reminder for assigned or late work'],
        ['WA (on Reviewed)', 'Sends the score and feedback by WhatsApp'],
        ['Delete', 'Removes the homework permanently'],
    ]) + note('Photos and files are private', 'Submitted photos and attached files open through secure links that only work for signed-in users. '
              'If a photo stops loading after you have had the app open for a few hours, tap Refresh.', 'tip'))

    # ---------------- Question Bank ----------------
    g.add('qb', 'Question Bank', 'The Question Bank', 'Questions taken from past board papers, checked by you before anyone uses them.', g3(
        box('Review Queue', 'New questions waiting for a teacher to check and approve.'),
        box('Full Question Bank', 'Every approved question you can use in papers.'),
        box('Practice Papers', 'Build papers, assign them and mark attempts.'),
    ) + h3('Finding questions') + steps([
        ('Choose Board, Subject and Grade', 'These three unlock everything else. You only see the subjects and classes you teach.'),
        ('Narrow it down', 'Filter by type (MCQ, Short, Long, Grammar, Unseen Passage and more), difficulty and <b>chapter</b>, or search the question text. <b>✕ Clear</b> starts again.'),
    ]) + screen(
        '<div class="m-h">Question Bank</div><div class="m-tabs"><span class="on">Review Queue <span class="m-badge" style="background:#a6432e">24</span></span>'
        '<span>Full Question Bank</span><span>Practice Papers</span></div>'
        '<span class="m-sel">CBSE</span><span class="m-sel">Sanskrit</span><span class="m-sel">Class 10</span>' + call(1) + '<br>'
        '<span class="m-sel">All types</span><span class="m-sel">All difficulties</span><span class="m-sel">Ch 3 · शिशुलालनम्</span>' + call(2)
        + '<span class="m-input">Search question text…</span>',
        '① Board, subject and class unlock the filters. ② Then narrow by type, difficulty, chapter or text.'))

    g.add('qbreview', 'Question Bank', 'Reviewing questions', 'You know your subject best: check each question before approving it.', screen(
        '<div class="m-card"><div class="m-meta"><input type="checkbox"> <b>Section B</b><span class="m-tag">Short</span><b>2 marks</b>'
        '<span style="color:#c99a3c;font-weight:700">medium</span><span>· Ch 3</span><span>· 2024</span><span class="m-dup">⚠ Already in bank</span>' + call(1) + '</div>'
        '<div>अधोलिखितं गद्यांशं पठित्वा प्रश्नानाम् उत्तराणि लिखत…</div>'
        '<div class="m-btns" style="justify-content:flex-end"><span class="m-btn">Show details</span><span class="m-btn p">✓ Approve</span>' + call(2)
        + '<span class="m-btn">Edit</span>' + call(3) + '</div></div>',
        '① Duplicate flag. ② Approve it. ③ Edit it first if something is wrong.') + steps([
        ('Open the details', 'Tap the question text or <b>Show details</b> to see the passage, answer and explanation.'),
        ('Fix anything wrong', 'Tap <b>Edit</b>: change the text, type, marks (half marks such as 1.5 are fine), difficulty, chapter or answer key. Tap Save.'),
        ('Approve', 'Tap <b>✓ Approve</b>. The question moves to the Full Question Bank and can be used in papers.'),
    ]) + note('Old syllabus', 'These questions are hidden; tick <b>Old syllabus only</b> to see them. Auto-fill never uses them, '
              'but <b>Swap</b> can add one.', 'tip'))

    g.add('qbchapters', 'Question Bank', 'Chapters and duplicates', 'Keep the bank tidy so papers are balanced across chapters.', h3('Chapters') + bullets([
        'Every question should belong to a textbook chapter. <b>No chapter</b> in red means it isn’t linked yet.',
        'Choose <b>No chapter yet</b> in the chapter filter to find them.',
    ]) + steps([
        ('Tick the questions', 'Use the box at the top left of each question card.'),
        ('Choose the chapter', 'In the bar that appears above the list.'),
        ('Tap Set chapter', 'All ticked questions move to that chapter. <b>Remove chapter</b> clears it.'),
    ]) + h3('Duplicates') + chips([
        ('⚠ Duplicate', 'c-red', 'The same question appears more than once'),
        ('⚠ Already in bank', 'c-red', 'An approved copy already exists, so you can leave this one'),
    ]) + note('Tip', 'Tick <b>Duplicates only</b> next to the filters to see just the repeated questions.', 'tip'))

    g.add('papers', 'Question Bank', 'Building a practice paper', 'A full board-style paper, filled from the approved bank in one tap.', steps([
        ('Start a paper', 'In <b>Practice Papers</b>, tap <b>+ New paper</b> and pick a blueprint, for example CBSE Class 10 Sanskrit, 80 marks. '
                          'Title and minutes are optional.'),
        ('Tick sections and lessons', 'Untick sections you don’t want; the total updates. Tick lessons for a lesson-only paper (none = all): '
                                      'this unticks Grammar, Writing, Unseen Passage and Translation, which use all chapters if you tick them back.'),
        ('Create and auto-fill', 'The app fills every section, balanced across chapters. If the bank runs short, the gap shows in red, '
                                 'for example “Section C: 12 of 15 marks”.'),
        ('Mark ready', 'When you’re happy, tap <b>Mark ready</b>: the paper changes from <b>Draft</b> to <b>Ready</b>. '
                        'Until it’s assigned you can still go <b>Back to draft</b> or <b>Delete paper</b>.'),
    ]) + h3('Adjust the questions') + table(['Button', 'What it does'], [
        ['Swap', 'Replace it with another approved question of the same type'],
        ['↑ ↓', 'Move it up or down'],
        ['Remove, + Add', 'Take one out, or add one to a section'],
        ['Re-run auto-fill', 'Fill the whole paper again, using the same sections and lessons'],
    ]))

    g.add('assign', 'Question Bank', 'Assigning and downloading papers', 'Send a ready paper to your students, or print it.', steps([
        ('Open the paper', 'Tap it in the Practice Papers list.'),
        ('Assign to students', 'Tap <b>Assign to students</b>. Students in the paper’s board, class and subject are listed first; '
                               'tick <b>Show my other students</b> to see the rest, with a ⚠ note saying why they don’t match.'),
        ('Set a due date', 'Then tap <b>Assign</b>. Students see it on their home screen straight away.'),
    ]) + note('Once assigned', ['The questions are fixed so every student gets the same paper.',
                                'You can remove a student until they start the paper.'], 'warn')
        + h3('Download as PDF') + bullets([
            '<b>⬇ Question paper PDF</b>: the paper as students would sit it.',
            '<b>⬇ With answer key</b>: the same paper with the answers.',
            'Both open a print view: choose <b>Save as PDF</b>, or print directly.',
        ]) + screen(
            '<div class="m-meta"><span class="m-tag" style="background:#3c5e42;color:#fff">Ready</span>Sanskrit · Class 10 · CBSE · <b style="color:#3c5e42">80 marks</b> · 38 questions</div>'
            '<div class="m-btns"><span class="m-btn">Back to draft</span><span class="m-btn p">Assign to students</span></div>'
            '<div class="m-tabs" style="margin-top:2mm"><span class="on">Students (6) <span class="m-badge" style="background:#c99a3c">2</span></span><span>Questions (38)</span>'
            '<span style="flex:1"></span><span>⬇ Question paper PDF</span><span>⬇ With answer key</span></div>',
            'A ready paper: assign it, then download it with or without answers.'))

    g.add('marking', 'Question Bank', 'Marking practice papers', 'MCQs are marked automatically. You mark the written answers.',
        '<p>A gold number on the <b>Practice Papers</b> tab shows how many papers are waiting. Open a paper, then its <b>Students</b> tab, '
        'and pick <b>Needs marking</b>.</p>' + steps([
        ('Tap Review', 'Next to a student who has submitted. Oldest submissions come first.'),
        ('Check MCQs', 'Already marked: you see the option picked and the correct one. Change the <b>Marks</b> or add a comment if needed.'),
        ('Mark written answers', 'Read the typed answer or tap a photo to open it full size; <b>Model answer</b> is there if you need it. '
                                 'Enter <b>Marks</b> and an optional comment.'),
        ('Add overall feedback', 'What went well and what to revise.'),
        ('Finish', '<b>Mark as reviewed</b>, or <b>Mark as reviewed &amp; next</b> to go to the next student. '
                   '<b>Save marks for later</b> keeps your work without finishing.'),
    ]) + note('Good to know', ['Answers you leave unmarked count as 0; the app asks before you finish.',
                               'The student and parent see the score and feedback as soon as you mark it reviewed.',
                               'Reopen a reviewed paper with <b>View / edit marks</b> to change it.']))

    # ---------------- Research ----------------
    g.add('research', 'Research', 'Research: lesson prep', 'An AI brief for the chapter you teach next.', steps([
        ('Pick the subject', 'Then the grade (only if the subject has more than one), a student if you like, and the board.'),
        ('Choose the chapter', 'Pick from the list (Question Bank chapters, then Study Plan topics) or type any topic. Add anything else to focus on.'),
        ('Read the brief', 'Key points, a teaching order, common mistakes, examples and practice questions, plus matching questions from your Question Bank.'),
        ('Save it', 'Tap <b>Save</b> to keep it under <b>Saved briefs</b>, with the student’s name. Filter saved briefs by student.'),
    ]) + note('Check before class', 'AI can get things wrong. Check the brief against the textbook before you use it.', 'warn')
        + note('Switched on by the admin', 'The Research tab appears only when the admin has turned it on for you and AI is on.', 'tip'))

    g.add('research2', 'Research', 'Research: insights, question research, resources', 'Know where students struggle and what the board asks.', g3(
        box('Student insights', ['Marks by chapter and question type, from practice papers you marked', 'Under 60% shows as weak',
                                 'Filter by subject, grade, period or student', '<b>Make a paper on weak chapters</b> starts a practice paper with those lessons ticked']),
        box('Question research', ['Per chapter: which past papers asked it', 'Average marks per paper and question types',
                                  'The past questions themselves']),
        box('Resource library', ['Keep notes, worksheets, pictures and links by subject and chapter',
                                 'Tick <b>Share with students</b> to show an item to your students and their parents under “From your teachers”']),
    ) + note('Good to know', 'Student insights and Question research use the Question Bank, so they need Question Bank access too.'))

    # ---------------- money and more ----------------
    g.add('earnings', 'Money', 'Earnings, salary slip and demos', 'See what you have earned, and when you were paid.', g2(
        box('My earnings', ['Hidden behind your password, and hidden again automatically',
                            'Base pay: classes taught × your rate', 'Plus demo bonus, plus or minus any adjustment with its note']),
        box('Payment status', ['Net payable for the month', 'Paid (with date and reference) or Pending', 'Printable salary slip']),
    ) + note('Your bank details', 'Enter your bank account, IFSC and UPI ID once in My Profile. After that only the admin can change them.')
        + h3('Demos and bonus: ₹100 for every demo student who joins') + chips([
        ('Pending', 'c-gold', 'Demo booked: press ✓ Mark done after you give it'),
        ('Done', 'c-char', 'Demo given; the office follows up with the family'),
        ('Converted', 'c-green', 'Student enrolled: ₹100 bonus earned'),
        ('Lost', 'c-grey', 'The student did not join: no bonus'),
    ]) + bullets([
        'Your own demos are on your Dashboard: date, time, subject, board, status and bonus. Demo students’ contact details are not shown.',
        'The bonus is added to your payroll for the month the student joins.',
    ]))

    g.add('students', 'Students', 'Your students and AI tools', 'Notes, milestones, gentle nudges and help from AI.', g3(
        box('Student notes', ['Write a short note for a student', 'They see it on their home screen', 'AI can draft a progress note']),
        box('Milestones', ['Celebrates 25, 50, 100 and 200 classes with a student', 'Dismiss each card once seen']),
        box('Alerts', ['Students needing renewal', 'Low balance', 'Not seen for 10 days or more']),
    ) + h3('AI tools (when the admin turns AI on for you)') + table(['Tool', 'What it does'], [
        ['Monthly summary', 'A summary of your classes for the month'],
        ['Progress note', 'A draft note about one student'],
        ['Messages to parents', 'Absent follow-up or a parent update, drafted for you'],
        ['Ask AI', 'Questions about your own classes only; it never sees other teachers’ data'],
    ]))

    g.add('profile', 'Profile', 'Profile, chat and ID card', 'Everything personal in one place.', g2(
        box('My Profile', ['Mobile number, bank and UPI details', 'Online class link shown to your students', 'Photo from gallery or camera (up to 5 MB)']),
        box('Chat and help', ['Chat with the admin and colleagues', 'Notifications and announcements', 'Help and Support buttons']),
    ) + h3('Your Teacher ID card') + steps([
        ('Upload your photo', 'In My Profile. The card can’t be made without it.'),
        ('Tap ID Card', 'It shows the LIB logo, your photo and name, your Teacher ID code and the current academic year.'),
        ('Print or Save as PDF', 'Keep a copy on your phone.'),
    ]))

    g.add('knowledgearena', 'Fun Zone', 'Knowledge Arena for teachers', 'Teachers can enter player mode to try grade-appropriate games.', g2(
        box('Enter player mode', 'Open Knowledge Arena from the available Fun Zone or Learning entry. Select a grade to play at that academic level.'),
        box('Temporary grade selection', 'The selected grade is used only for the current browser session and does not change your LIB profile or teacher record.'),
    ) + bullets([
        'The subject selector is hidden. Knowledge Arena chooses suitable questions from the subjects configured for each game and grade.',
        'Games appear only when enough approved questions are available for the selected grade.',
        'Teachers can play the same available games as students. Admin-only question generation, suitability and question-bank controls are not available to teachers.',
        'Game XP is separate from attendance XP and does not change attendance rewards.',
    ]) + note('Need help?', 'Use the in-game Help / instructions panel before starting a game.', 'tip'))

    g.add('analytics', 'Analytics', 'Your analytics pages', 'Read-only reports for your own assigned demos, class delivery and teaching activity.', g3(
        box('My Demo Analysis', ['Period: Last 30 days, Last 90 days or All records.', 'Assigned demos combines your linked Demo Bookings and teacher demo logs, counting a linked booking / log once.', 'Review assigned, completed, converted and conversion-rate cards; the conversion rate is converted demos divided by completed demos.', 'See pending / scheduled, completed, converted and lost / cancelled status, subject conversion, monthly conversions and your assigned-demo register.']),
        box('Class Delivery Intelligence', ['Filter by period (This month, Last 30 days, Last 90 days or All available records) and class type (Group, Individual or Special).', 'Review Scheduled, Conducted, Absent, Pending and Overdue counts, teacher delivery rate and student attendance rate.', 'See the last-14-days attendance trend, performance by teacher, student attendance and current overdue classes. The report is read-only.']),
        box('Teacher Performance Intelligence', ['Filter by period (Current month, Last 30 days, Last 90 days, Custom range or All available records), student, subject and class type; the report is scoped to your own teacher account.', 'Review your workload, students handled, group / individual classes, workload by subject and six-month delivery / attendance trends.', 'Inspect your student engagement and current overdue classes. Admin-only teacher comparisons and teacher selection are not available in the Teacher view.']),
    ) + note('Keep records accurate', 'These reports read the schedules, attendance, demo bookings and demo logs already recorded by My LIB. Correct source records through the normal app workflow; an empty report is not proof that no activity occurred.', 'tip'))

    g.add('quickref', 'Quick reference', 'Quick reference', 'I want to… where do I go?', table(['I want to…', 'Go to'], [
        ['See what needs my action', 'Pending Action Items'],
        ['Plan my classes, set leave', 'Class Schedule, Availability'],
        ['Set a student’s weekly classes', 'Class Frequency'],
        ['Mark a demo done', 'Dashboard › My Demo Classes › ✓ Mark done'],
        ['Record a class I held', 'Give Attendance'],
        ['Plan a student’s topics', 'Study Plans'],
        ['Set or review homework', 'Homework'],
        ['Check new questions', 'Question Bank › Review Queue'],
        ['Make a practice paper', 'Question Bank › Practice Papers › + New paper'],
        ['Mark submitted papers', 'Practice Papers › paper › Students › Review'],
        ['See a student’s contacts and balance', 'My Students'],
        ['Prepare a lesson', 'Research › Lesson prep'],
        ['See what I earned', 'Dashboard › My earnings'],
        ['Print my salary slip', 'My Attendance Report'],
        ['Report a problem', 'Support button'],
    ]))
    g.add('visualwalkthrough', 'Quick reference', 'Pending actions at a glance', 'Illustrative screen layout showing how a teacher can start from work waiting for attention.', screen(
        '<div class="m-h">Pending Action Items</div><div class="m-card l-gold"><b>Class timings to correct</b><div class="m-meta">PLACEHOLDER TIMES</div><span class="m-btn p">Open class</span></div><div class="m-card"><b>Homework and papers to review</b><div class="m-meta">STUDENT SUBMISSIONS</div><span class="m-btn">Review</span></div><div class="m-card"><b>Study plans to create</b><div class="m-meta">STUDENTS WITHOUT A PLAN</div><span class="m-btn">Open Study Plans</span></div>',
        'Illustrative workflow diagram, not a live screenshot. The actual list depends on your assignments and pending work.',
        'MY LIB · TEACHER'
    ))
    return g
