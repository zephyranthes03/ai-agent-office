// Validate envelopes and events before reducing, persisting and broadcasting them.
// Only the daemon supplies envelope meta (envelope-meta.ts). Log rule paths, never input.
import { createHash } from "node:crypto";
import { mapperFor } from "@agent-office/adapters";
import { addInputs, createTimeline, DISMISSIBLE, forbiddenReplyFields, forgetSessions, projectOf, reduce, sanitizeBrief, signalFromEvent, toMs } from "@agent-office/core";
import type { HookEnvelope, Input, Snapshot, Snapshots, StandardEvent, State, StateReportEvent, Timeline, TimelineEntry } from "@agent-office/core";
import type { MetaReaders } from "./envelope-meta.ts";
import { logFailure } from "./files.ts";
import { SessionScreen } from "./session-screen.ts";
import { DecisionQueue } from "./decisions.ts";
import type { DaemonConfig } from "./config.ts";
import { EnvelopeMeta } from "./envelope-meta.ts";
import { IngestWriter, mergeSessionInfo } from "./ingest-writer.ts";
import { McpActivityTracker } from "./mcp-activity.ts";
import type { Committed } from "./ingest-writer.ts";
import type { ExplicitReport } from "./brief-store.ts";
import { eligible, SessionBriefs } from "./briefs.ts";
import type { BriefReader } from "./briefs.ts";
import type { PidConfidence, SessionInfo, Store } from "./store.ts";
import type { Validators } from "./validate.ts";

export type Prepared = { report?: ExplicitReport; entries: TimelineEntry[]; hookId: string | null; info: Map<string, Partial<SessionInfo>> };
export type Rejection = { code: string };
/** What a commit wrote to the history: the sessions with new rows, and whether earlier rows were replaced. */
export type { Committed };

const FUTURE_SLACK_MS = 5000;
const connectorId = (session: string) => /^mcp:([a-f0-9]{24}):/.exec(session)?.[1];
const approval = (snapshot: Snapshot) => snapshot.pending_approval !== null || snapshot.waiting_on?.reason === "approval";
const hasChoices = (item: Prepared | Rejection) => !("code" in item) && item.report?.brief.choices !== undefined;
const entryOrder = (a: TimelineEntry, b: TimelineEntry) => toMs(a.input.at) - toMs(b.input.at) || a.seq - b.seq;
type BatchStep = { entry: TimelineEntry; item: Prepared | null; reduceIt: boolean };
const stepOrder = (a: BatchStep, b: BatchStep) => entryOrder(a.entry, b.entry);

/** Match the timeline's supersession check, including a routed child's fallback to its parent. */
function supersededSignal(current: Snapshots, input: Input, ms: number): boolean {
  if (input.kind !== "signal") return false;
  const last = current[input.session]?.last_signal_at ?? (input.child_of ? current[input.child_of]?.last_signal_at : undefined);
  return last !== undefined && toMs(last) > ms;
}

function firstInBatch(ids: Set<string>, id: string | null): boolean {
  if (id === null) return true;
  if (ids.has(id)) return false;
  ids.add(id);
  return true;
}

/**
 * The id of a standard event: its content (`event:<sha256>`), recorded in `ingest_log` like a hook id,
 * so the copy `agent-office emit` spooled after a timed-out POST is recognised when it is drained.
 */
export const eventId = (event: unknown): string => `event:${createHash("sha256").update(JSON.stringify(event)).digest("hex")}`;
const RELOAD_ENDED_MS = 86_400_000;
/** The states of a turn that Esc can end without a hook. */
const INTERRUPTIBLE: readonly State[] = ["working", "waiting_dependency", "waiting_user"];

type IngestConfig = Pick<DaemonConfig, "states" | "notify" | "reorderWindowS"> & Partial<DaemonConfig>;
export class Ingestor {
  readonly decisions: DecisionQueue;
  private timeline: Timeline;
  private readonly mcpActivity: McpActivityTracker;
  private connectorAliases = new Map<string, string>();
  private readonly info = new Map<string, SessionInfo>();
  private readonly writer: IngestWriter;
  private readonly briefs: SessionBriefs;
  private readonly screen = new SessionScreen();
  private seq: number;
  private readonly store: Store;
  private readonly config: IngestConfig;
  private readonly validators: Validators;
  private readonly now: () => number;
  private readonly log: (line: string) => void;
  private readonly onChange: (events: StandardEvent[]) => void;
  private readonly onCommit: (commit: Committed) => void;
  /** What the daemon reads itself for an envelope: a session's origin, a Codex turn's settings. */
  private readonly meta: EnvelopeMeta;

