// The local MCP endpoint and the stdio client's offline handshake share the same
// JSON-RPC responder. Only the daemon supplies capabilities that touch office data.
import { randomUUID } from "node:crypto";
import { Ajv2020 } from "ajv/dist/2020.js";
import { AGENT_SLUG, CHOICE_ID, STATES, validBriefId, validateBriefUrl } from "@agent-office/core";
import type { Attention, BriefChoice, Schedule, StandardEvent, State } from "@agent-office/core";
import pkg from "../package.json" with { type: "json" };
import { attentionForScreen } from "./attention.ts";
import { pollSchema, validPoll } from "./decisions.ts";
import type { Ingestor } from "./ingest.ts";
import { scheduleForScreen } from "./schedule.ts";
import type { UsageCollector } from "./usage.ts";

export type McpAccess = {
  id: string;
  agent: string;
  origin: "external";
  workingTtlS: number;
  session: (raw: unknown) => string | null;
  owns: (session: string) => boolean;
  rawSession: (scoped: string) => string;
  admit: (session?: string) => "rate_limited" | "session_limit" | null;
};
export type McpDeps = {
  allowedUrlSchemes?: readonly string[];
  remote?: McpAccess;
  ingestor: Ingestor;
  settings: () => { screen_share_mode: boolean };
  attention: () => Attention;
  schedule: () => Schedule;
  usage: Pick<UsageCollector, "usage" | "limits">;
  now?: () => number;
};
type Post = {
  agent: string;
  session: string;
  state?: State;
  waiting_reason?: "approval" | "input" | "tool" | "schedule";
  target?: string;
  project?: string;
  headline?: string;
  text: string;
  choices?: BriefChoice[];
  open_url?: string;
  task_agent?: string;
  task_cwd?: string;
  task_prompt?: string;
  ttl_s?: number;
};

const session = { type: "string", minLength: 1, maxLength: 256 };
const statusSchema = { type: "object", properties: {}, additionalProperties: false };
const postSchema = {
  type: "object", required: ["agent", "session", "text"], additionalProperties: false,
  properties: {
    agent: { type: "string", pattern: AGENT_SLUG.source },
    session,
    state: { type: "string", enum: STATES },
    waiting_reason: { type: "string", enum: ["approval", "input", "tool", "schedule"] },
    target: { type: "string", maxLength: 64 },
    project: { type: "string", maxLength: 128 },
    headline: { type: "string", maxLength: 80 },
    text: { type: "string", minLength: 1, maxLength: 320 },
    choices: {
      type: "array", minItems: 1, maxItems: 4, description: "Fixed options for a reply. Never for permissions or tool approvals.",
      items: {
        type: "object", required: ["id", "label"], additionalProperties: false,
        properties: {
          id: { type: "string", pattern: CHOICE_ID.source },
          label: { type: "string", minLength: 1, maxLength: 48 },
        },
      },
    },
    open_url: { type: "string", maxLength: 512, description: "HTTPS, loopback HTTP or a supported native agent link." },
    task_agent: { type: "string", pattern: AGENT_SLUG.source },
    task_cwd: { type: "string", maxLength: 1024 },
    task_prompt: { type: "string", minLength: 1, maxLength: 600 },
    ttl_s: { type: "integer", minimum: 1, maximum: 86400 },
  },
  dependentRequired: { task_agent: ["task_prompt"], task_cwd: ["task_prompt"] },
};
const dismissSchema = {
  type: "object", required: ["session"], additionalProperties: false,
  properties: { session, brief_id: { type: "string", minLength: 1, maxLength: 64 } },
};
const tools = [
  {
    name: "office_status", description: "Read office activity, unread counts, schedules, limits and today's tokens.",
    inputSchema: statusSchema, annotations: { readOnlyHint: true },
  },
  {
    name: "office_post_brief", description: "Report a session with an unread brief. A suggested task is metadata only and is never run.",
    inputSchema: postSchema,
  },
  {
    name: "office_dismiss_briefs", description: "Dismiss one unread brief, or all current briefs if brief_id is omitted.",
    inputSchema: dismissSchema,
  },
  {
    name: "office_poll_decisions", description: "Collect replies to explicit briefs. Consumes returned replies unless ack is false.",
    inputSchema: pollSchema,
  },
];

const remoteTools = tools.map((tool) => {
  if (tool.name === "office_status") return { ...tool, description: "Read this connector's activity and unread counts." };
  if (tool.name === "office_post_brief") return { ...tool, inputSchema: { ...postSchema, required: ["session", "text"] } };
  return tool;
});

// Use the same validator as the event endpoint. The tool schemas advertised to
// clients are also the only argument shapes accepted here.
const ajv = new Ajv2020({ ownProperties: true });
const validStatus = ajv.compile(statusSchema);
const validPost = ajv.compile<Post>(postSchema);
const validDismiss = ajv.compile<{ session: string; brief_id?: string }>(dismissSchema);

