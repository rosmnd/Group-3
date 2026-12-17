ALTER TABLE exams ADD COLUMN score_release_status TEXT NOT NULL DEFAULT 'draft'
  CHECK (score_release_status IN ('draft','released'));
ALTER TABLE exams ADD COLUMN score_released_at TIMESTAMPTZ;
ALTER TABLE exams ADD COLUMN score_released_by INTEGER REFERENCES users(id) ON DELETE SET NULL;

ALTER TABLE attempts ADD COLUMN score_release_status TEXT NOT NULL DEFAULT 'draft'
  CHECK (score_release_status IN ('draft','released'));
ALTER TABLE attempts ADD COLUMN score_released_at TIMESTAMPTZ;
ALTER TABLE attempts ADD COLUMN score_released_by INTEGER REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE attempts ADD COLUMN score_release_count INTEGER NOT NULL DEFAULT 0;

UPDATE exams
SET score_release_status='released', score_released_at=COALESCE(published_at, now())
WHERE status='published';

UPDATE attempts
SET score_release_status='released', score_released_at=submitted_at
WHERE status='submitted';