  constructor(deps: MetaReaders & {
    store: Store;
    config: IngestConfig;
    validators: Validators;
    now: () => number;
    log: (line: string) => void;
    onChange: (events: StandardEvent[]) => void;
    /** Called after each successful commit (the attention list reads the history rows it wrote). */
    onCommit?: (commit: Committed) => void;
  }) {
    ({ store: this.store, config: this.config, validators: this.validators, now: this.now, log: this.log, onChange: this.onChange } = deps);
    this.onCommit = deps.onCommit ?? (() => undefined);
    this.writer = new IngestWriter(deps);
    this.briefs = new SessionBriefs(deps.store);
    this.decisions = new DecisionQueue(this.now, ids => {
      const events = [...ids].flatMap(id => {
        const snapshot = this.timeline.current[id];
        return snapshot ? [this.eventOf(snapshot)] : [];
      });
      if (events.length) this.onChange(events);
    });
    this.meta = new EnvelopeMeta(deps, this.log);
    const snapshots: Snapshots = Object.create(null) as Snapshots;
    for (const { snapshot, info } of this.store.loadSessions(new Date(this.now() - RELOAD_ENDED_MS).toISOString())) {
      snapshots[snapshot.session] = snapshot;
      this.info.set(snapshot.session, info);
      this.writer.persisted.set(snapshot.session, JSON.stringify(snapshot));
    }
    this.timeline = createTimeline(snapshots, this.store.getMeta("head_at"));
    this.mcpActivity = new McpActivityTracker(snapshots);
    const row = this.store.db.prepare("SELECT MAX(seq) AS seq FROM state_changes").get() as { seq: number | null };
    this.seq = row.seq ?? 0;
  }

  /** Every known session as a standard event. */
  sessions(): StandardEvent[] {
    return Object.values(this.timeline.current).map((snapshot) => this.eventOf(snapshot));
  }

  private eventOf(snapshot: Snapshot): StandardEvent {
    const canReply = !this.replyBlock(snapshot);
    const event = this.screen.eventOf(snapshot, this.info.get(snapshot.session), this.briefs, this.config, this.decisions, canReply);
    return this.config.notify.screenShare ? this.maskConnector(event) : event;
  }

  /** Keep a masked session and its channel under the same agent, even after
   * revocation leaves a session behind without a connector listing. */
  setConnectorAliases(aliases: { id: string; agent: string }[]): void {
    const previous = this.connectorAliases;
    this.connectorAliases = new Map(aliases.map(({ id, agent }) => [id, agent]));
    // Revocation renumbers later aliases. Replace affected sessions on already open streams too.
    if (previous.size <= aliases.length) return;
    const changed = Object.values(this.timeline.current).filter(({ session }) => {
      const id = connectorId(session);
      return id && previous.get(id) !== this.connectorAliases.get(id) &&
        (!this.connectorAliases.has(id) || this.config.notify.screenShare || this.config.viewerDetail === "status");
    });
    if (changed.length) this.onChange(changed.map(s => this.eventOf(s)));
  }

  maskConnector<T extends { session: string; agent: string }>(event: T): T {
    const id = connectorId(event.session);
    return id ? { ...event, agent: this.connectorAliases.get(id) ?? "connector" } : event;
  }

  private get localBriefsEnabled(): boolean {
    return this.config.showBriefs === true && !this.config.notify.screenShare;
  }

  briefCount(session: string): number {
    const snapshot = this.timeline.current[session];
    return snapshot ? this.briefs.list(snapshot, this.localBriefsEnabled).length : 0;
  }

  briefLink(session: string, id?: string): string | null {
    const stack = this.briefs.explicit.list(session);
    return (id === undefined ? stack[0] : stack.find((brief) => brief.id === id))?.open_url ?? null;
  }

