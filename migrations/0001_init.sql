-- Tuesday Projects: Phase 1 schema. Tasking only: no file or blob columns anywhere.
CREATE TABLE users (
  email      TEXT PRIMARY KEY COLLATE NOCASE,
  name       TEXT NOT NULL,
  role       TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('admin','member')),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE boards (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  name        TEXT NOT NULL CHECK (length(name) <= 200),
  description TEXT NOT NULL DEFAULT '' CHECK (length(description) <= 1000),
  owner_email TEXT NOT NULL REFERENCES users(email),
  created_at  TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE groups (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  board_id   INTEGER NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
  name       TEXT NOT NULL CHECK (length(name) <= 200),
  colour     TEXT NOT NULL DEFAULT '#4f7cff',
  sort_order INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX idx_groups_board ON groups(board_id, sort_order);

CREATE TABLE statuses (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  board_id   INTEGER NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
  label      TEXT NOT NULL CHECK (length(label) <= 50),
  colour     TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  is_done    INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX idx_statuses_board ON statuses(board_id, sort_order);

CREATE TABLE tasks (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  board_id    INTEGER NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
  group_id    INTEGER NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  name        TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 200),
  owner_email TEXT REFERENCES users(email),
  status_id   INTEGER REFERENCES statuses(id) ON DELETE SET NULL,
  priority    TEXT CHECK (priority IN ('High','Medium','Low')),
  start_date  TEXT,
  due_date    TEXT,
  notes       TEXT NOT NULL DEFAULT '' CHECK (length(notes) <= 1000),
  sort_order  INTEGER NOT NULL DEFAULT 0,
  created_by  TEXT NOT NULL,
  created_at  TEXT NOT NULL DEFAULT (datetime('now')),
  updated_by  TEXT NOT NULL,
  updated_at  TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_tasks_group ON tasks(group_id, sort_order);
CREATE INDEX idx_tasks_owner ON tasks(owner_email);

CREATE TABLE updates (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  task_id      INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  author_email TEXT NOT NULL,
  text         TEXT NOT NULL CHECK (length(text) BETWEEN 1 AND 1000),
  created_at   TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_updates_task ON updates(task_id, created_at);

CREATE TABLE audit_log (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  actor_email TEXT NOT NULL,
  action      TEXT NOT NULL,
  entity      TEXT NOT NULL,
  entity_id   INTEGER,
  detail      TEXT,
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);
