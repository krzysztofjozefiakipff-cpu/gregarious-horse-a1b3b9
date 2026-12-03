CREATE TABLE communication_mail_outbox (
  message INTEGER NOT NULL REFERENCES communication_messages(id) ON DELETE CASCADE,
  recipient TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  next_attempt INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY(message,recipient)
);

CREATE INDEX IF NOT EXISTS communication_mail_due ON communication_mail_outbox(next_attempt,message) WHERE attempts<5;

CREATE TRIGGER IF NOT EXISTS communication_queue_mail
AFTER INSERT ON communication_messages
BEGIN
  INSERT INTO communication_mail_outbox(message,recipient)
  SELECT NEW.id,recipient FROM (
    SELECT email AS recipient FROM communication_participants WHERE thread=NEW.thread
    UNION
    SELECT a.email FROM communication_threads t
      JOIN communication_departments d ON d.group_name=t.group_name AND d.department=t.department
      JOIN accounts a ON a.id=d.manager OR EXISTS (
        SELECT 1 FROM communication_department_members m
        WHERE m.group_name=d.group_name AND m.department=d.department AND m.person=a.id
      )
      WHERE t.id=NEW.thread AND t.kind='department'
  )
  WHERE recipient<>NEW.author AND NOT EXISTS (SELECT 1 FROM archived_users WHERE email=recipient);
END;