  private replyBlock(snapshot: Snapshot) {
    if (snapshot.lifecycle !== "active") return "session_inactive";
    if (approval(snapshot)) return "approval_forbidden";
    const id = connectorId(snapshot.session);
    if (id && !this.connectorAliases.has(id)) return "connector_revoked";
    return null;
  }

  /** One synchronous check and enqueue, after the complete body has arrived. */
  decide(session: string, briefId: string, choiceId: string) {
    if (this.config.notify.screenShare) return { status: 409, error: "screen_share_active" };
    const snapshot = this.timeline.current[session];
    if (!snapshot) return { status: 404, error: "not_found" };
    const error = this.replyBlock(snapshot);
    if (error) return { status: 409, error };
    const brief = this.briefs.explicit.list(session).find(item => item.source === "explicit" && item.id === briefId);
    if (!brief) return { status: 404, error: "brief_not_found" };
    const choice = brief.choices?.find(item => item.id === choiceId);
    if (!choice) return { status: 400, error: "invalid_choice" };
    const decision = this.decisions.record(session, briefId, choice, connectorId(session) ?? null);
    if (!decision) return { status: 409, error: "already_decided" };
    this.onChange([this.eventOf(snapshot)]);
    return { status: 200, decision: { brief_id: briefId, ...decision } };
  }

  private clearDecisions(session: string, id?: string): void {
    if (id === undefined) this.decisions.clearSession(session);
    else this.decisions.clearBrief(session, id);
  }

  /** A failed DELETE leaves the stack intact and sends no change to the screens. */
  dismissBriefs(session: string, id?: string): number | "store_unavailable" {
    // A previous failed post may still have a brief queued for the next commit.
    if (this.writer.pendingSession(session) && !this.applyBatch([])) return "store_unavailable";
    const snapshot = this.timeline.current[session];
    try {
      if (snapshot?.lifecycle === "active" && snapshot.state === "waiting_user" && snapshot.origin === "external" &&
          this.info.get(session)?.reportedPid === null) {
        const list = id === undefined ? [] : this.briefs.explicit.list(session);
        if (id === undefined || (list.length > 0 && list.every((b) => b.id === id))) {
          const at = new Date(Math.max(this.now(), Date.parse(snapshot.last_signal_at))).toISOString();
          const signal = signalFromEvent({ agent: snapshot.agent, session, state: "idle", origin: "external" }, at);
          return this.applyBatch([{ entries: this.entries([signal]), hookId: null, info: new Map() }], session, id) ? 0 : "store_unavailable";
        }
      }
      this.briefs.dismiss(session, id);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ERR_SQLITE_ERROR") throw error;
      logFailure(this.log, "brief_dismiss", error);
      return "store_unavailable";
    }
    this.clearDecisions(session, id);
    if (snapshot) this.onChange([this.eventOf(snapshot)]);
    return this.briefCount(session);
  }

  refreshBriefs(read: BriefReader, announce = true): void {
    const ids = (agent: string) => this.reportedSessions(agent).filter((id) => eligible(this.timeline.current[id]!));
    const found = this.localBriefsEnabled ? read(ids("claude-code"), ids("codex")) : new Map();
    const changed = this.briefs.replace(found, this.now());
    if (announce && changed.size) this.onChange([...changed].map((id) => this.eventOf(this.timeline.current[id]!)));
  }

  /** The ids of every session of `agent` the daemon knows, active or recently ended. */
  sessionIds(agent: string): Set<string> {
    return new Set(Object.values(this.timeline.current).filter((s) => s.agent === agent).map((s) => s.session));
  }

  /** Announce changes to the scheduler's exact session ID → task name mapping. */
  setScheduled(links: ReadonlyMap<string, string | null>): void {
    const changed = this.screen.setScheduled(links);
    const events = [...changed].flatMap((id) => {
      const snapshot = this.timeline.current[id];
      return snapshot === undefined ? [] : [this.eventOf(snapshot)];
    });
    if (events.length > 0) this.onChange(events);
  }

  /** Active top-level sessions of `agent` that a hook reported: only their ids may select an agent's files. */
  reportedSessions(agent: string): string[] {
    return Object.values(this.timeline.current)
      .filter((s) => s.agent === agent && s.lifecycle === "active" && s.parent === null && (this.info.get(s.session)?.reportedPid ?? null) !== null)
      .map((s) => s.session);
  }

