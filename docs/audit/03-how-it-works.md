# How the System Works End-to-End

**Audit Date: December 16, 2026 (2026-12-16)**

## 1. Staff authentication and session binding

1. Staff sign in through `/api/auth/login` with email/password.
2. Passwords use bcrypt. The account is rejected when inactive or locked for 15 minutes after five failures.
3. Optional TOTP secrets are AES-256-GCM encrypted at rest; TOTP is checked before session issue.
4. A successful login issues an `HttpOnly`, `SameSite=Strict` JWT cookie and a CSRF token.
5. Staff state-changing requests require the CSRF header. The JWT contains `token_version`; password changes, deactivation, reset, logout-all, and 2FA reset can invalidate sessions.
6. Professor routes check role plus object ownership or assigned-section access.

## 2. Student account authentication

1. Students sign in with student number and scrypt password through `/api/portal/login`.
2. The same account lockout model applies: five failures trigger a 15-minute lock.
3. A separate `atlas_student` cookie/session holds portal access and CSRF state.
4. Student password changes bump `token_version`, clearing existing account/exam authorization as intended.
5. Administrators create/reset accounts and can display generated passwords once or download them as CSV.

## 3. Classroom enrollment and join codes

1. Administrators create terms, courses, sections, and professor assignments.
2. Students are merged or created centrally and linked to sections through `enrollments`.
3. Each section has a unique join code. Students enter it in the portal or join through a direct API call.
4. Rejoining an existing class is idempotent.
5. `source='join'` permits later unenrollment; `source='admin'` does not. A student also cannot leave a self-joined class after creating an attempt.
6. Professors and admins can regenerate a section join code. The old code stops authorizing new joins.

## 4. Exam discovery and access

1. Only published exams in sections where the student is enrolled are visible.
2. The portal derives statuses: upcoming, assigned, in-progress, submitted, or missed.
3. A professor may generate an optional time-bound exam code. When at least one active code exists, the student must send the matching code to start.
4. Exam codes expire at generation time plus the requested duration or the exam window end, whichever is earlier.

## 5. Single-use, browser-bound exam session

1. `/api/portal/exams/:id/start` checks enrollment, schedule, submission state, and optional access code.
2. It creates an attempt once per student/exam or resumes an existing browser's attempt if its cookie `jti` matches.
3. The attempt stores a random `token_jti`, a SHA-256 User-Agent fingerprint, and initial IP.
4. Another browser cannot claim or start while `token_jti` remains active.
5. A proctor can clear `token_jti` with **Release session**.
6. Subsequent REST/WebSocket operations verify cookie, `jti`, browser fingerprint, and IP according to active security rules.
7. An IP mismatch records a high-severity `ip_change` event and rejects the request.

## 6. Seeded randomization

1. Attempt creation computes `seed = HMAC(SEED_SECRET, attemptId)`.
2. At `/start`, the server freezes a layout containing shuffled question IDs and, for multiple-choice questions, shuffled option IDs.
3. Fisher-Yates uses a deterministic Mulberry32 PRNG derived from the attempt seed.
4. True/false options retain True/False order.
5. The layout is stored in `attempts.layout` and reused by student state, grading, and printable/answer-key output.
6. Student API state strips `answer` keys and only sends option IDs/text.

## 7. Server-authoritative timer

1. On first start, deadline is `min(start + duration_min, exam end_at)`.
2. The deadline is stored in `attempts.deadline_at`.
3. Every exam REST touch can enforce expiration.
4. The server starts a 5-second sweep that submits in-progress attempts past their deadlines with reason `time_expired`.
5. The browser timer is a display only and re-syncs against server `remainingMs` after saves, heartbeats, telemetry, and WebSocket updates.
6. Fullscreen entry starts from the Begin button; refreshes prompt the student to re-enter fullscreen.

## 8. Autosave and reconnect fallback

1. Choice answers flush immediately; text answers wait 600 ms.
2. A 5-second interval flushes pending answers regardless of interaction.
3. Each answer carries a monotonic client sequence (`seq`) based on `Date.now()`/local counter.
4. The database upserts only if `EXCLUDED.seq > answers.seq`, rejecting stale/replayed writes.
5. The browser mirrors dirty answers in `localStorage` under a student/title key.
6. Unsaved answers retry after network recovery or the next flush.
7. The WebSocket has reconnect backoff; telemetry falls back to `/api/student/events` and heartbeat falls back to REST.

## 9. Anti-cheat telemetry and scoring

The browser records visibility/tab switches, focus loss, fullscreen exit, copy/paste/cut, PrintScreen, developer-tool shortcuts, Alt+Tab, context menu, mouse leave, and IP mismatch.

Security rules define each event severity, weight, and message. The default XML includes tab-switch short/long classification, idle/offline thresholds, and flag threshold 40. Monitoring has a 120-events-per-minute flood bucket per attempt.

Each event:

- is inserted in `events` with server receipt time,
- increments attempt suspicion and tab count where applicable,
- may warn, lock, or submit based on exam tab/suspicion limits,
- is broadcast to the proctor room and optionally to the student socket.

The live snapshot also derives:

`not_started`, `joined`, `online`, `idle`, `offline`, `flagged`, `locked`, or `submitted`.

The UI and landing text explicitly describe these signals as evidence for human review rather than proof.

## 10. Grading and results

1. Submission transitions the attempt to `submitted`.
2. Server grading loads the canonical question bank and stored answers.
3. Multiple-choice and true/false answers compare against keys; identification/short-answer strings are normalized for case, punctuation, and diacritics.
4. Awarded points and correctness are written to answers; attempt score and maximum score are written to the attempt.
5. Professor results show raw/final score, percentage, pass state, and suspicion.
6. A professor or admin may override a submitted attempt score and must supply a reason.
7. Item analytics computes mean, median, standard deviation, pass rate, histogram buckets, answer distribution, and item accuracy.

## 11. Reports and exports

Implemented exports include:

- CSV results.
- CSV, XML, and PDF incident reports.
- Printable individualized papers and answer keys.
- Exam XML export/import.
- Question-bank XML export/import.
- Roster CSV/XML import.
- Audit XML/CSV export.

Incident XML and XML imports are XSD-validated. PDF incident output is streamed using PDFKit. Printed student papers reuse the stored layout when available and otherwise create a deterministic print-only layout.

## 12. Hash-chained audit logs

1. Admin/professor actions call `audit.log`.
2. The row hash covers genesis/previous hash and actor, action, entity, canonical detail, and creation time.
3. JSON details are canonicalized by sorting object keys before hashing.
4. Writes serialize through PostgreSQL advisory transaction lock `7771`.
5. `audit_logs` rejects updates/deletes through a database trigger.
6. `/api/admin/audit/verify` recomputes every previous/hash link and reports `brokenAt` if invalid.
7. Audit XML export includes the chain-valid status.

## 13. Score release and section visual customization — December 17, 2026

1. Each exam can use manual score release or automatic release after submission.
2. Manual release remains the safe default. The professor Release / resend scores action sets attempt and exam release timestamps.
3. Submitted unreleased student payloads omit numeric scores, review data, correct answers, and explanations.
4. Released student review is account-authenticated and requires the submitted attempt and matching exam; review access is rejected until release.
5. Each section stores an optional theme color and background pattern for its cards and class workspace header.
6. Add section can assign an existing course or create a new course code/title, while cards and class navigation reflect that section's own course fields.
