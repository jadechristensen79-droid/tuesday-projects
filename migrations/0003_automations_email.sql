-- Phase 4: automations, email reminders and notification log.
ALTER TABLE users ADD COLUMN reminders_enabled INTEGER NOT NULL DEFAULT 1;

CREATE TABLE automations (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  board_id      INTEGER NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
  trigger_type  TEXT NOT NULL CHECK (trigger_type IN ('status_changed','task_assigned','due_approaching')),
  trigger_value INTEGER,            -- status id (status_changed) or days before due (due_approaching)
  action_type   TEXT NOT NULL CHECK (action_type IN ('email_owner','set_status','set_date')),
  action_field  TEXT CHECK (action_field IN ('start_date','due_date')),
  action_value  INTEGER,            -- status id (set_status) or days from today (set_date)
  enabled       INTEGER NOT NULL DEFAULT 1,
  created_by    TEXT NOT NULL,
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_automations_board ON automations(board_id);

-- Stops a due_approaching rule firing more than once for the same task and due date.
CREATE TABLE automation_runs (
  automation_id INTEGER NOT NULL REFERENCES automations(id) ON DELETE CASCADE,
  task_id       INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  due_date      TEXT NOT NULL,
  created_at    TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (automation_id, task_id, due_date)
);

CREATE TABLE notification_log (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  kind       TEXT NOT NULL,          -- daily, weekly, automation, test
  to_email   TEXT NOT NULL,
  subject    TEXT NOT NULL,
  body_html  TEXT NOT NULL,
  status     TEXT NOT NULL CHECK (status IN ('stubbed','sent','failed')),
  error      TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_notification_log_created ON notification_log(created_at);