  /**
   * Active child sessions of `agent` under a reported top-level session, by the child's own id (the
   * part after the parent's): for Codex that is the subagent thread's id, which names its row in the
   * agent's files.
   */
  reportedChildren(agent: string): Map<string, string> {
    const parents = new Set(this.reportedSessions(agent));
    const children = new Map<string, string>();
    for (const s of Object.values(this.timeline.current)) {
      if (s.agent !== agent || s.lifecycle !== "active" || s.parent === null || !parents.has(s.parent)) continue;
      const own = s.session.slice(s.parent.length + 1);
      if (own !== "") children.set(own, s.session);
    }
    return children;
  }

  /** Titles read from the agents' files; the sessions whose title changed are announced. */
  setTitles(titles: ReadonlyMap<string, string>): void {
    const changed: StandardEvent[] = [];
    for (const [id, title] of titles) {
      const snapshot = this.timeline.current[id];
      if (snapshot === undefined || !this.screen.setTitle(id, title)) continue;
      changed.push(this.eventOf(snapshot));
    }
    if (changed.length > 0 && !this.config.notify.screenShare) this.onChange(changed);
  }

  /** What the hooks and the liveness check reported about a session, if it is known. */
  infoOf(id: string): SessionInfo | undefined {
    return this.info.get(id);
  }

  /** Every known session's snapshot (read-only). */
  snapshots(): Snapshots {
    return this.timeline.current;
  }

  mcpServers() {
    return this.mcpActivity.current(this.timeline.current);
  }

  /** ISO time of `value`, clamped to a few seconds into the future; null when it does not parse. */
  private normalizeTime(value: string): string | null {
    const ms = Date.parse(value);
    if (Number.isNaN(ms)) return null;
    return new Date(Math.min(ms, this.now() + FUTURE_SLACK_MS)).toISOString();
  }

  private entries(inputs: Input[]): TimelineEntry[] {
    return inputs.map((input) => ({ input, seq: ++this.seq }));
  }

  /** Checks and maps one envelope posted for `agent` (the URL segment or the spool file name). */
  prepareEnvelope(agent: string, body: unknown): Prepared | Rejection {
    const errors = this.validators.envelope(body);
    if (errors.length > 0) {
      this.log(`invalid_envelope ${errors.slice(0, 3).join("; ")}`);
      return { code: "invalid_envelope" };
    }
    const envelope = body as HookEnvelope & { event: { meta?: unknown } };
    if (envelope.agent !== agent) return { code: "agent_mismatch" };
    const map = mapperFor(agent);
    if (!map) return { code: "unknown_agent" };
    const at = this.normalizeTime(envelope.observed_at);
    if (at === null) return { code: "invalid_time" };
    if (this.writer.waitingFor(envelope.hook_id) || this.store.hookSeen(envelope.hook_id)) return { entries: [], hookId: null, info: new Map() };
    // `meta` exists for replay fixtures only; what an envelope carries there is never trusted.
    const event = { ...envelope.event, meta: this.meta.read(agent, envelope.event, this.timeline.current[envelope.event.session_id]) };
    const signals = map(event, at);
    const info = new Map<string, Partial<SessionInfo>>();
    const facts: Partial<SessionInfo> = { reportedPid: envelope.process.ppid, terminal: envelope.terminal ?? null };
    if (event.cwd) facts.cwd = event.cwd;
    for (const id of new Set([event.session_id, ...signals.map((signal) => signal.session)])) info.set(id, { ...facts, firstSeenAt: at });
    return { entries: this.entries(signals), hookId: envelope.hook_id, info };
  }

  /** Whether an input with this id was applied in memory but its commit has not succeeded yet. */
  waitingFor(id: string): boolean {
    return this.writer.waitingFor(id);
  }

