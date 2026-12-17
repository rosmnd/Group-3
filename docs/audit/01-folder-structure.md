# Repository and Folder Structure

**Audit Date: December 16, 2026 (2026-12-16)**

This audit describes the repository as inspected on the audit date. Claims below are tied to files that exist in this checkout.

## Top-level layout

| Path | Purpose |
|---|---|
| `README.md` | Project overview, local quick start, implemented behaviors, deployment notes, and known limits. |
| `package.json` | Node.js package metadata and scripts: `start`, `migrate`, `seed`, `test`, `test:ui`, and `test:pg`. |
| `server.js` | Express application wiring, HTTPS/security middleware, API mounts, static hosting, startup migration, WebSocket attachment, and 5-second deadline sweeper. |
| `render.yaml` | Render deployment blueprint for one Node web service with external `DATABASE_URL` and generated secrets. |
| `config/` | Application policy/configuration input. It contains the default security-rules XML. |
| `data/pglite/` | Local embedded-PGlite database files used when `DATABASE_URL` is absent. |
| `docs/` | Existing ERD and this audit-documentation set. |
| `public/` | Browser UI: HTML pages, CSS, JavaScript modules, and static assets. |
| `samples/` | Example XML for exams, incidents, question banks, and rosters. |
| `schemas/` | XSD definitions for question banks, exam configurations, rosters, security rules, incident reports, and audit logs. |
| `src/` | Server-side application code, modularized by database, routes, middleware, services, libraries, and WebSockets. |
| `test/` | PGlite API/security tests, embedded-Postgres test runner, and Puppeteer UI smoke test. |

## Directory tree

```text
Group-3/
├── README.md
├── package.json
├── render.yaml
├── server.js
├── config/
│   └── security-rules.xml
├── data/pglite/
├── docs/
│   ├── ERD.md
│   └── audit/
├── public/
│   ├── *.html
│   ├── assets/
│   ├── css/
│   └── js/
├── samples/
├── schemas/
├── src/
│   ├── config.js
│   ├── db/
│   ├── lib/
│   ├── middleware/
│   ├── routes/
│   ├── services/
│   └── ws/
└── test/
```

## Key boundaries

### `server.js`

- Builds the Express app.
- Runs migrations before listening.
- Redirects to HTTPS in production and applies Helmet/CSP.
- Mounts authentication, admin, professor, reports, portal, and student APIs.
- Uses an in-process 5-second sweeper to finalize deadline-expired attempts.
- Hosts static files from `public/` and attaches WebSockets to the HTTP server.

### `src/db/`

- `index.js` chooses PostgreSQL through `pg` when `DATABASE_URL` is set, or PGlite otherwise.
- `migrate.js` applies sorted SQL migrations once using `schema_migrations`.
- `migrations/001_init.sql` creates the baseline entity model and append-only audit table.
- `migrations/002_classroom.sql` converts students to account/enrollment records, adds join codes, and adds exam classroom metadata.
- `seed.js` creates development/demo users, terms, courses, sections, students, questions, and exams.

### `src/routes/`

- `auth.js`: staff login, logout, password change, and TOTP setup/enable/disable.
- `portal.js`: student account login, account session, classes, joining/leaving, classwork, and exam entry.
- `student.js`: exam state, start, autosave, telemetry REST fallback, heartbeat, and submit.
- `admin.js`: terms/courses/sections CRUD, student and staff accounts, roster imports, security rules, audit, and stats.
- `professor.js`: professor-scoped sections/questions/exams, XML import/export, access codes, live actions, and monitoring.
- `reports.js`: papers, answer keys, results, overrides, item analytics, and incident exports.

### `src/services/`

- `attempts.js` owns attempt entry, layout, timing, answers, grading, locking, finalization, and expiration.
- `monitor.js` records and scores events and creates live-proctor snapshots.
- `rules.js` loads and validates security policy XML.
- `audit.js` writes hash-chained audit rows and verifies the chain.

### `src/middleware/`

- `auth.js` issues and validates staff, student-account, and exam-session JWT cookies.
- `access.js` performs object-level ownership and section-assignment checks.
- `security.js` sets Helmet/CSP/HSTS, HTTPS redirect, origin checking, and route-specific rate limits.

### `src/lib/`

- `crypto.js`: SHA-256/HMAC, random IDs/codes, AES-256-GCM TOTP storage, and UUIDs.
- `rng.js`: HMAC-seeded Mulberry32 PRNG and Fisher-Yates shuffle.
- `questionModel.js`: canonical question validation and server-side grading.
- `xml.js`: strict XSD validation, XML parsing, and XML serialization.
- `pdf.js`: streaming incident/integrity PDFs.
- `csv.js`, `password.js`, `totp.js`, `errors.js`: CSV, password, TOTP, and error helpers.

### `src/ws/`

- `hub.js` is the in-process publication/subscription map for professor rooms and student sockets.
- `server.js` authenticates upgrade connections, routes telemetry/heartbeat messages, and keeps WebSockets alive.

### `public/`

- `index.html`, `login.html`, `classroom.html`, `staff.html`, and `exam.html` are the main pages.
- `css/` contains app, classroom, marketing, and print styling.
- `js/login.js`, `classroom.js`, and `exam.js` implement account login, Classroom portal, and monitored exam behavior.
- `js/staff.js` routes staff/admin views; `admin-views.js`, `prof-views.js`, and `teach-views.js` implement consoles.
- `js/common.js` supplies DOM and API helpers; `theme.js`, `ui.js`, and `icons.js` supply shared UI behavior.

## Data and runtime boundaries

The browser UI does not directly access PostgreSQL. It calls HTTP APIs or WebSockets. The route/middleware layer validates and authorizes requests; services own lifecycle, grading, monitoring, and audit behavior; `src/db/index.js` exposes a shared SQL adapter; and XSD helpers keep XML imports/exports constrained.
