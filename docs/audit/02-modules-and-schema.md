# Modules and Database Schema

**Audit Date: December 16, 2026 (2026-12-16)**
**Milestone 1 Update: December 16, 2026 (2026-12-16)**
**Step 2 Update: December 16, 2026 (2026-12-16)**
**Step 3 Update: December 16, 2026 (2026-12-16)**
**End-to-End Flow Polish: December 16, 2026 (2026-12-16)**
**Professor Navigation & Exam Builder Polish: December 16, 2026 (2026-12-16)**
**Exam Parts & Builder Flow Update: December 16, 2026 (2026-12-16)**
**Step 6 Implementation Update: December 17, 2026 (2026-12-17)**
**Step 7 Score-Release Setting Update: December 17, 2026 (2026-12-17)**
**Step 8 Section Visuals and Per-Section Courses Update: December 17, 2026 (2026-12-17)**

## Database migrations

### `001_init.sql`

The baseline schema establishes staff and student records, academic structure, question/exam records, attempts, answers, telemetry, settings, and auditing.

| Table | Responsibilities |
|---|---|
| `users` | Admin/professor accounts, bcrypt hash, encrypted optional TOTP, active state, token version, and lockout fields. |
| `terms` | Academic terms with optional dates. |
| `courses` | Unique course code and title. |
| `sections` | Term/course pair, section name, and optional assigned professor. |
| `students` | Baseline roster student number and name; transformed by the classroom migration. |
| `questions` | Owned question bank: type, topic, difficulty, prompt, points, options, and server answer key. |
| `exams` | Owner/section, schedule, duration, passing score, monitoring limits, shuffle settings, instructions, and draft/published state. |
| `exam_questions` | Ordered exam-to-question relationship. |
| `exam_codes` | Optional time-bound exam access codes, revocation state, and creator. |
| `attempts` | One attempt per student/exam; layout, seed, fingerprint/IP binding, timing, status, suspicion, score, and overrides. |
| `answers` | One answer per attempt/question with response, sequence number, saved time, correctness, and awarded points. |
| `events` | Per-attempt anti-cheat event, severity, weight, detail, IP, and server receipt time. |
| `settings` | Key/value settings, including the live security-rules XML. |
| `audit_logs` | Append-only actor/action/entity trail with previous/current hashes. |

The baseline SQL also creates an audit trigger that rejects `UPDATE` and `DELETE`, plus indexes for exam status, deadlines, events, and answer upserts.

### `002_classroom.sql`

This migration adds the Classroom model:

- `enrollments` links students to sections, with `source` of `admin` or `join`.
- Existing roster rows are copied into enrollments.
- Duplicate lower-cased student numbers are merged into one student record.
- `students.section_id` is removed; account fields for password hash, active state, token version, lockout, and last login are added.
- Sections receive a unique 7-character-style `join_code`.
- Exams receive `topic` and `published_at`.

### `003_step1_ay_join_guard.sql`

Milestone 1 adds:

- `terms.academic_year` as a filterable text academic-year key, backfilled from a `YYYY-YYYY` pattern in term names or from term start/end dates.
- `sections.join_open`, `join_closed_at`, and `join_closed_by` to control whether a class accepts new join-code enrollments.
- An enrollment guard trigger that compares `course_id` and academic year (falling back to `term_id`) before insert/update. Re-enrollment of the exact section is allowed; a second section for the same subject in the same academic year is rejected.

### `004_step2_question_types_explanations.sql`

Step 2 adds:

- `questions.explanation`, a post-submission explanation hidden from in-progress student payloads.
- `questions.config` JSONB for structured type metadata such as identification matching mode, grid rows/columns, paragraph limits, coding language/starter code, and flowchart nodes/edges.

### `005_step3_score_release_and_templates.sql`

Step 3 adds explicit score-release state to exams and attempts:

- Exam and attempt `score_release_status`, `score_released_at`, `score_released_by`, and attempt resend count.
- Existing submitted attempts are marked released during migration for compatibility; newly submitted attempts remain draft until an owner/proctor releases them.

### `006_step4_exam_ui_exam_types.sql`

The visual navigation and exam-type pass extends the database question type constraint to include matching, fill-in-the-blanks, ordering/sequencing, and enumeration while preserving all earlier types.

### `007_step5_exam_parts.sql`

Adds a JSONB `exams.parts` list (defaulting to `["I."]`) and a `part` label on each `exam_questions` relationship. Professor exam reads and writes preserve question-to-part assignments; existing exams and imported questions default to Part I.

### `008_step7_score_release_setting.sql`

Adds `exams.score_release_mode` with a safe default of `manual`. Supported values are `manual` and `automatic_after_submission`. Manual mode keeps scores and review unavailable until the professor explicitly releases or resends them; automatic mode releases an attempt after submission according to the professor's selected exam setting.

### `009_step8_section_visuals_and_courses.sql`

Adds `sections.theme_color` and `sections.background_pattern` to persist per-section card/workspace appearance. Theme colors are constrained to six-digit hex values; background patterns are limited to `grid`, `mesh`, `rings`, and `waves`. The professor Add section flow can assign an existing course or create a per-section course code and title.

### `src/db/seed.js`

`seed.js` is re-runnable demo setup. It creates a demo admin, professors, an AY 2025-2026 term, courses/sections, student accounts, four multiple-choice/true-false/identification/short-answer content, and published/draft exams. It refuses to seed production unless `ALLOW_SEED=true`.

