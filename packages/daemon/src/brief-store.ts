import type { DatabaseSync } from "node:sqlite";
import type { SessionBrief } from "@agent-office/core";

export type ExplicitReport = { session: string; brief: SessionBrief & { source: "explicit" } };

/** Inside the same transaction as the snapshot and dedupe key. A late spool must not
 * replace a newer edit, or displace one of the eight newest briefs. */
export function writeBriefs(db: DatabaseSync, reports: ExplicitReport[]): void {
  const insert = db.prepare(`
    INSERT OR REPLACE INTO session_briefs (session_id, brief_id, at, brief_json)
    SELECT ?, ?, ?, ? WHERE NOT EXISTS (
      SELECT 1 FROM session_briefs WHERE session_id = ? AND brief_id = ? AND at > ?
    )`);
  const trim = db.prepare(`
    DELETE FROM session_briefs WHERE seq IN (
      SELECT seq FROM session_briefs WHERE session_id = ? ORDER BY at DESC, seq DESC LIMIT -1 OFFSET 8
    )`);
  for (const { session, brief } of reports) {
    insert.run(session, brief.id, brief.at, JSON.stringify(brief), session, brief.id, brief.at);
  }
  for (const id of new Set(reports.map((r) => r.session))) trim.run(id);
}

export class ExplicitBriefs {
  private readonly db: DatabaseSync;
  private readonly cache = new Map<string, SessionBrief[]>();

  constructor(db: DatabaseSync) {
    this.db = db;
  }

  invalidate(session: string): void {
    this.cache.delete(session);
  }

  list(session: string): SessionBrief[] {
    const cached = this.cache.get(session);
    if (cached) return cached;
    const rows = this.db.prepare("SELECT brief_json FROM session_briefs WHERE session_id = ? ORDER BY at DESC, seq DESC LIMIT 8").all(session);
    const briefs = rows.map((row) => JSON.parse(row.brief_json as string) as SessionBrief);
    this.cache.set(session, briefs);
    return briefs;
  }

  dismiss(session: string, id?: string): void {
    if (id === undefined) this.db.prepare("DELETE FROM session_briefs WHERE session_id = ?").run(session);
    else this.db.prepare("DELETE FROM session_briefs WHERE session_id = ? AND brief_id = ?").run(session, id);
    this.invalidate(session);
  }
}