function officeStatus(deps: McpDeps) {
  const sharing = deps.settings().screen_share_mode;
  const { remote, ingestor } = deps;
  if (remote) {
    const active = Object.values(ingestor.snapshots()).filter((s) => s.lifecycle === "active" && remote.owns(s.session))
      .map(({ session, agent, state }) => ({
        session: remote.rawSession(session), agent: sharing ? ingestor.maskConnector({ session, agent }).agent : agent,
        state, ...(!sharing && { brief_count: ingestor.briefCount(session) }),
      }));
    const needs_you = active.filter((s) => ["error", "waiting_user", "unknown"].includes(s.state));
    const working = active.filter((s) => ["working", "waiting_dependency"].includes(s.state));
    const resting = active.filter((s) => ["idle", "done", "paused", "cancelled"].includes(s.state));
    return { counts: { needs_you: needs_you.length, working: working.length, resting: resting.length }, needs_you, working, resting };
  }
  const attention = attentionForScreen(deps.attention(), sharing);
  const internal = new Set(attention.internal.map((entry) => entry.session));
  const away = new Set(attention.away.map((entry) => entry.session));
  const events = deps.ingestor.sessions();
  const byId = new Map(events.map((event) => [event.session, event]));
  const summary = (event: StandardEvent) => ({
    session: event.session, agent: event.agent, state: event.state,
    ...(!sharing && { project: event.project, brief_count: event.briefs?.length ?? 0 }),
  });
  const needs_you = attention.needs_you.map((entry) => {
    const event = entry.signal === "schedule_missed" ? undefined : byId.get(entry.session);
    return event ? { ...summary(event), ...entry } : entry;
  });
  const visible = events.filter((event) => event.lifecycle === "active" && event.parent === null &&
    !internal.has(event.session) && !away.has(event.session));
  const working = visible.filter((event) => ["working", "waiting_dependency"].includes(event.state)).map(summary);
  const resting = visible.filter((event) => ["idle", "done", "paused", "cancelled"].includes(event.state)).map(summary);
  const { tasks } = scheduleForScreen(deps.schedule(), sharing);
  const now = (deps.now ?? Date.now)();
  const missed = tasks.flatMap(({ key, agent, name, missed }) => missed ? [{ key, agent, name, at: missed.at }] : []);
  const upcoming = tasks.flatMap(({ key, agent, name, status, next_run_at }) =>
    status === "active" && next_run_at && Date.parse(next_run_at) >= now ? [{ key, agent, name, at: next_run_at }] : []);
  const limits = deps.usage.limits().limits.map(({ provider, limit_id, observed_at, windows }) => ({ provider, limit_id, observed_at, windows }));
  const usage = deps.usage.usage(1, sharing);
  const tokens = { tz: usage.tz, day_starts_at: usage.day_starts_at, in: 0, out: 0, cached_in: 0, cache_write_in: 0, reasoning_out: 0 };
  for (const day of usage.days) {
    for (const key of ["in", "out", "cached_in", "cache_write_in", "reasoning_out"] as const) tokens[key] += day[key];
  }
  const counts = { needs_you: needs_you.length, working: working.length, resting: resting.length, missed: missed.length, upcoming: upcoming.length };
  return { counts, needs_you, working, resting, schedules: { missed, upcoming }, limits, tokens };
}

type Id = number | string;
const failure = (id: Id | null, code: number, message: string) => ({ jsonrpc: "2.0", id, error: { code, message } });
export const MCP_PARSE_ERROR = failure(null, -32700, "Parse error");
const success = (id: Id, result: object) => ({ jsonrpc: "2.0", id, result });
const toolResult = (id: Id, data: object, isError = false) =>
  success(id, { content: [{ type: "text", text: JSON.stringify(data) }], ...(isError && { isError: true }) });
const toolError = (id: Id, error: string) => toolResult(id, { ok: false, error }, true);
const record = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === "object" && !Array.isArray(value);

export const MCP_RATE_LIMITED = { error: "rate_limited" } as const;

