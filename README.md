# ATLAS: Online Examination Security Framework

Class-code exam entry, randomized per-student papers, real-time behavioral monitoring, and auditable reporting. XML (with XSD validation) is used for question banks, exam configs, rosters, security rules, incident reports and audit exports.

**Stack:** Node.js 20+ / Express 5, PostgreSQL (embedded PGlite for zero-setup local dev), WebSockets (`ws`), vanilla ES-module frontend with hand-written CSS (no build step, strict CSP). XSD validation via `xmllint-wasm` (libxml2 compiled to WebAssembly, no network or file access).

## Quick start (local)

```bash
npm install
cp .env.example .env     # for local dev you can leave the secrets empty and DATABASE_URL empty
npm run seed             # creates schema + demo data, prints credentials
npm start                # http://localhost:3000
npm test                 # 14 API/security/WebSocket tests
npm run test:ui          # real-browser smoke test (needs Chrome or Edge)
npm run test:pg          # same API tests against a real local PostgreSQL server (pg driver)
```

Everyone signs in on the same screen at `/`. Students use their Student ID, staff use their email. Demo credentials (development seed only):

| Role | Sign in |
|---|---|
| Administrator | `admin@atlas.test` / `Admin#12345` |
| Professor | `prof@atlas.test` or `prof2@atlas.test` / `Prof#123456` |
| Student | Student ID `2024-0001` to `2024-0005` / `Student#123` (0001 = Juan Dela Cruz). Enrolled in IT 108; use **+** and class code `IT107B` to join a second class |

## What is where

```
server.js                    app wiring, security middleware, background deadline sweeper
src/config.js                env parsing (refuses to boot in production with weak/missing secrets)
src/db/                      adapter (pg or PGlite), migrations/001_init.sql, seed.js
src/routes/                  auth, admin, professor, reports, student   (controllers)
src/services/                attempts (entry, timing, autosave, grading), monitor (scoring), rules, audit
src/middleware/              security (helmet/CSP, rate limits, origin check), auth (JWT sessions), access (object-level RBAC)
src/lib/                     xml (XSD + parse/serialize), rng (seeded shuffle), crypto, totp, csv, pdf, questionModel
src/ws/                      WebSocket server + in-process hub
schemas/*.xsd                question-bank, exam-config, roster, security-rules, incident-report, audit-log
config/security-rules.xml    default event severities/weights/messages
samples/*.xml                valid sample documents for every format
public/                      student portal, exam client, staff console, print stylesheet
docs/ERD.md                  entity diagram and table notes
```

## How the main requirements are met

**Authentication.** One login screen for everyone. Staff: email and password (bcrypt), optional TOTP 2FA (seed encrypted at rest with AES-256-GCM), lockout after 5 failures, sessions in `HttpOnly; Secure; SameSite=Strict` JWT cookies with a per-user `token_version` so password changes, deactivation and "sign out everywhere" revoke sessions immediately. Students: Student ID and a password issued by an administrator (scrypt, 5-failure lockout, same cookie and revocation model). Administrators create accounts one by one or by roster import, which generates passwords and shows them once (with a CSV download). Students can change their own password.

**Single-use, bound student session.** On entry the server stores a random `jti` on the attempt and signs it into a cookie, together with the sha256 of the User-Agent and the IP. A second entry for the same student is refused until a proctor presses **Release session**. Requests from a different browser fingerprint are rejected; an IP change is rejected and logged as a high-severity event.

**Randomization.** `seed = HMAC(SEED_SECRET, attemptId)` drives a seeded Fisher-Yates shuffle of question and option order. The resulting layout is frozen into `attempts.layout` at start. Grading and printed papers use the same layout, and answers are stored by option id, so keys always map back correctly. Students never receive `answer` (checked by tests).

**Timer.** The deadline is stored server-side at start (`min(now + duration, window end)`). Every request, and a 5-second sweeper, finalizes expired attempts. The client clock is display-only and is re-synced from server `remainingMs` on every save, heartbeat and event.