### `docs/ERD.md`

The ERD is a Mermaid view of the core relationships and a table-purpose summary. The authoritative DDL remains under `src/db/migrations/`.

## XML/XSD contracts

| File | Implemented responsibility |
|---|---|
| `schemas/question-bank.xsd` | 1–2000 questions, including MC, true/false, identification, short answer, grid, paragraph, coding, and flowchart types; explanation/config metadata. |
| `schemas/exam-config.xsd` | Exam title/instructions/schedule/duration/passing score/anti-cheat/randomization plus embedded Step 2 question types. |
| `schemas/roster.xsd` | Up to 5000 students with `studentNo` and `fullName`. |
| `schemas/security-rules.xsd` | Session binding, idle/offline thresholds, scoring threshold, and event weight/severity/message rules. |
| `schemas/incident-report.xsd` | Exam metadata, attempts, and behavioral events for incident XML export. |
| `schemas/audit-log.xsd` | Generated audit XML entries and chain-valid status. |
| `src/lib/xml.js` | Loads schemas, rejects DTD/ENTITY declarations and bodies over 2 MB, validates through `xmllint-wasm`, parses, normalizes, and serializes each format. |

The sample XML files in `samples/` correspond to these contracts: exam configuration, incident report, question bank, and roster.

## Server modules

### Routes

- `auth.js`: staff login and account security.
- `portal.js`: student account sessions and Classroom workflows.
- `student.js`: exam REST operations.
- `professor.js`: professor/admin exam and question operations.
- `reports.js`: reporting and exports.
- `admin.js`: administrative CRUD and global settings.

### Services

- `attempts.js`: one cohesive attempt lifecycle.
- `monitor.js`: event scoring and live status.
- `rules.js`: cached validated policy state.
- `audit.js`: chained audit writes and verification.

### Middleware

- `auth.js`: cookies, JWT verification, CSRF checks, role checks, and session binding.
- `access.js`: exam/attempt ownership and professor section assignment.
- `security.js`: CSP, HSTS, HTTPS redirect, origin check, and limits.

### Libraries

- `crypto.js`, `rng.js`, `questionModel.js`, `xml.js`, `pdf.js`, `csv.js`, `password.js`, `totp.js`, and `errors.js` are shared server utilities.

### WebSockets

- `ws/server.js` handles `/ws` upgrades and authenticates staff vs. student connections.
- `ws/hub.js` maintains in-process professor exam rooms and one socket per active attempt.
- Multi-instance deployment requires a shared pub/sub implementation, because the README and hub mark this state as single-process only.

## Frontend modules

| Area | Files |
|---|---|
| Public landing/login | `public/index.html`, `public/login.html`, `public/js/landing.js`, `public/js/login.js` |
| Student Classroom | `public/classroom.html`, `public/js/classroom.js` |
| Monitored exam | `public/exam.html`, `public/js/exam.js` |
| Staff console | `public/staff.html`, `public/js/staff.js` |
| Role/admin views | `public/js/admin-views.js`, `prof-views.js`, `teach-views.js` |
| Shared UI/API | `public/js/common.js`, `ui.js`, `icons.js`, `theme.js` |
| Styling | `public/css/app.css`, `classroom.css`, `marketing.css`, `print.css` |

The professor exam list includes academic-year, subject/course, and section filters with search. Create exam opens direct Midterms/Finals/Quiz choices, then an embedded builder that starts with empty parts and only shows questions added to that exam. Questions are created through a visual type-card selector; parts use Roman numerals and persist with each `exam_questions` assignment. Template uploads remain available from the Exams view for editable preview before saving.

The frontend is a no-build vanilla ES-module UI. API writes include a CSRF token from the staff, portal, or exam session; question keys are never included in student exam state.

## Step 6: professor audit, analytics, monitoring, and print layouts

- `GET /api/professor/audit` includes the professor's own audit actions and entries that resolve to their assigned sections, their owned exams in those sections, attempts on those exams, and students enrolled in those sections. Optional academic-year and section filters apply to the resolved scope. `/api/admin/audit` is unchanged.
- Audit reads do not modify history. `src/services/audit.js` remains the only hash-chain writer/verifier, and `001_init.sql` still rejects audit row updates/deletes.
- `GET /api/professor/analytics/flags` returns totals for the selected scope, grouped academic-year and section rows, incident severity counts, and the configured flag threshold. Counts include threshold-reaching suspicion or recorded max-tab/suspicion enforcement reasons and are scoped to assigned sections and exams owned in those sections.
- `src/services/monitor.js` preserves machine status values and adds display labels plus a separate flag indicator. Submitted/locked states therefore remain visible while high-suspicion or enforcement flags can also be shown.
- `/api/professor/exams/:id/print` renders question-specific student and answer-key layouts for true/false, multiple choice, identification, grid, matching, coding, paragraph, flowchart, fill-blanks, ordering, enumeration, and short answer. `public/css/print.css` supplies print-only structure; question content is HTML-escaped and no inline scripts/styles are added.
- `test/e2e.test.js` covers professor audit scope boundaries, grouped analytics, monitoring labels, and printable type layouts in addition to the prior PGlite API/security coverage.
- Final validation on December 17, 2026: `npm test` passed **22 tests, 0 failures** using embedded PGlite; port 3000 was idle before the run.
