-- report_json is kept for older databases and is written empty: history shows URL, score, grade and date only.
-- Kit API D1 schema. The Worker also creates these tables on first use.
CREATE TABLE IF NOT EXISTS ai_audit_history (
  id TEXT PRIMARY KEY,
  url TEXT NOT NULL,
  score INTEGER NOT NULL,
  report_json TEXT NOT NULL,
  audited_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_ai_audit_history_url ON ai_audit_history (url, audited_at DESC);

CREATE TABLE IF NOT EXISTS ai_audit_rate_limits (
  ip_hash TEXT PRIMARY KEY,
  window_start INTEGER NOT NULL,
  request_count INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS agent_audit_history (
  id TEXT PRIMARY KEY,
  url TEXT NOT NULL,
  score INTEGER NOT NULL,
  grade TEXT NOT NULL,
  report_json TEXT NOT NULL,
  audited_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_agent_audit_history_url ON agent_audit_history (url, audited_at DESC);

-- Accounts, watched sites, daily checks and alerts (same statements as WORKSPACE_TABLES in workspace.js).
CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, email TEXT NOT NULL, created_at TEXT NOT NULL, plan TEXT NOT NULL DEFAULT 'free', plan_until TEXT);
CREATE TABLE IF NOT EXISTS sessions (token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL, expires_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS watched_sites (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, url TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'mine', created_at TEXT NOT NULL, last_checked_at TEXT, UNIQUE (user_id, url));
CREATE TABLE IF NOT EXISTS site_checks (id TEXT PRIMARY KEY, site_id TEXT NOT NULL, seo INTEGER, aeo INTEGER, checked_at TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS idx_site_checks_site ON site_checks (site_id, checked_at DESC);
CREATE TABLE IF NOT EXISTS site_alerts (id TEXT PRIMARY KEY, site_id TEXT NOT NULL, message TEXT NOT NULL, created_at TEXT NOT NULL, read_at TEXT);
