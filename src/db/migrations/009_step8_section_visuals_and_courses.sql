ALTER TABLE sections
  ADD COLUMN theme_color TEXT NOT NULL DEFAULT '#51aeb6'
  CHECK (theme_color ~ '^#[0-9A-Fa-f]{6}$');

ALTER TABLE sections
  ADD COLUMN background_pattern TEXT NOT NULL DEFAULT 'grid'
  CHECK (background_pattern IN ('grid','mesh','rings','waves'));