**Autosave and resilience.** Each selection saves immediately, text answers after 600 ms, and a 5-second flush runs regardless. Each write carries a client sequence number, so stale or replayed writes are ignored. Unsent answers are mirrored in `localStorage` and retried after reconnect. The monitor WebSocket reconnects with backoff, and telemetry falls back to REST when it is down.

**Monitoring and scoring.** Events: tab switch (short/long by duration), focus loss, fullscreen exit, Ctrl+C/V/X, PrintScreen, F12 / Ctrl+Shift+I/J/C / Ctrl+U, Alt+Tab, right-click, mouse leave, IP change. Weights and messages live in `security-rules.xml` (editable by the admin, XSD-validated). Each event adds to the suspicion score and shows an on-screen warning. Per exam, professors set max tab switches, a score threshold, and the action when exceeded: warn only, lock, or auto-submit. The live dashboard shows Online / Idle / Offline / Flagged / Locked / Submitted, progress, elapsed and remaining time, and a live event ticker.

**Reports.** Results with CSV export and audited grade overrides, item analysis (accuracy, answer distribution, score histogram, mean/median/stdev, pass rate), incident reports as PDF, CSV and XML (the XML output is validated against its XSD before it is sent), and printable individual papers and answer keys with per-student header and diagonal watermark (use the browser's Save as PDF).

**Audit.** All admin/professor actions are written to `audit_logs`: append-only (database trigger) and hash-chained. `/api/admin/audit/verify` recomputes the chain.

## Security controls

| Area | Control |
|---|---|
| Transport | HTTPS redirect (308) + HSTS in production; secure cookies |
| Injection | Parameterized SQL only; table/column names in generic CRUD come from fixed server-side lists |
| XSS | Strict CSP (`script-src 'self'`, no inline script/style); frontend builds DOM via `textContent`; XML/CSV/HTML outputs escaped; CSV formula injection neutralized |
| CSRF | SameSite=Strict, per-session CSRF token header on every state-changing request, Origin check |
| XXE / XML bombs | DOCTYPE and ENTITY rejected before parsing; XSD validation in a WASM sandbox with no IO; 2 MB cap |
| Access control | Role middleware plus object-level checks (professors reach only their own exams, questions and sections) |
| Brute force | Per-account lockout, login rate limit, entry limiter keyed by IP + student ID (counts failures only, so a classroom behind one NAT is not locked out) |
| Answer secrecy | Keys stay server-side; grading happens only on the server |
| Data at rest | bcrypt password hashes; AES-256-GCM for TOTP seeds; database encryption at rest is provided by the managed Postgres host |

## Deployment (free tier: Render + Neon)

1. **Database.** Create a free project at [neon.tech](https://neon.tech) (or Supabase). Copy the connection string (`postgresql://...?sslmode=require`).
2. **Code.** Push this folder to a GitHub repository.
3. **Web service.** In [Render](https://render.com): *New > Blueprint* and pick the repo (uses `render.yaml`), or *New > Web Service* with build `npm ci --omit=dev`, start `npm start`, health check `/healthz`.
4. **Environment variables** (see `.env.example`): `NODE_ENV=production`, `TRUST_PROXY=1`, `DATABASE_URL`, `APP_URL` (your `https://...onrender.com` URL), and 32+ character random `JWT_SECRET`, `DATA_ENCRYPTION_KEY`, `SEED_SECRET` (the Blueprint generates them). Keep these values safe: changing `DATA_ENCRYPTION_KEY` makes stored 2FA seeds unreadable and changing `SEED_SECRET` changes how future paper layouts are derived.
5. **SSL.** Render issues a certificate for the `onrender.com` domain automatically; custom domains get one after you add the DNS record. The app redirects HTTP to HTTPS and sets HSTS.
6. **First deploy.** Tables are created automatically at startup. To load demo data once, set `ALLOW_SEED=true`, `SEED_ADMIN_PASSWORD` and `SEED_PROF_PASSWORD` temporarily, run `npm run seed` from the Render shell, then remove those variables. Without seed passwords in production, random ones are generated and printed once. Change them at first login. To create the first real admin without seed data, insert one user manually or run the seed once and then disable the demo accounts from the console.
7. **Verify.** Open `/healthz`, sign in as admin, then run the pilot checklist below.

### Hosting notes

- Render's free tier **sleeps after ~15 minutes without traffic** and takes about a minute to wake. Schedule an uptime monitor (e.g. UptimeRobot, 5-minute interval) against `/healthz`, or wake the app before an exam. Free Postgres tiers also have connection and storage limits: keep `PG_POOL_MAX` at 10 or less.
- WebSocket state is in-process, so run **one instance**. Scaling out needs a shared pub/sub (Redis or Postgres LISTEN/NOTIFY) behind `src/ws/hub.js`. Database state is shared, so REST and grading are already safe across instances.
- InfinityFree/000webhost (PHP/MySQL) cannot run this Node application.
- Question and exam XML are stored in the database and PDFs are generated on request, so no persistent disk is needed.

## Student experience (Classroom-style)

- **Home:** top bar with + (join class) and profile menu, left sidebar (Home, Calendar, collapsible Enrolled with To-do and each class), grid of class cards (course, section, professor, avatar, People / Classwork / more icons), and a Due soon panel.
- **Joining a class:** + or *Add class* asks for the class code (the section join code, 7 characters). A valid code enrolls the student and the card and sidebar entry appear immediately. Professors and admins can regenerate a code at any time. Classes assigned by an admin cannot be left; self-joined ones can be (until the student has attempts).
- **Class page:** Stream (banner, Upcoming card, chronological "Professor posted a new exam" feed), Classwork (exams grouped by the topic the professor sets), People (teacher and classmates by name).
- **Exam details:** deadline, time limit, instructions, status, and a Start / Resume button. The monitored exam engine (fullscreen, telemetry, autosave, timer) runs unchanged after that.
- **Exam access code (optional):** if a professor generates an exam code (Exams > Codes), students must enter it to start that exam. With no active code, enrolled students just click Start.
- **Calendar and To-do:** exams on their deadline date; Assigned / Missing / Done lists.

## Pilot checklist

1. Admin: create term, course, section, assign professor, import roster (`samples/roster.sample.xml`). Download the generated passwords.
2. Professor: import `samples/question-bank.sample.xml`, create an exam (set a Topic) with 3 tab switches and auto-submit, publish. Share the class code from **My classes**.
3. Two students in separate browsers: sign in, join with the class code, open the exam from Stream or Classwork, begin (fullscreen), answer, switch tabs, press Ctrl+C. Confirm warnings, live ticker entries, and auto-submit past the limit.
4. Reload a student tab mid-exam: answers and timer persist. Sign in as the same student on another browser and start the exam: refused until **Release session**.
5. Review results, analytics, incident exports, printed papers, and **Verify chain** on the audit page.

## Known limits

- A web page cannot see outside the browser. Phones, a second screen, or screenshots by OS tools are invisible to it, and PrintScreen can be detected but not prevented. Developer tools are detected through the F12 / Ctrl+Shift+I/J/C / Ctrl+U shortcuts, not through window-size heuristics (those produce false positives). Browsers do not deliver Alt+Tab to pages, so it is caught as focus loss or tab switch. Treat scores as evidence for human review, not proof. For high-stakes exams, pair with in-person or camera proctoring.
- Event timestamps are server receipt time. Events queued while a student is offline carry the time they are delivered.
- Fullscreen must start from a user click, so students press **Begin exam**. If a student refreshes mid-exam, a full-page prompt requires them to re-enter fullscreen.
- The API tests pass on both embedded PostgreSQL (PGlite) and a real local PostgreSQL server through the pg driver (
pm run test:pg). They have not been run against a hosted provider such as Neon, so TLS and connection limits are untested. Run the pilot checklist after deploying.
- Student accounts replace the earlier "no student login" design. Passwords are issued by an administrator and shown once; there is no email-based reset. Admins reset staff passwords in **Staff accounts** and student passwords in **Students**. A bulk import creates at most 1000 new accounts per file.
- Upgrading a database from the previous version: migration `002_classroom.sql` converts roster rows to enrollments and merges duplicate student numbers. Existing students have no password until an admin resets it.
