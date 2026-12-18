// A reply is data for a subsequent authenticated poll. No callbacks, I/O or durable state.
import { Ajv2020 } from "ajv/dist/2020.js";
import type { BriefChoice, BriefDecision } from "@agent-office/core";

const MAX_TOTAL = 256;
const MAX_PER_SESSION = 16;
const TTL_MS = 15 * 60_000;
const MAX_POLL = 50;

export const pollSchema = {
  type: "object", additionalProperties: false,
  properties: {
    session: { type: "string", minLength: 1, maxLength: 256 },
    ack: { type: "boolean" },
    limit: { type: "integer", minimum: 1, maximum: MAX_POLL },
  },
};
type Poll = { session?: string; ack?: boolean; limit?: number };
export const validPoll = new Ajv2020({ ownProperties: true }).compile<Poll>(pollSchema);

/** GET never consumes. Reject ambiguity instead of silently dropping a session filter. */
export function peekParams(query: URLSearchParams): Poll | null {
  const params: Poll = { ack: false };
  for (const [key, value] of query) {
    if (key === "session" && params.session === undefined) params.session = value;
    else if (key === "limit" && params.limit === undefined && /^\d+$/.test(value)) params.limit = Number(value);
    else return null;
  }
  return validPoll(params) ? params : null;
}

type Scope = { id: string; owns(session: string): boolean; rawSession(session: string): string };
type Reply = BriefDecision & { session: string; brief_id: string };
type Entry = { session: string; briefId: string; connectorId: string | null; decision: BriefDecision; expires: number; pending: boolean };
const keyOf = (session: string, brief: string) => JSON.stringify([session, brief]);

/** The ordered map is also the FIFO. Ack removes only pending membership, so both
 * views share exactly one TTL, capacity policy and set of cleanup operations. */
export class DecisionQueue {
  private readonly entries = new Map<string, Entry>();
  private readonly now: () => number;
  private readonly onEvict?: (sessions: Set<string>) => void;

  constructor(now: () => number = Date.now, onEvict?: (sessions: Set<string>) => void) {
    this.now = now;
    if (onEvict) this.onEvict = onEvict;
  }

  sweep(): void {
    if (!this.entries.size) return;
    const now = this.now();
    const expired = new Set<string>();
    for (const [key, entry] of this.entries) {
      if (entry.expires > now) continue;
      this.entries.delete(key);
      expired.add(entry.session);
    }
    if (expired.size) this.onEvict?.(expired);
  }

  get(session: string, briefId: string): BriefDecision | undefined {
    this.sweep();
    return this.entries.get(keyOf(session, briefId))?.decision;
  }

  record(session: string, briefId: string, choice: BriefChoice, connectorId: string | null): BriefDecision | null {
    this.sweep();
    const key = keyOf(session, briefId);
    if (this.entries.has(key)) return null;
    const now = this.now();
    const decision = { choice_id: choice.id, label: choice.label, at: new Date(now).toISOString() };
    const own = [...this.entries.values()].filter(entry => entry.session === session);
    const oldest = own.length >= MAX_PER_SESSION ? own[0] :
      this.entries.size >= MAX_TOTAL ? this.entries.values().next().value : undefined;
    if (oldest) this.entries.delete(keyOf(oldest.session, oldest.briefId));
    this.entries.set(key, { session, briefId, decision, connectorId, expires: now + TTL_MS, pending: true });
    if (oldest && oldest.session !== session) this.onEvict?.(new Set([oldest.session]));
    return decision;
  }

  /** A remote filter is already scoped. Filter before limiting or acknowledging. */
  poll({ session, ack = true, limit = MAX_POLL }: Poll, remote?: Scope): Reply[] {
    this.sweep();
    const replies: Reply[] = [];
    for (const entry of this.entries.values()) {
      if (!entry.pending || (session !== undefined && entry.session !== session)) continue;
      if (remote && (entry.connectorId !== remote.id || !remote.owns(entry.session))) continue;
      replies.push({ session: remote ? remote.rawSession(entry.session) : entry.session, brief_id: entry.briefId, ...entry.decision });
      if (ack) entry.pending = false;
      if (replies.length >= limit) break;
    }
    return replies;
  }

  clearBrief(session: string, briefId: string): void {
    this.sweep();
    this.entries.delete(keyOf(session, briefId));
  }

  clearSession(session: string): void {
    this.sweep();
    for (const [key, entry] of this.entries) if (entry.session === session) this.entries.delete(key);
  }

  clearConnector(id: string): void {
    this.sweep();
    for (const [key, entry] of this.entries) if (entry.connectorId === id) this.entries.delete(key);
  }

  clearAll(): void {
    this.entries.clear();
  }
}
