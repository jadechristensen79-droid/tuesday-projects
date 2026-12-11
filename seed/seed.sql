-- Demo data only. Never put real QRA task data here.
INSERT INTO users (email, name, role) VALUES
  ('demo.admin@example.com', 'Demo Admin', 'admin'),
  ('alex.manager@example.com', 'Alex Manager', 'member'),
  ('sam.manager@example.com', 'Sam Manager', 'member'),
  ('kim.manager@example.com', 'Kim Manager', 'member'),
  ('lee.manager@example.com', 'Lee Manager', 'member');

INSERT INTO boards (id, name, description, owner_email) VALUES
  (1, 'Demo Program Board', 'Sample board for testing', 'demo.admin@example.com');

INSERT INTO statuses (board_id, label, colour, sort_order, is_done) VALUES
  (1, 'Not started', '#c4c4c4', 0, 0),
  (1, 'Working on it', '#fdab3d', 1, 0),
  (1, 'Stuck', '#e2445c', 2, 0),
  (1, 'Done', '#00c875', 3, 1);

INSERT INTO groups (id, board_id, name, colour, sort_order) VALUES
  (1, 1, 'This week', '#4f7cff', 0),
  (2, 1, 'Next week', '#a25ddc', 1),
  (3, 1, 'Backlog', '#7e8a97', 2);

INSERT INTO tasks (board_id, group_id, name, owner_email, status_id, priority, start_date, due_date, notes, sort_order, created_by, updated_by) VALUES
  (1, 1, 'Draft site inspection checklist', 'alex.manager@example.com', 2, 'High', '2026-12-07', '2026-12-10', '', 0, 'demo.admin@example.com', 'demo.admin@example.com'),
  (1, 1, 'Review sample claim pack', 'sam.manager@example.com', 1, 'Medium', '2026-12-08', '2026-12-11', '', 1, 'demo.admin@example.com', 'demo.admin@example.com'),
  (1, 1, 'Book stakeholder workshop', 'kim.manager@example.com', 3, 'High', '2026-12-01', '2026-12-05', 'Waiting on venue.', 2, 'demo.admin@example.com', 'demo.admin@example.com'),
  (1, 2, 'Update risk register', 'lee.manager@example.com', 1, 'Low', '2026-12-14', '2026-12-18', '', 0, 'demo.admin@example.com', 'demo.admin@example.com'),
  (1, 2, 'Prepare monthly report', 'demo.admin@example.com', 1, 'Medium', '2026-12-15', '2026-12-19', '', 1, 'demo.admin@example.com', 'demo.admin@example.com'),
  (1, 3, 'Template for weekly summary', NULL, 4, NULL, NULL, NULL, '', 0, 'demo.admin@example.com', 'demo.admin@example.com');

-- Demo completion history (completed_at is maintained by the app; seeded here for the dashboard).
UPDATE tasks SET completed_at = datetime('now', '-3 days') WHERE id = 6;