  /** Checks one standard event (a direct state report); one already applied adds nothing. */
  prepareEvent(body: unknown, remoteId?: string): Prepared | Rejection {
    const input = body as StateReportEvent | null;
    if (input?.brief?.choices !== undefined && input.waiting_on?.reason === "approval") return { code: "approval_choices_forbidden" };
    const errors = this.validators.event(body);
    if (errors.length > 0) {
      this.log(`invalid_event ${errors.slice(0, 3).join("; ")}`);
      return { code: "invalid_event" };
    }
    const event = body as StateReportEvent & { ts: string; cwd?: string | null; project?: string | null };
    if (event.brief?.choices !== undefined) {
      // A local report must not create a pollable reply in a connector's namespace.
      if (connectorId(event.session) !== remoteId || forbiddenReplyFields(event)) return { code: "invalid_brief" };
      const existing = this.timeline.current[event.session];
      if (existing && approval(existing)) return { code: "approval_choices_forbidden" };
    }
    const at = this.normalizeTime(event.ts);
    if (at === null) return { code: "invalid_time" };
    const id = eventId(body);
    if (this.writer.waitingFor(id) || this.store.hookSeen(id)) return { entries: [], hookId: null, info: new Map() };
    const info = new Map<string, Partial<SessionInfo>>([[event.session, {
      ...(event.cwd ? { cwd: event.cwd } : {}), ...(event.project ? { project: projectOf(event.project) } : {}), firstSeenAt: at,
    }]]);
    const brief = event.brief && sanitizeBrief(event.brief, this.config.allowedUrlSchemes);
    if (brief === null) return { code: "invalid_brief" };
    const prepared: Prepared = { entries: this.entries([signalFromEvent(event, at)]), hookId: id, info };
    if (brief) prepared.report = { session: event.session, brief: { ...brief, id: brief.id ?? id.slice(6), at, source: "explicit" } };
    return prepared;
  }

  /** Validate in reducer order, keeping the original positions for the HTTP response. */
  validateBatch(items: readonly (Prepared | Rejection)[]): (Prepared | Rejection)[] {
    if (!items.some(hasChoices)) return [...items];
    const rejected = new Set<string | Prepared>();
    for (;;) {
      // As in addInputs, assign late times in arrival order against the pre-batch snapshots.
      const hookIds = new Set<string>();
      let head = this.timeline.entries.at(-1)?.input.at ?? this.timeline.checkpointAt;
      const checkpointMs = this.timeline.checkpointAt === null ? null : toMs(this.timeline.checkpointAt);
      const batchSteps: BatchStep[] = [];
      for (const item of items) {
        if ("code" in item || rejected.has(item.hookId ?? item) || !firstInBatch(hookIds, item.hookId)) continue;
        for (const entry of item.entries) {
          const ms = toMs(entry.input.at);
          if (checkpointMs !== null && ms < checkpointMs) {
            const superseded = supersededSignal(this.timeline.current, entry.input, ms);
            // A superseded signal cannot change state, but its brief could still be stored.
            if (superseded && item.report?.brief.choices === undefined) continue;
            const moved = { input: { ...entry.input, at: head ?? entry.input.at }, seq: entry.seq };
            batchSteps.push({ entry: moved, item, reduceIt: !superseded });
          } else {
            batchSteps.push({ entry, item, reduceIt: true });
            if (head === null || ms > toMs(head)) head = entry.input.at;
          }
        }
      }

      batchSteps.sort(stepOrder);
      const newestBefore = this.timeline.entries.at(-1) ?? null;
      const inOrder = newestBefore === null || batchSteps.length === 0 || entryOrder(batchSteps[0]!.entry, newestBefore) > 0;
      let state = inOrder ? this.timeline.current : this.timeline.checkpoint;
      const steps = inOrder ? batchSteps : [
        ...this.timeline.entries.map(entry => ({ entry, item: null, reduceIt: true })),
        ...batchSteps,
      ].sort(stepOrder);

      let rejectedAny = false;
      for (const step of steps) {
        const { item } = step;
        if (item?.report?.brief.choices !== undefined) {
          const prior = state[item.report.session];
          if (prior && approval(prior)) {
            rejected.add(item.hookId ?? item);
            // Removing this report can move other late inputs earlier. Rebuild before judging another choice.
            rejectedAny = true;
            break;
          }
        }
        if (!step.reduceIt) continue;
        try {
          state = reduce(state, step.entry.input, this.config.states);
        } catch {
          // Keep the prior state as in applyOne. The actual addInputs pass reports the error to applyBatch.
          continue;
        }
      }
      if (!rejectedAny) break;
    }
    // Reject every copy of a refused report so filtering out the first cannot admit a duplicate.
    return items.map(item => !("code" in item) && rejected.has(item.hookId ?? item) ? { code: "approval_choices_forbidden" } : item);
  }

