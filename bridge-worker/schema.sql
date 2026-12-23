-- Naha-browser control bridge: one row per job.
CREATE TABLE IF NOT EXISTS jobs (
  id TEXT PRIMARY KEY,
  instruction TEXT NOT NULL DEFAULT '',
  start_url TEXT,
  action TEXT,
  mode TEXT NOT NULL DEFAULT 'ask',
  label TEXT,
  status TEXT NOT NULL DEFAULT 'queued',
  device TEXT,
  answer TEXT,
  error TEXT,
  steps TEXT,
  approval TEXT,
  screenshot TEXT,
  screenshot_type TEXT,
  created_at INTEGER NOT NULL,
  claimed_at INTEGER,
  seen_at INTEGER,
  finished_at INTEGER
);
CREATE INDEX IF NOT EXISTS jobs_status_created ON jobs (status, created_at);
