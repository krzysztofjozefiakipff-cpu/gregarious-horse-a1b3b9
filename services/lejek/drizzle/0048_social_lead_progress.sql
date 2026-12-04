CREATE TABLE social_lead_scan_progress (
  brand TEXT PRIMARY KEY COLLATE NOCASE,
  state TEXT NOT NULL CHECK(state IN ('running','done','failed')),
  changed_at TEXT NOT NULL,
  result_count INTEGER,
  new_count INTEGER
);
