CREATE TABLE user_feedback (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT NOT NULL,
  name TEXT NOT NULL,
  role TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('bug','idea')),
  description TEXT NOT NULL CHECK (length(description) BETWEEN 1 AND 3000),
  submitted_at TEXT NOT NULL,
  reviewed_at TEXT
);
