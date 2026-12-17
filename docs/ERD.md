# ATLAS database design

Authoritative DDL: `src/db/migrations/001_init.sql` (PostgreSQL). Applied automatically on start or with `npm run migrate`.

```mermaid
erDiagram
  users ||--o{ sections : "teaches (professor_id)"
  terms ||--o{ sections : has
  courses ||--o{ sections : has
  sections ||--o{ enrollments : has
  students ||--o{ enrollments : joins
  users ||--o{ questions : owns
  users ||--o{ exams : owns
  sections ||--o{ exams : "assessed in"
  exams ||--o{ exam_questions : contains
  questions ||--o{ exam_questions : "used in"
  exams ||--o{ exam_codes : "unlocked by"
  exams ||--o{ attempts : has
  students ||--o{ attempts : takes
  attempts ||--o{ answers : has
  questions ||--o{ answers : "answered as"
  attempts ||--o{ events : "telemetry"
  users ||--o{ audit_logs : "acts (actor_id)"
```

| Table | Purpose |
|---|---|
| `users` | Admins and professors only. bcrypt hash, AES-256-GCM encrypted TOTP seed, lockout counters, `token_version` for session revocation. |
| `terms`, `courses`, `sections` | Academic structure. A section has one assigned professor and its own course assignment, theme color, and background pattern. |
| `students` | Student accounts: unique student number, scrypt password hash, lockout counters, `token_version`. |
| `enrollments` | Which sections a student belongs to (`source` = admin or join). Sections carry a unique `join_code`. |
| `questions` | Question bank. `answer` is never sent to clients during an exam. |
| `exams`, `exam_questions` | Exam config (window, duration, thresholds) and its question set. |
| `exam_codes` | Time-bound codes like `IT108-8X92K`, revocable, capped at the exam end. |
| `attempts` | One per student per exam. Holds `seed`, frozen `layout` (question/option order), `token_jti` (single-use session binding), deadline, suspicion score, score. |
| `answers` | Autosaved responses. `seq` rejects stale or replayed writes. |
| `events` | Behavioral telemetry with severity and weight. |
| `audit_logs` | Append-only, hash-chained. A trigger rejects UPDATE and DELETE. |
| `settings` | Holds the active security-rules XML. |

Indexes target the hot paths: `attempts(exam_id, status)`, partial `attempts(deadline_at) WHERE status='in_progress'` (timer sweeper), `events(attempt_id, created_at)`, `answers` primary key `(attempt_id, question_id)` for upsert on every autosave.

Section appearance fields added by migration `009_step8_section_visuals_and_courses.sql` are `theme_color` and `background_pattern`. They persist UI customization without changing section/course/enrollment relationships.
