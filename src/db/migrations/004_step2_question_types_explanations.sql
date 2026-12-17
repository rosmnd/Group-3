ALTER TABLE questions ADD COLUMN explanation TEXT NOT NULL DEFAULT '';
ALTER TABLE questions ADD COLUMN config JSONB NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE questions DROP CONSTRAINT IF EXISTS questions_type_check;
ALTER TABLE questions ADD CONSTRAINT questions_type_check CHECK (
  type IN (
    'multiple_choice','true_false','identification','short_answer',
    'grid','paragraph','coding','flowchart'
  )
);