function postBrief(id: Id, args: Post, deps: McpDeps) {
  const { agent, session, project, headline, text, choices, open_url, task_agent, task_cwd, task_prompt, ttl_s } = args;
  if (open_url !== undefined && !validateBriefUrl(open_url, deps.allowedUrlSchemes)) return toolError(id, "invalid_open_url");
  const state = args.state ?? (choices || open_url || task_prompt ? "waiting_user" : "idle");
  const waiting = state === "waiting_user" || state === "waiting_dependency";
  const brief_id = randomUUID();
  const candidate = deps.ingestor.prepareEvent({
    schema_version: 1, agent, session, state, ts: new Date((deps.now ?? Date.now)()).toISOString(),
    project, origin: deps.remote?.origin, ttl_s: ttl_s ?? (state === "working" ? deps.remote?.workingTtlS : undefined),
    waiting_on: waiting ? { reason: args.waiting_reason ?? (state === "waiting_user" ? "input" : "tool"), target: args.target ?? null } : null,
    brief: { id: brief_id, headline, text, choices, open_url, task: task_prompt ? { agent: task_agent, cwd: task_cwd, prompt: task_prompt } : null },
  }, deps.remote?.id);
  const prepared = deps.ingestor.validateBatch([candidate])[0]!;
  if ("code" in prepared) return toolError(id, prepared.code);
  const limit = deps.remote?.admit(session);
  if (limit) return limit === "rate_limited" ? MCP_RATE_LIMITED : toolError(id, limit);
  if (!deps.ingestor.apply([prepared])) return toolError(id, "store_unavailable");
  return toolResult(id, { ok: true, session: deps.remote?.rawSession(session) ?? session, brief_id, total_briefs: deps.ingestor.briefCount(session) });
}

/** Shared by both connector transports. Never fall back to a global poll on a bad filter. */
export function pollDecisions(input: unknown, ingestor: Ingestor, remote?: McpAccess) {
  if (!validPoll(input)) return { error: "invalid_arguments" };
  let options = input;
  if (remote && input.session !== undefined) {
    const scoped = remote.session(input.session);
    if (!scoped) return { error: "invalid_arguments" };
    options = { ...input, session: scoped };
  }
  const limit = remote?.admit();
  if (limit) return { error: limit };
  return { decisions: ingestor.decisions.poll(options, remote) };
}

const PROTOCOLS = ["2024-11-05", "2025-03-26", "2025-06-18", "2025-11-25"];

/** Without a daemon the stdio endpoint still negotiates and describes its tools.
 * Never execute a tool on a notification or turn a failed write into success. */
export function handleMcp(input: unknown, deps?: McpDeps): object | null {
  if (!record(input) || input.jsonrpc !== "2.0" || typeof input.method !== "string") return failure(null, -32600, "Invalid Request");
  const { id, method } = input;
  if (id === undefined) return null;
  if (typeof id !== "string" && !(typeof id === "number" && Number.isSafeInteger(id))) return failure(null, -32600, "Invalid Request");
  const params = input.params === undefined ? {} : input.params;
  if (!record(params)) return failure(id, -32602, "Invalid params");
  switch (method) {
    case "initialize": {
      const version = params.protocolVersion;
      if (version !== undefined && typeof version !== "string") return failure(id, -32602, "Invalid params");
      const protocolVersion = version && PROTOCOLS.includes(version) ? version : PROTOCOLS.at(-1);
      return success(id, { protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "agent-office", version: pkg.version } });
    }
    case "ping": return success(id, {});
    case "tools/list": return success(id, { tools: deps?.remote ? remoteTools : tools });
    case "tools/call": {
      const args = params.arguments === undefined ? {} : params.arguments;
      if (!record(args) || typeof params.name !== "string") return failure(id, -32602, "Invalid params");
      if (!deps) return toolError(id, "daemon_unavailable");
      switch (params.name) {
        case "office_status":
          return validStatus(args) ? toolResult(id, officeStatus(deps)) : toolError(id, "invalid_arguments");
        case "office_post_brief": {
          if (args.choices !== undefined && args.waiting_reason === "approval") return toolError(id, "approval_choices_forbidden");
          const remote = deps.remote;
          const scoped = remote ? { ...args, agent: remote.agent, session: remote.session(args.session) } : args;
          return validPost(scoped) ? postBrief(id, scoped, deps) : toolError(id, "invalid_arguments");
        }
        case "office_poll_decisions": {
          const result = pollDecisions(args, deps.ingestor, deps.remote);
          if (result.error) return result.error === "rate_limited" ? MCP_RATE_LIMITED : toolError(id, result.error);
          return toolResult(id, result);
        }
        case "office_dismiss_briefs": {
          if (!validDismiss(args) || (args.brief_id !== undefined && !validBriefId(args.brief_id))) return toolError(id, "invalid_arguments");
          const session = deps.remote ? deps.remote.session(args.session) : args.session;
          if (!session) return toolError(id, "invalid_arguments");
          if (deps.remote?.admit() === "rate_limited") return MCP_RATE_LIMITED;
          if (!Object.hasOwn(deps.ingestor.snapshots(), session)) return toolError(id, "unknown_session");
          const remaining = deps.ingestor.dismissBriefs(session, args.brief_id);
          return remaining === "store_unavailable" ? toolError(id, remaining) : toolResult(id, { ok: true, remaining });
        }
        default: return failure(id, -32602, "Unknown tool");
      }
    }
    default: return failure(id, -32601, "Method not found");
  }
}
