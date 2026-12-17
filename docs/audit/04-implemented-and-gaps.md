# Implemented vs. Pending / Gap Checklist

## Step 7 score-release setting update — December 17, 2026 (2026-12-17)

| Area | Status | Implementation |
|---|---|---|
| Professor release setting | **Implemented** | Migration `008_step7_score_release_setting.sql` adds `exams.score_release_mode`, defaulting to `manual`. The exam builder/results flow exposes `Manual release by professor` and `Automatic after submission`. |
| Strict unreleased attempt guard | **Implemented** | Submitted attempts remain withheld until `score_released_at` is set. Student state and portal payloads omit score, override, max-score, answers, explanations, and review data; `GET /api/student/review/:examId` returns `403` until release. |
| Released attempt unlock | **Implemented** | The professor Release/Resend workflow sets attempt and exam release timestamps. The account-authenticated released-review endpoint then exposes score, submitted answers, correct answers, and explanations. |

The automatic setting is an explicit professor policy for the exam. The manual setting is the safe default and still requires the Release / resend workflow.

## Step 8 section visuals and course assignment update — December 17, 2026 (2026-12-17)

| Area | Status | Implementation |
|---|---|---|
| Rich class card visuals | **Implemented** | Card headers retain colored bands and geometric accents, course monograms, structured metadata, upcoming-exam information, and action footers. |
| Editable section appearance | **Implemented** | Migration `009_step8_section_visuals_and_courses.sql` stores a constrained hex theme color and Grid/Mesh/Rings/Waves pattern. Card customization is available from the class card menu and the pattern/color are reflected in the class workspace header. |
| Per-section course assignment | **Implemented** | Add section can select an existing course or create a new course code/title, with section cards, headers, filters, navigation, and exam context reading that section's own course fields. |
| IT 108 demo label | **Implemented** | The Information Assurance demo course and exam labels use `IT 108`; the default seed join code is `IT108A`. |

Final PGlite validation for this UI step passed **23 tests, 0 failures** with migration `009_step8_section_visuals_and_courses.sql` applied.

## Step 6 implementation update — December 17, 2026 (2026-12-17)

The four targeted gaps from the December 17 inspection have been addressed:

| Area | Updated status | Implementation |
|---|---|---|
| Professor-scoped audit | **Implemented** | `/api/professor/audit` returns the professor's own actions or entries mapped to their assigned sections, their exams in those sections, related attempts, and enrolled students. Academic-year/section filters use that scoped mapping. Foreign-professor section/exam entries are excluded. The admin audit route and append-only chain remain unchanged. |
| Flagged analytics | **Implemented** | `/api/professor/analytics/flags` returns scope totals, an academic-year breakdown, and section rows with attempt/flag/lock/submission counts. Counts use the configured suspicion threshold plus recorded enforcement reasons; the teacher dashboard displays totals and both breakdowns. |
| Monitoring labels | **Implemented** | Live snapshots retain their state codes, provide explicit display labels, and include a separate flag indicator so submitted/locked attempts can also show a flag. The live UI labels completion and flagging distinctly and uses separate high-contrast color treatments. |
| Printable question layouts | **Implemented** | Student papers and answer keys now use dedicated layouts for all current canonical question types, including identification, grid, matching, coding, paragraph, flowchart, fill-blanks, ordering, enumeration, true/false, multiple choice, and short answer. Print styles are external; answers and explanations appear only in the key. |

## Pre-Step-6 inspection snapshot — December 17, 2026 (2026-12-17)

The table below preserves the findings recorded before the Step 6 implementation above. It is a historical baseline, not the current status of the four targeted gaps.

