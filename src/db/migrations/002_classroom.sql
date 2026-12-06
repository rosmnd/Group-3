-- Classroom model: students become people with accounts and join sections via enrollments.

CREATE TABLE enrollments (
  student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  section_id INTEGER NOT NULL REFERENCES sections(id) ON DELETE CASCADE,
  source     TEXT NOT NULL DEFAULT 'admin' CHECK (source IN ('admin','join')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (student_id, section_id)
);
CREATE INDEX idx_enroll_section ON enrollments(section_id);

INSERT INTO enrollments(student_id, section_id) SELECT id, section_id FROM students;

-- Merge duplicate people (same student number in several sections) into one record.
CREATE TEMP TABLE student_merge AS
  SELECT id, min(id) OVER (PARTITION BY lower(student_no)) AS keep FROM students;
UPDATE enrollments e SET student_id = m.keep FROM student_merge m WHERE e.student_id = m.id AND m.id <> m.keep;
UPDATE attempts a SET student_id = m.keep FROM student_merge m WHERE a.student_id = m.id AND m.id <> m.keep;
DELETE FROM students WHERE id IN (SELECT id FROM student_merge WHERE id <> keep);
DROP TABLE student_merge;

ALTER TABLE students DROP COLUMN section_id;
DROP INDEX IF EXISTS idx_students_no;
CREATE UNIQUE INDEX uq_students_no ON students (lower(student_no));

ALTER TABLE students
  ADD COLUMN password_hash  TEXT,                 -- scrypt; NULL = cannot sign in until an admin sets one
  ADD COLUMN active         BOOLEAN NOT NULL DEFAULT TRUE,
  ADD COLUMN token_version  INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN failed_logins  INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN locked_until   TIMESTAMPTZ,
  ADD COLUMN last_login     TIMESTAMPTZ;

-- Class (section) join codes
ALTER TABLE sections ADD COLUMN join_code TEXT;
UPDATE sections SET join_code = upper(substr(md5(random()::text || id::text), 1, 7));
ALTER TABLE sections
  ALTER COLUMN join_code SET DEFAULT upper(substr(md5(random()::text || clock_timestamp()::text), 1, 7)),
  ALTER COLUMN join_code SET NOT NULL;
CREATE UNIQUE INDEX uq_sections_join ON sections(join_code);

-- Stream / classwork metadata
ALTER TABLE exams ADD COLUMN topic TEXT, ADD COLUMN published_at TIMESTAMPTZ;
UPDATE exams SET published_at = created_at WHERE status = 'published';
CREATE INDEX idx_exams_section_pub ON exams(section_id, published_at DESC) WHERE status = 'published';
