CREATE TABLE social_lead_brands (
  person INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  brand TEXT NOT NULL COLLATE NOCASE,
  PRIMARY KEY(person, brand)
);
CREATE TABLE social_leads (
  brand TEXT NOT NULL COLLATE NOCASE,
  url TEXT NOT NULL,
  published_at TEXT NOT NULL,
  details TEXT NOT NULL,
  PRIMARY KEY(brand, url)
);
CREATE TABLE social_lead_scans (
  brand TEXT PRIMARY KEY COLLATE NOCASE,
  next_at INTEGER NOT NULL,
  checked_at TEXT
);