  /** The newest signal of any session, or null when there is none (the polling policy's activity). */
  lastSignalAt(): string | null {
    let last: string | null = null;
    for (const snapshot of Object.values(this.timeline.current)) if (last === null || snapshot.last_signal_at > last) last = snapshot.last_signal_at;
    return last;
  }

  /** Lets go of sessions that ended and have been silent for a day; their rows stay in the database. */
  evictEnded(): number {
    const before = new Date(this.now() - RELOAD_ENDED_MS).getTime();
    const ids = Object.values(this.timeline.current)
      .filter((snapshot) => snapshot.lifecycle === "ended" && Date.parse(snapshot.last_signal_at) < before)
      .map((snapshot) => snapshot.session);
    this.timeline = forgetSessions(this.timeline, ids);
    for (const id of ids) {
      this.briefs.forget(id);
      this.decisions.clearSession(id);
      this.info.delete(id);
      this.writer.persisted.delete(id);
      this.screen.forget(id);
    }
    return ids.length;
  }

  /** Active sessions whose hooks named a parent process, with what is known of that process. */
  livenessTargets(): { session: string; agent: string; info: SessionInfo }[] {
    return Object.values(this.timeline.current)
      .filter((snapshot) => snapshot.lifecycle === "active")
      .flatMap((snapshot) => {
        const info = this.info.get(snapshot.session);
        return info !== undefined && info.reportedPid !== null ? [{ session: snapshot.session, agent: snapshot.agent, info }] : [];
      });
  }

  /**
   * The liveness check's results: what it learnt about each session's process, and a liveness
   * report (rule B3) for the sessions whose process it could check.
   */
  reportLiveness(results: { session: string; facts: Partial<SessionInfo>; report: { alive: boolean; confidence: Exclude<PidConfidence, "unknown"> } | null }[]): boolean {
    const at = new Date(this.now()).toISOString();
    const inputs: Input[] = results.flatMap(({ session, report }) => (report === null ? [] : [{ kind: "liveness" as const, at, session, alive: report.alive, confidence: report.confidence }]));
    const info = new Map(results.map(({ session, facts }) => [session, facts]));
    return this.apply([{ entries: this.entries(inputs), hookId: null, info }]);
  }

  /**
   * Claude Code sessions in a turn (or gone quiet in one) whose last signal is at least `quietMs` old:
   * Esc sends no hook, so their transcripts are looked at for its marker. Top-level sessions a hook
   * reported only (an id given by `agent-office emit` never selects a file).
   */
  interruptCandidates(quietMs: number): { session: string; since: string }[] {
    const now = this.now();
    return Object.values(this.timeline.current)
      .filter((snapshot) => this.interruptible(snapshot) && now - Date.parse(snapshot.last_signal_at) >= quietMs)
      .map((snapshot) => ({ session: snapshot.session, since: snapshot.last_signal_at }));
  }

  private interruptible(snapshot: Snapshot): boolean {
    const turn = snapshot.state === "unknown" ? snapshot.state_before_unknown : snapshot.state;
    return snapshot.agent === "claude-code" && snapshot.lifecycle === "active" && snapshot.parent === null && turn !== null && INTERRUPTIBLE.includes(turn) && (this.info.get(snapshot.session)?.reportedPid ?? null) !== null;
  }

  /**
   * Interrupt markers found in transcripts, as turn interruptions (rule C4) now: only for sessions
   * still in a turn with no signal since the marker (a prompt sent meanwhile wins).
   */
  reportInterrupts(found: { session: string; at: string }[]): boolean {
    const at = new Date(this.now()).toISOString();
    const sessions = new Set(found.flatMap(({ session, at: marker }) => {
      const snapshot = this.timeline.current[session];
      return snapshot !== undefined && this.interruptible(snapshot) && Date.parse(marker) > Date.parse(snapshot.last_signal_at) ? [session] : [];
    }));
    const inputs: Input[] = [...sessions].map((session) => ({ kind: "signal", at, session, agent: "claude-code", name: "turn_interrupted" }));
    return this.apply([{ entries: this.entries(inputs), hookId: null, info: new Map() }]);
  }