| Requirement | Status | Evidence and limits |
|---|---|---|
| Exam title, schedule, duration, and passing score | **Verified Present** | `exams.title`, `start_at`, `end_at`, `duration_min`, and `passing_score` are persisted and validated in `src/db/migrations/001_init.sql` and `src/routes/professor.js`. The UI collects hours/minutes and converts to minutes. The repository uses `start_at`, not `starts_at`. |
| Subject/course selection | **Partially Implemented / Needs Check** | Course is inherited from the selected section (`sections.course_id`); `exams.topic` is an optional topic/category, not the course field. |
| Classroom instructions and pre-exam privacy/monitoring notice | **Partially Implemented / Needs Check** | Exam instructions and the Data Privacy Act/behavioral monitoring notice are shown in `public/js/classroom.js` and `public/js/exam.js`, including focus/fullscreen, network, session timing, integrity events, and human-review caveats. There is no separate reusable class-level instructions field. |
| Section setup, academic year, and class code | **Verified Present** | Section creation is admin-only (`src/routes/admin.js`, `public/js/admin-views.js`). Sections carry course/name/term; `003_step1_ay_join_guard.sql` adds academic year and join-open state; `002_classroom.sql` creates unique automatic join codes. Professors can view assigned sections and toggle joins. |
| Closed joins and duplicate enrollment guard | **Verified Present** | `src/routes/portal.js` blocks new joins for closed classes and rejects a duplicate course + academic-year enrollment. The guard allows a different subject or academic year; `003_step1_ay_join_guard.sql` also enforces it in the database. |
| Saved exams and enrolled-student lists by class/year | **Verified Present** | Exams are filterable by academic year, section, subject/course, and search in `public/js/prof-views.js`; classwork and People list exams and students in `public/js/teach-views.js`. The summary API returns `savedExams` and `enrolledStudents`, though the dashboard renders counts rather than those arrays. |
| Score release/resend and student review | **Verified Present** | Professor release/resend routes and UI update exam/attempt release state; `src/services/attempts.js` withholds review until release, then returns answers and explanations. This is state/UI behavior, not an outbound notification. |
| Email/SMS notification provider or hook | **Missing** | No mail/SMS provider or sending hook was found in the inspected source or `package.json`; resend updates release state and counters. |
| Monitoring states, events, and colors | **Partially Implemented / Needs Check** | `src/services/monitor.js` computes online, idle, offline, flagged, locked, submitted, joined, and not-started states; `public/css/app.css` gives these and severity chips distinct colors. There is no distinct `caught` state; flagged/locked and event severity are used instead. |
| Professor-scoped audit and flagged analytics | **Partially Implemented / Needs Check** | Flag analytics supports AY/section parameters and groups counts by section (`src/routes/professor.js`); the dashboard displays by-section counts for its selected AY. Professor audit is filtered to the logged-in professor's own `actor_id`, with optional AY/section filters, so it does not expose all other actors' audit entries merely because they relate to that professor's classes. The append-only trigger and hash chain remain in `001_init.sql` and `src/services/audit.js`; admin chain verification remains available. |
| Template extraction/edit-before-save | **Partially Implemented / Needs Check** | `/templates/extract` handles JSON, CSV, plain text, and XSD-validated XML; `public/js/prof-views.js` provides an editable JSON preview before saving to the question bank or a draft exam. No PDF/DOCX extraction was found. |
| Printable exam and answer key across question types | **Partially Implemented / Needs Check** | `/exams/:id/print` and `?key=1` generate printable papers/keys. `src/routes/reports.js` has dedicated rendering for multiple choice and true/false; other question types use generic write-in lines and generic answer serialization rather than type-specific print layouts. |

At this inspection snapshot, `npm test` passed **20 tests with 0 failures** on embedded PGlite; port 3000 had no listener.

### Step 6 final validation — December 17, 2026 (2026-12-17)

After the Step 6 changes, `npm test` passed **22 tests with 0 failures** on embedded PGlite. Port 3000 was idle before the run; no hosted database was contacted.

**Audit Date: December 16, 2026 (2026-12-16)**
**Milestone 1 Update: December 16, 2026 (2026-12-16)**
**Step 2 Update: December 16, 2026 (2026-12-16)**
**Step 3 Update: December 16, 2026 (2026-12-16)**
**End-to-End Flow Polish: December 16, 2026 (2026-12-16)**
**Professor Navigation & Exam Builder Polish: December 16, 2026 (2026-12-16)**
**Exam Parts & Builder Flow Update: December 16, 2026 (2026-12-16)**

## Grounding and verification

The implementation was inspected across server routes/services, migrations, XML schemas/samples, frontend modules, and tests. The repository's API/security test suite was executed on this audit date:

- 20 tests passed.
- 0 tests failed.
- Tests ran against embedded PGlite.

The README reports that real PostgreSQL and browser UI smoke tests exist separately. It also states hosted-provider testing remains outstanding. The UI smoke script exists, but it was not executed in this pass.

## Already implemented

