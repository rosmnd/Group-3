ALTER TABLE questions DROP CONSTRAINT IF EXISTS questions_type_check;
ALTER TABLE questions ADD CONSTRAINT questions_type_check CHECK (
  type IN (
    'multiple_choice','true_false','identification','short_answer',
    'grid','matching','paragraph','coding','flowchart','fill_blanks',
    'ordering','enumeration'
  )
);