  /** Owner dismissal (G2). An unstored dismissal is retried with the next commit. */
  dismiss(id: string): "unknown" | "refused" | "stored" | "unstored" {
    const snapshot = this.timeline.current[id];
    if (snapshot === undefined) return "unknown";
    if (snapshot.lifecycle === "ended" || snapshot.parent !== null || !DISMISSIBLE.includes(snapshot.state)) return "refused";
    const at = new Date(this.now()).toISOString();
    return this.apply([{ entries: this.entries([{ kind: "dismissal", at, session: id }]), hookId: null, info: new Map() }]) ? "stored" : "unstored";
  }

  /**
   * The owner's stop of a session's process was confirmed (rule G3, controls.ts): the session ends
   * with its children until its next signal. False when the database write failed (retried with the next commit).
   */
  stopped(id: string): boolean {
    const at = new Date(this.now()).toISOString();
    return this.apply([{ entries: this.entries([{ kind: "stopped", at, session: id }]), hookId: null, info: new Map() }]);
  }

  /**
   * A clock tick, a second behind now so that hooks just arriving are not late, but never before the
   * newest input already reduced: a tick that sorted before it would make the whole window replay.
   */
  tick(): void {
    const head = this.timeline.entries.at(-1)?.input.at ?? this.timeline.checkpointAt;
    const at = Math.max(this.now() - 1000, head === null ? 0 : Date.parse(head));
    this.apply([{ entries: this.entries([{ kind: "tick", at: new Date(at).toISOString() }]), hookId: null, info: new Map() }]);
  }

  /** Failed ingest stays in memory for retry. Callers must not acknowledge it as stored. */
  apply(batch: Prepared[]): boolean {
    return batch.length === 0 || this.applyBatch(batch);
  }

  /** An empty internal batch flushes pending writes. A dismissal must commit before it becomes visible. */
  private applyBatch(batch: Prepared[], clearBriefsFor?: string, dismissedId?: string): boolean {
    const hookIds = new Set<string>();
    const entries: TimelineEntry[] = [];
    const reports: ExplicitReport[] = [];
    const infoTouched = new Set<string>();
    const checked = batch.some(hasChoices) ? this.validateBatch(batch) : batch;
    for (const item of checked) {
      if ("code" in item || !firstInBatch(hookIds, item.hookId)) continue;
      if (item.report) reports.push(item.report);
      entries.push(...item.entries);
      for (const [id, facts] of item.info) {
        const current = this.info.get(id);
        const next = mergeSessionInfo(current, facts, this.now);
        if (!current || JSON.stringify(current) !== JSON.stringify(next)) {
          this.info.set(id, next);
          infoTouched.add(id);
        }
      }
    }
    if (batch.length > 0 && entries.length === 0 && hookIds.size === 0) return true;
    const advance = addInputs(this.timeline, entries, this.config.states, this.config.reorderWindowS);
    // Like the timeline, observations survive a failed write. Its retry carries
    // no fresh hook entries, so it cannot count a failure twice.
    this.mcpActivity.observeBatch(entries, this.timeline);
    if (clearBriefsFor === undefined) {
      this.timeline = advance.timeline;
      // A session can end and reopen in one batch. Do not clear new replies for an old replayed end.
      const replayed = new Set(advance.replayed);
      for (const { session, to, seq } of advance.transitions) {
        if (to.lifecycle === "ended" && (!replayed.has(seq) || this.timeline.current[session]?.lifecycle === "ended")) {
          this.decisions.clearSession(session);
        }
      }
    }
    for (const entry of advance.late) this.log(`late_input seq=${entry.seq} at=${entry.input.at}`);
    for (const { entry, error } of advance.rejected) this.log(`rejected_input seq=${entry.seq} ${error.name}`);

    const saved = this.writer.save(advance, this.info, infoTouched, hookIds, reports, new Date(this.now()).toISOString(), clearBriefsFor);
    if (!saved) return false;
    this.timeline = advance.timeline;
    if (clearBriefsFor !== undefined) this.clearDecisions(clearBriefsFor, dismissedId);
    for (const id of saved.announced) this.briefs.explicit.invalidate(id);
    if (saved.announced.length) this.onChange(saved.announced.map((id) => this.eventOf(this.timeline.current[id]!)));
    if (saved.commit) this.onCommit(saved.commit);
    return true;
  }
}
