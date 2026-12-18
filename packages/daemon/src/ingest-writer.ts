// Durable effects of a timeline advance, including the retry queue. Only explicit
// reports join the state changes, session metadata and dedupe ids in this transaction.
import type { Advance, Snapshot, Transition } from "@agent-office/core";
import type { DaemonConfig } from "./config.ts";
import type { ExplicitReport } from "./brief-store.ts";
import { logFailure } from "./files.ts";
import { NO_INFO } from "./store.ts";
import type { SessionInfo, Store } from "./store.ts";

export type Committed = { sessions: string[]; replayed: boolean };

export function mergeSessionInfo(current: SessionInfo | undefined, facts: Partial<SessionInfo>, now: () => number): SessionInfo {
  const reportedPid = facts.reportedPid !== undefined ? facts.reportedPid : (current?.reportedPid ?? null);
  // A check stays valid while the hooks name the same parent process; a new one is checked again.
  const same = current !== undefined && reportedPid === current.reportedPid;
  return {
    ...(facts.project ?? current?.project ? { project: facts.project ?? current?.project ?? null } : {}),
    cwd: facts.cwd ?? current?.cwd ?? null,
    reportedPid,
    pid: facts.pid !== undefined ? facts.pid : same ? current.pid : reportedPid,
    pidConfidence: facts.pidConfidence !== undefined ? facts.pidConfidence : same ? current.pidConfidence : null,
    pidStartedAt: facts.pidStartedAt !== undefined ? facts.pidStartedAt : same ? current.pidStartedAt : null,
    terminal: facts.terminal ?? current?.terminal ?? null,
    launcher: facts.launcher !== undefined ? facts.launcher : (current?.launcher ?? null),
    firstSeenAt: current?.firstSeenAt ?? facts.firstSeenAt ?? new Date(now()).toISOString(),
  };
}

export class IngestWriter {
  readonly persisted = new Map<string, string>();
  private readonly store: Store;
  private readonly config: Pick<DaemonConfig, "states">;
  private readonly log: (line: string) => void;
  private readonly unwritten = {
    sessions: new Set<string>(), transitions: [] as Transition[], replayed: [] as number[],
    hookIds: new Map<string, string>(), briefs: [] as ExplicitReport[],
  };

  constructor(deps: { store: Store; config: Pick<DaemonConfig, "states">; log: (line: string) => void }) {
    ({ store: this.store, config: this.config, log: this.log } = deps);
  }

  waitingFor(id: string): boolean {
    return this.unwritten.hookIds.has(id);
  }

  pendingSession(session: string): boolean {
    return this.unwritten.sessions.has(session);
  }

  save(advance: Advance, info: Map<string, SessionInfo>, infoTouched: Set<string>, hookIds: Set<string>,
    reports: ExplicitReport[], receivedAt: string, clearBriefsFor?: string): false | { announced: string[]; commit: Committed | null } {
    const { timeline } = advance;
    const pending = this.unwritten;
    const briefs = [...pending.briefs, ...reports].filter(({ session }) => Object.hasOwn(timeline.current, session));
    for (const { session } of briefs) infoTouched.add(session);
    const upserts: { id: string; json: string }[] = [];
    const quiet = new Set<string>();
    for (const id of new Set([...advance.touched, ...infoTouched, ...pending.sessions])) {
      const snapshot = timeline.current[id];
      if (!snapshot) continue;
      const json = JSON.stringify(snapshot);
      if (infoTouched.has(id) || pending.sessions.has(id)) upserts.push({ id, json });
      else if (this.persisted.get(id) !== json) {
        const alive = this.aliveOnly(this.persisted.get(id), snapshot);
        if (alive === "recent") continue;
        if (alive === "stale") quiet.add(id);
        upserts.push({ id, json });
      }
    }
    // A row still waiting to be written whose input was reduced again is void, like a written row of a
    // replayed seq (which the commit deletes); the replay produced its replacement.
    const redone = new Set(advance.replayed);
    const transitions = [...pending.transitions.filter((t) => !redone.has(t.seq)), ...advance.transitions];
    const replayed = [...pending.replayed, ...advance.replayed];
    const hooks = new Map(pending.hookIds);
    for (const id of hookIds) hooks.set(id, receivedAt);
    // A tick that changed nothing writes nothing (head_at alone is refreshed with the next real change).
    if (upserts.length === 0 && transitions.length === 0 && replayed.length === 0 && hooks.size === 0) return { announced: [], commit: null };
    const last = timeline.entries.at(-1);
    try {
      this.store.commit({
        upserts: upserts.map(({ id }) => ({ snapshot: timeline.current[id]!, info: info.get(id) ?? NO_INFO(receivedAt) })),
        briefs,
        ...(clearBriefsFor !== undefined && { clearBriefsFor }),
        transitions,
        replayed,
        hookIds: [...hooks].map(([id, at]) => ({ id, at })),
        headAt: last ? last.input.at : timeline.checkpointAt,
      });
    } catch (error) {
      // An interactive dismissal is retried by its caller. Keep the previous timeline and
      // pending queue untouched so no later tick can apply half of a failed dismissal.
      if (clearBriefsFor !== undefined) {
        logFailure(this.log, "brief_dismiss", error);
        return false;
      }
      for (const { id } of upserts) pending.sessions.add(id);
      pending.briefs = briefs;
      pending.transitions = transitions;
      pending.replayed = replayed;
      pending.hookIds = hooks;
      logFailure(this.log, "store", error);
      return false;
    }
    pending.briefs = [];
    pending.sessions.clear();
    pending.transitions = [];
    pending.replayed = [];
    pending.hookIds = new Map();
    for (const { id, json } of upserts) this.persisted.set(id, json);
    const announced = upserts.filter(({ id }) => !quiet.has(id));
    return {
      announced: announced.map(({ id }) => id),
      commit: { sessions: [...new Set(transitions.map((t) => t.session))], replayed: replayed.length > 0 },
    };
  }

  /**
   * Whether a snapshot differs from its stored copy only by a newer alive report (B3, every 30 s for
   * a running agent). That change is not part of the session's event, so it is never announced, and
   * it is written only once the stored report no longer counts as recent (`liveness_fresh_s`), so the
   * copy a restart loads still serves H3: "recent" skips the write, "stale" writes quietly.
   */
  private aliveOnly(persisted: string | undefined, snapshot: Snapshot): "recent" | "stale" | null {
    if (persisted === undefined || snapshot.last_alive_at === null) return null;
    const stored = JSON.parse(persisted) as Snapshot;
    if (JSON.stringify({ ...stored, last_alive_at: snapshot.last_alive_at }) !== JSON.stringify(snapshot)) return null;
    const fresh = stored.last_alive_at !== null && Date.parse(snapshot.last_alive_at) - Date.parse(stored.last_alive_at) < this.config.states.liveness_fresh_s * 1000;
    return fresh ? "recent" : "stale";
  }
}
