-- Only sender-supplied briefs. The sequence breaks ties for reports stamped at the same instant.
CREATE TABLE session_briefs (
  seq INTEGER PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES sessions(session_id) ON DELETE CASCADE,
  brief_id TEXT NOT NULL,
  at TEXT NOT NULL,
  brief_json TEXT NOT NULL,
  UNIQUE(session_id, brief_id)
);
