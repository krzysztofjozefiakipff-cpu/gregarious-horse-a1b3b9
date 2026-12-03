CREATE TABLE social_lead_access (
  person INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  salon TEXT NOT NULL,
  PRIMARY KEY(person,salon)
);
CREATE TABLE social_leads (
  url TEXT PRIMARY KEY NOT NULL,
  published TEXT NOT NULL,
  summary TEXT NOT NULL
);
CREATE TABLE social_lead_scan (
  id INTEGER PRIMARY KEY CHECK(id=1),
  next_attempt TEXT NOT NULL,
  last_success TEXT
);
CREATE TRIGGER IF NOT EXISTS social_lead_access_after_transfer
AFTER UPDATE OF salon ON accounts WHEN OLD.salon<>NEW.salon
BEGIN
  DELETE FROM social_lead_access WHERE person=NEW.id;
END;
CREATE TRIGGER IF NOT EXISTS social_lead_access_after_archive
AFTER INSERT ON archived_users
BEGIN
  DELETE FROM social_lead_access WHERE person=(SELECT id FROM accounts WHERE email=NEW.email);
END;
