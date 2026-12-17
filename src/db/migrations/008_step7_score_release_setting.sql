ALTER TABLE exams
  ADD COLUMN score_release_mode TEXT NOT NULL DEFAULT 'manual'
  CHECK (score_release_mode IN ('manual','automatic_after_submission'));
