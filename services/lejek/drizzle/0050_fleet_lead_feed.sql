CREATE TABLE fleet_leads (
  notice_number TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  buyer TEXT NOT NULL,
  city TEXT NOT NULL,
  published_at TEXT NOT NULL,
  deadline TEXT NOT NULL
);
CREATE TABLE fleet_lead_scan (
  id INTEGER PRIMARY KEY CHECK(id=1),
  checked_at TEXT,
  failed INTEGER NOT NULL DEFAULT 0
);
