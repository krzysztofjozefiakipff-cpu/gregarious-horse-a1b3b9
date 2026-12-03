CREATE TABLE social_lead_phrases (
  person INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  phrase TEXT NOT NULL COLLATE NOCASE,
  PRIMARY KEY(person, phrase)
);