| Area | Current implementation |
|---|---|
| Authentication | Staff email/password login, bcrypt, optional TOTP, account lockout, JWT cookies, CSRF, logout-all, and password/deactivation revocation. |
| Student accounts | Student-number/scrypt login, 5-failure lockout, account password change, admin resets, active/deactivated state, and one-time generated passwords. |
| Roles | Admin and professor roles; students have a separate portal account session. |
| Access control | Professor route checks own exams/questions and assigned sections; admin reaches global administration. |
| Academic structure | Terms, courses, sections, assigned professors, class join codes, enrollment sources, and student/section filtering. |
| Milestone 1 academic year | `terms.academic_year`, term/professor academic-year filtering, section/exam filters, and AY-aware section/exam UI controls. |
| Milestone 1 join control | `sections.join_open` plus professor/admin open/close endpoints and join-code rejection when closed. |
| Milestone 1 duplicate enrollment | Application and database guard prevents duplicate enrollment for the same course/subject and academic year. |
| Milestone 1 exam notice | Classroom exam details and monitored-exam intro display exam instructions plus a Data Privacy Act/behavioral monitoring notice. |
| Step 2 question types | Identification matching, grid, paragraph, coding/console, and structured flowchart question models and UI are supported. |
| Step 2 explanations | Question explanations are stored and hidden from in-progress student payloads, then shown in submitted-attempt review and printable answer keys. |
| Step 3 analytics | Professor dashboard and flag analytics are scoped by owned/assigned sections and support academic-year/section filters. |
| Step 3 audit | Professor-only audit endpoint/UI exposes entries for the logged-in professor; admin audit remains separate. |
| Step 3 score release | Exams/attempts have explicit release status and resend counters; student review and scores appear only after release. |
| Step 3 templates | JSON/CSV/text/XML template extraction has editable preview and save-to-bank/draft-exam routes. |
| End-to-end flow polish | Professor exam setup, persisted AY/section filters, live/results/audit navigation, loading/empty states, and student join/pre-exam/review feedback are polished across the existing UI. |
| Professor exam navigation | Standalone professor Question bank navigation and top-header `+` button are removed; Create Exam is a navigation action that opens setup context first and then the embedded boxed builder. |
| Create exam setup | Midterms, Finals, and Quiz are direct setup cards with exam title and academic-year/section context; other professor create actions open the same setup modal. |
| Exams list controls | Academic-year, subject/course, and section filters combine with title/course/section search; the exam row clarifies year, course, and section. Template upload remains available beside exam actions with an editable extracted-question preview. |
| Exam parts and question flow | New exams start empty rather than listing unrelated bank questions. The embedded builder adds, edits, removes, and assigns questions to persisted Roman-numeral parts; each Add question action opens a visual type-card selector first. Draft saving and Save & publish are available from the builder. |
| Additional exam types | Matching, fill-in-the-blanks, ordering/sequencing, and enumeration are modeled in the question builder and server grading rules. |
| Classroom portal | Join class, assigned vs. joined unenrollment, home cards, sidebar, Stream, Classwork, People, calendar, and To-do views. |
| Exam publishing | Draft/published state, schedule, duration, passing score, topic, instructions, question selection, and publish/unpublish. |
| Question bank | CRUD, topic/difficulty/type filters, XML import/export, and multiple-choice/true-false/identification/short-answer types. |
| Exam XML | Exam XML import/export with XSD validation and embedded questions. |
| Randomization | HMAC-derived seed, frozen layout, seeded Fisher-Yates question and option shuffle. |
| Session binding | Random `jti`, browser fingerprint hash, IP check, proctor release, and single active session per student/exam. |
| Timer | Server deadline, 5-second sweeper, server-synchronized remaining time, and deadline finalization. |
| Autosave | Immediate choice saves, 600 ms text debounce, 5-second flush, `seq` stale-write protection, and `localStorage` fallback. |
| Monitoring | WebSocket plus REST fallback, tab/focus/fullscreen/clipboard/shortcut/context-menu event capture, scoring, lock/submit thresholds, and live snapshot. |
| Live dashboard | Student state tiles, counts, progress, elapsed/remaining time, suspicion/tab count, event ticker, and lock/unlock/release/submit actions. |
| Grading | Server-side MC/TF/text grading, normalized identification/short-answer matching, override, and item analytics. |
| Reports | CSV results, item analysis, incident JSON/CSV/XML/PDF, printable papers/answer keys, and XML audit export. |
| Audit | Append-only trigger, serialized hash chain, chain verification, audit listing/export. |
| XML safety | DOCTYPE/ENTITY rejection, 2 MB limit, XSD validation, and no network/file I/O. |
| Roster import | CSV/XML roster import, account creation, one-time passwords, and CSV password download. |
| Exam access codes | Optional generated/revoked/time-bounded code gate, capped at exam window end. |
| Security | CSP, HSTS production, secure-cookie options, parameterized SQL, formula-injection-neutralized CSV, origin and rate-limit controls. |

## Gaps / pending checklist

The following items are not evidenced as implemented or are only partially evidenced. “Gap” means no clear source/schema/UI implementation was found, not merely unverified at runtime.

