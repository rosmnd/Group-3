-- ATLAS schema (PostgreSQL). Run via `npm run migrate`.

CREATE TABLE users (
  id             SERIAL PRIMARY KEY,
  role           TEXT NOT NULL CHECK (role IN ('admin','professor')),
  email          TEXT NOT NULL UNIQUE,
  full_name      TEXT NOT NULL,
  password_hash  TEXT NOT NULL,
  totp_secret    TEXT,                       -- AES-256-GCM encrypted
  totp_enabled   BOOLEAN NOT NULL DEFAULT FALSE,
  active         BOOLEAN NOT NULL DEFAULT TRUE,
  token_version  INTEGER NOT NULL DEFAULT 0, -- bump to revoke all sessions
  failed_logins  INTEGER NOT NULL DEFAULT 0,
  locked_until   TIMESTAMPTZ,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE terms (
  id         SERIAL PRIMARY KEY,
  name       TEXT NOT NULL UNIQUE,
  start_date DATE,
  end_date   DATE
);

CREATE TABLE courses (
  id    SERIAL PRIMARY KEY,
  code  TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL
);

CREATE TABLE sections (
  id           SERIAL PRIMARY KEY,
  term_id      INTEGER NOT NULL REFERENCES terms(id) ON DELETE RESTRICT,
  course_id    INTEGER NOT NULL REFERENCES courses(id) ON DELETE RESTRICT,
  name         TEXT NOT NULL,
  professor_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  UNIQUE (term_id, course_id, name)
);
CREATE INDEX idx_sections_prof ON sections(professor_id);

-- Students have no credentials; they are roster records only.
CREATE TABLE students (
  id         SERIAL PRIMARY KEY,
  section_id INTEGER NOT NULL REFERENCES sections(id) ON DELETE CASCADE,
  student_no TEXT NOT NULL,
  full_name  TEXT NOT NULL,
  UNIQUE (section_id, student_no)
);
CREATE INDEX idx_students_no ON students(student_no);

CREATE TABLE questions (
  id         SERIAL PRIMARY KEY,
  owner_id   INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type       TEXT NOT NULL CHECK (type IN ('multiple_choice','true_false','identification','short_answer')),
  topic      TEXT NOT NULL DEFAULT 'general',
  difficulty TEXT NOT NULL DEFAULT 'medium' CHECK (difficulty IN ('easy','medium','hard')),
  prompt     TEXT NOT NULL,
  points     NUMERIC NOT NULL DEFAULT 1 CHECK (points >= 0),
  options    JSONB NOT NULL DEFAULT '[]',    -- [{id,text}]
  answer     JSONB NOT NULL,                 -- mc: "optionId" | tf: true/false | text types: ["accepted",...]
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_questions_owner ON questions(owner_id, topic, difficulty);

CREATE TABLE exams (
  id               SERIAL PRIMARY KEY,
  owner_id         INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  section_id       INTEGER NOT NULL REFERENCES sections(id) ON DELETE CASCADE,
  title            TEXT NOT NULL,
  instructions     TEXT NOT NULL DEFAULT '',
  start_at         TIMESTAMPTZ NOT NULL,
  end_at           TIMESTAMPTZ NOT NULL,
  duration_min     INTEGER NOT NULL CHECK (duration_min > 0),
  passing_score    NUMERIC NOT NULL DEFAULT 60 CHECK (passing_score BETWEEN 0 AND 100),
  max_tab_switches INTEGER NOT NULL DEFAULT 3 CHECK (max_tab_switches >= 0),
  max_suspicion    INTEGER NOT NULL DEFAULT 100 CHECK (max_suspicion > 0),
  auto_action      TEXT NOT NULL DEFAULT 'submit' CHECK (auto_action IN ('none','lock','submit')),
  shuffle_questions BOOLEAN NOT NULL DEFAULT TRUE,
  shuffle_options   BOOLEAN NOT NULL DEFAULT TRUE,
  status           TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','published')),
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (end_at > start_at)
);
CREATE INDEX idx_exams_section ON exams(section_id);
CREATE INDEX idx_exams_owner ON exams(owner_id);

CREATE TABLE exam_questions (
  exam_id     INTEGER NOT NULL REFERENCES exams(id) ON DELETE CASCADE,
  question_id INTEGER NOT NULL REFERENCES questions(id) ON DELETE RESTRICT,
  position    INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (exam_id, question_id)
);

CREATE TABLE exam_codes (
  id         SERIAL PRIMARY KEY,
  exam_id    INTEGER NOT NULL REFERENCES exams(id) ON DELETE CASCADE,
  code       TEXT NOT NULL UNIQUE,
  expires_at TIMESTAMPTZ NOT NULL,
  revoked    BOOLEAN NOT NULL DEFAULT FALSE,
  created_by INTEGER NOT NULL REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_codes_exam ON exam_codes(exam_id);

CREATE TABLE attempts (
  id            UUID PRIMARY KEY,
  exam_id       INTEGER NOT NULL REFERENCES exams(id) ON DELETE CASCADE,
  student_id    INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  code_id       INTEGER REFERENCES exam_codes(id) ON DELETE SET NULL,
  status        TEXT NOT NULL DEFAULT 'ready' CHECK (status IN ('ready','in_progress','locked','submitted')),
  seed          TEXT NOT NULL,
  layout        JSONB,                       -- [{q: id, o: [optionIds]}] frozen at start
  token_jti     TEXT,                        -- single-use session token id (NULL = released)
  fp_hash       TEXT,                        -- sha256(user-agent)
  ip            TEXT,
  user_agent    TEXT,
  started_at    TIMESTAMPTZ,
  deadline_at   TIMESTAMPTZ,
  submitted_at  TIMESTAMPTZ,
  submit_reason TEXT,
  last_seen     TIMESTAMPTZ,
  last_active   TIMESTAMPTZ,
  suspicion     INTEGER NOT NULL DEFAULT 0,
  tab_switches  INTEGER NOT NULL DEFAULT 0,
  score         NUMERIC,
  max_score     NUMERIC,
  score_override NUMERIC,
  override_reason TEXT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (exam_id, student_id)
);
CREATE INDEX idx_attempts_exam_status ON attempts(exam_id, status);
CREATE INDEX idx_attempts_deadline ON attempts(deadline_at) WHERE status = 'in_progress';

CREATE TABLE answers (
  attempt_id  UUID NOT NULL REFERENCES attempts(id) ON DELETE CASCADE,
  question_id INTEGER NOT NULL REFERENCES questions(id) ON DELETE CASCADE,
  response    JSONB,
  seq         BIGINT NOT NULL DEFAULT 0,     -- client sequence; stale/replayed writes are ignored
  saved_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  is_correct  BOOLEAN,
  awarded     NUMERIC,
  PRIMARY KEY (attempt_id, question_id)
);
CREATE INDEX idx_answers_question ON answers(question_id);

CREATE TABLE events (
  id         SERIAL PRIMARY KEY,
  attempt_id UUID NOT NULL REFERENCES attempts(id) ON DELETE CASCADE,
  type       TEXT NOT NULL,
  severity   TEXT NOT NULL,
  weight     INTEGER NOT NULL DEFAULT 0,
  detail     JSONB NOT NULL DEFAULT '{}',
  ip         TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_events_attempt ON events(attempt_id, created_at);

CREATE TABLE settings (
  key        TEXT PRIMARY KEY,
  value      TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Append-only, hash-chained audit log.
CREATE TABLE audit_logs (
  id         SERIAL PRIMARY KEY,
  actor_id   INTEGER,
  actor_role TEXT,
  action     TEXT NOT NULL,
  entity     TEXT,
  entity_id  TEXT,
  detail     JSONB NOT NULL DEFAULT '{}',
  ip         TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  prev_hash  TEXT NOT NULL,
  hash       TEXT NOT NULL
);
CREATE INDEX idx_audit_created ON audit_logs(created_at);

CREATE FUNCTION audit_immutable() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'audit_logs is append-only';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER audit_no_update BEFORE UPDATE OR DELETE ON audit_logs
  FOR EACH ROW EXECUTE FUNCTION audit_immutable();
