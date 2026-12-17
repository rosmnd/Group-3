ALTER TABLE terms ADD COLUMN academic_year TEXT;

UPDATE terms
SET academic_year = COALESCE(
  (regexp_match(name, '[0-9]{4}-[0-9]{4}'))[1],
  CASE
    WHEN end_date IS NOT NULL THEN to_char(start_date, 'YYYY') || '-' || to_char(end_date, 'YYYY')
    WHEN start_date IS NOT NULL THEN to_char(start_date, 'YYYY') || '-' || to_char(start_date + interval '1 year', 'YYYY')
    ELSE NULL
  END
);

ALTER TABLE sections ADD COLUMN join_open BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE sections ADD COLUMN join_closed_at TIMESTAMPTZ;
ALTER TABLE sections ADD COLUMN join_closed_by INTEGER REFERENCES users(id) ON DELETE SET NULL;

CREATE OR REPLACE FUNCTION enforce_enrollment_subject_academic_year()
RETURNS trigger AS $$
DECLARE
  target_course_id INTEGER;
  target_academic_year TEXT;
BEGIN
  SELECT s.course_id, COALESCE(t.academic_year, t.id::text)
  INTO target_course_id, target_academic_year
  FROM sections s
  JOIN terms t ON t.id = s.term_id
  WHERE s.id = NEW.section_id;

  IF NOT EXISTS (
    SELECT 1
    FROM enrollments e
    JOIN sections existing_s ON existing_s.id = e.section_id
    JOIN terms existing_t ON existing_t.id = existing_s.term_id
    WHERE e.student_id = NEW.student_id
      AND e.section_id = NEW.section_id
  ) THEN
    IF EXISTS (
      SELECT 1
      FROM enrollments e
      JOIN sections existing_s ON existing_s.id = e.section_id
      JOIN terms existing_t ON existing_t.id = existing_s.term_id
      WHERE e.student_id = NEW.student_id
        AND existing_s.course_id = target_course_id
        AND COALESCE(existing_t.academic_year, existing_t.id::text) = target_academic_year
        AND existing_s.id <> NEW.section_id
    ) THEN
      RAISE EXCEPTION 'Duplicate enrollment: the student is already enrolled in this subject for the same academic year';
    END IF;
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS enrollment_subject_academic_year_guard ON enrollments;
CREATE TRIGGER enrollment_subject_academic_year_guard
BEFORE INSERT OR UPDATE OF student_id, section_id ON enrollments
FOR EACH ROW EXECUTE FUNCTION enforce_enrollment_subject_academic_year();