### Academic structure and filters

- [x] **Academic year filter**: Milestone 1 adds `terms.academic_year`, professor section/exam filtering, and console selectors.
- [x] **Section join open/close**: Milestone 1 adds join-open metadata and authorized professor/admin controls.
- [x] **AY-aware duplicate enrollment guard**: Milestone 1 adds application checks and a database trigger for same subject + academic year.

### Question authoring and response modes

- [x] **Question explanations/rationales**: Step 2 adds `questions.explanation` and submitted-attempt review/display support.
- [x] **Identification casing/sentence mode**: Step 2 adds case-sensitive/case-insensitive matching and sentence mode metadata/grading.
- [x] **Grid question type**: Step 2 adds grid rows/columns, student selection, deterministic server-side grading, and UI authoring.
- [x] **Paragraph question type**: Step 2 adds paragraph/essay responses.
- [x] **Paragraph/essay sentence limit**: Step 2 stores and validates professor-configured sentence limits.
- [x] **Paragraph/essay word limit**: Step 2 stores and validates professor-configured word limits.
- [x] **Question type card selector**: The exam builder presents True/False, Multiple Choice, Identification, Grid, Matching, Coding, Paragraph, Flowchart, Fill-in-the-Blanks, Short Answer, Ordering, and Enumeration as visual selection cards before opening the editor.
- [x] **Per-exam Roman numeral parts**: Migration 007 persists exam parts and each question's part assignment. The editor supports adding/removing empty parts and moving questions between parts.
- [x] **Empty exam question list**: New exams contain no preselected questions; only questions explicitly created and added within the builder appear in the exam list.
- [x] **Identification expected answers**: The editor separates primary and optional alternate answers and offers case-insensitive, exact-case, uppercase, lowercase, and sentence-input modes.
- [ ] **Coding execution/grading**: Coding and flowchart structures are supported, but Step 2 does not execute code or provide sandboxed judge infrastructure.

### Classroom and notices

- [ ] **Professor classroom instructions field**: Exams have instructions, but the repository does not show a separate reusable/persistent classroom-level instructions field.
- [x] **Data Privacy Act notice**: Milestone 1 displays a behavioral-monitoring/privacy notice on the exam details and before-exam screens.

### Monitoring and proctor UX

- [x] **Monitoring color coding**: Step 3 adds consistent high-contrast online/idle/offline/flagged/locked/submitted tile and pill styles plus severity pills.
- [ ] **Offline/timestamp semantics**: Implemented server receipt timestamps and offline status; browser queued events carry delivery time rather than original receipt time. No per-event original timestamp field exists.
- [ ] **Outside-browser detection**: README explicitly states limitations for phones, second screens, and OS tools.

### Professor scoping and score release

- [x] **Dedicated score-release workflow**: Step 3 adds exam/attempt release state, release/resend endpoints, student visibility, and audit events.
- [x] **Prof-scoped audit view**: Step 3 adds `/api/professor/audit` and a professor console audit view scoped to the professor actor.
- [ ] **Audit log scope in reports**: Audit export is global/admin; no professor-only chain view is implemented.

### Upload/template requirements

- [x] **Templated exam upload**: Step 3 adds JSON/CSV/text/XML extraction preview, editable JSON review, and save into the question bank or as a draft exam.
- [ ] **Templated question upload**: Question XML import exists, but no CSV/XLSX question template workflow was found.
- [ ] **Roster template download**: Roster CSV/XML import is implemented, but no dedicated downloadable roster template was found.

### Additional explicit gaps

- [x] **Answer-key explanations**: Printable answer keys include question explanations when configured.
- [x] **Student-facing score release visibility**: Submitted student state exposes released scores and explanations only after the professor release action.
- [ ] **Full multi-instance WebSocket scaling**: Hub state is in-process and README notes Redis/Postgres pub-sub is still required.
- [ ] **Hosted PostgreSQL verification**: README and tests indicate Neon/hosted TLS behavior has not been run by the repository's test suite.
- [ ] **Browser visual smoke test**: The updated professor create/edit path has syntax and API coverage, but a manual/browser pass at `http://localhost:3000` remains useful to verify layout and interaction in the target browser.

## Recommended next steps

1. Add sandboxed, policy-controlled code evaluation only if automated coding-question grading is a requirement; current coding responses are stored/compared as text and are not executed.
2. Run a browser walkthrough for professor create/edit/publish and student exam/review flows on local PGlite.
3. Keep hosted PostgreSQL and multi-instance WebSocket validation separate from this local PGlite milestone.
