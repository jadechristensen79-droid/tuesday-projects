-- Track when a task entered a "done" status, for completed-per-week reporting.
ALTER TABLE tasks ADD COLUMN completed_at TEXT;
UPDATE tasks SET completed_at = updated_at WHERE status_id IN (SELECT id FROM statuses WHERE is_done = 1);
