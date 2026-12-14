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
