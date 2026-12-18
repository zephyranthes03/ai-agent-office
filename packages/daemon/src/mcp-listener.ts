// Opt-in connector reports and scoped polling. Never route through the UI, viewer or owner API.
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { forbiddenReplyFields, validateBriefUrl } from "@agent-office/core";
import type { McpConnectorListing } from "@agent-office/core";
import { logFailure } from "./files.ts";
import { peekParams } from "./decisions.ts";
import { readBody, send, sendBodyError } from "./http.ts";
import { handleMcp, MCP_RATE_LIMITED, pollDecisions } from "./mcp.ts";
import type { McpAccess, McpDeps } from "./mcp.ts";
import { connectorPrefix } from "./mcp-connectors.ts";
import type { McpConnectorStore } from "./mcp-connectors.ts";

type Dependencies = McpDeps & {
  connectors: McpConnectorStore;
  log: (line: string) => void;
  host: string | null;
};

function proxyAuthority(value: string, host: string | null): boolean {
  if (host === null) return false;
  if (value === host) return true;
  if (!value.startsWith(host + ":")) return false;
  const port = value.slice(host.length + 1);
  return /^[0-9]{1,5}$/.test(port) && Number(port) >= 1 && Number(port) <= 65535;
}

function allowedHeaders(req: IncomingMessage, port: number, proxy: string | null): boolean {
  const { host, origin } = req.headersDistinct;
  if (host?.length !== 1) return false;
  const authority = host[0]!.toLowerCase();
  const local = ["127.0.0.1", "localhost", "host.docker.internal", "[::1]"];
  if (!local.some((h) => authority === h + ":" + port) && !proxyAuthority(authority, proxy)) return false;
  if (!origin) return true;
  const value = origin[0]!.toLowerCase();
  return origin.length === 1 && value.startsWith("https://") && proxyAuthority(value.slice(8), proxy);
}

function empty(res: ServerResponse, status: number): void {
  res.writeHead(status, { "cache-control": "no-store" });
  res.end();
}

function access(deps: Dependencies, connector: McpConnectorListing): McpAccess {
  const { id, agent } = connector;
  const { ingestor, connectors } = deps;
  const prefix = connectorPrefix(id);
  // Do not attach to a colliding local session, even when its id has our prefix.
  const owns = (session: string) => {
    if (!session.startsWith(prefix)) return false;
    const snapshot = ingestor.snapshots()[session];
    return !snapshot || (snapshot.origin === "external" && snapshot.agent === agent && ingestor.infoOf(session)?.reportedPid === null);
  };
  return {
    id, agent, origin: "external", workingTtlS: 1800, owns,
    rawSession: (scoped) => scoped.slice(prefix.length),
    session(raw) {
      if (typeof raw !== "string" || !raw || /[\p{Cc}\p{Bidi_Control}]/u.test(raw)) return null;
      const session = prefix + raw;
      return Array.from(session).length <= 256 && owns(session) ? session : null;
    },
    admit: (session) => connectors.admit(id, ingestor.snapshots(), session),
  };
}

function webhook(res: ServerResponse, body: unknown, deps: Dependencies, remote: McpAccess): void {
  if (!body || typeof body !== "object" || Array.isArray(body)) return send(res, 400, { error: "invalid_event" });
  // Workflow tools may serialize omitted webhook fields as null. Keep all other values for validation.
  const input = Object.fromEntries(Object.entries(body as Record<string, unknown>).filter(([key, value]) => key === "choices" || value !== null));
  const { project, waiting_reason, target } = input;
  if (input.brief !== undefined && (typeof input.brief !== "object" || Array.isArray(input.brief))) return send(res, 400, { error: "invalid_brief" });
  const nested = input.brief as Record<string, unknown> | undefined;
  if (forbiddenReplyFields(input) || (nested && (forbiddenReplyFields(nested) ||
      ["text", "headline", "open_url", "task", "choices"].some(key => key in nested && key in input)))) {
    return send(res, 400, { error: "invalid_brief" });
  }
  const { text, headline, open_url, task, choices } = { ...input, ...nested };
  const approval = (fields: Record<string, unknown>) => fields.waiting_reason === "approval" ||
    (fields.waiting_on as { reason?: unknown } | undefined)?.reason === "approval";
  if (choices !== undefined && (approval(input) || (nested && approval(nested)))) {
    return send(res, 400, { error: "approval_choices_forbidden" });
  }
  const session = remote.session(input.session === undefined ? "default" : input.session);
  if (session === null) return send(res, 400, { error: "invalid_session" });
  if (open_url !== undefined && !validateBriefUrl(open_url, deps.allowedUrlSchemes)) return send(res, 400, { error: "invalid_open_url" });
  const hasBrief = [nested, text, headline, open_url, task, choices].some((field) => field !== undefined);
  if (hasBrief && (typeof text !== "string" || !text.trim())) return send(res, 400, { error: "invalid_brief" });
  const state = input.state === undefined ? (choices || open_url || task ? "waiting_user" : "done") : input.state;
  const waiting = state === "waiting_user" || state === "waiting_dependency";
  if (!waiting && [waiting_reason, target].some((v) => v !== undefined && typeof v !== "string")) return send(res, 400, { error: "invalid_event" });
  const ttl_s = state === "working" && input.ttl_s === undefined ? remote.workingTtlS : input.ttl_s;
  // Project the supported fields only. Never take a sender's parent, cwd, origin, lifecycle or timestamps.
  const candidate = deps.ingestor.prepareEvent({
    schema_version: 1, agent: remote.agent, session, state, project, origin: remote.origin, ttl_s,
    ts: new Date((deps.now ?? Date.now)()).toISOString(),
    waiting_on: waiting ? { reason: waiting_reason ?? (state === "waiting_user" ? "input" : "tool"), target: target ?? null } : null,
    ...(hasBrief && { brief: { id: randomUUID(), headline, text, choices, open_url, task } }),
  }, remote.id);
  const prepared = deps.ingestor.validateBatch([candidate])[0]!;
  if ("code" in prepared) return send(res, 400, { error: prepared.code });
  const limit = remote.admit(session);
  if (limit) return send(res, 429, { error: limit });
  if (!deps.ingestor.apply([prepared])) return send(res, 503, { error: "store_unavailable" });
  send(res, 202, { ok: true, session: remote.rawSession(session) });
}

export async function startMcpListener(port: number, deps: Dependencies) {
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new RangeError("invalid MCP port");
  const server = createServer({ requestTimeout: 5000, headersTimeout: 5000, connectionsCheckingInterval: 1000 });
  server.maxConnections = 64;
  const boundPort = () => (server.address() as AddressInfo).port;

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    if (!allowedHeaders(req, boundPort(), deps.host)) return empty(res, 403);
    const route = /^\/(mcp|events|decisions\/poll|decisions)(?:\/([^/?#]+))?(?:\?([^#]*))?$/.exec(req.url ?? "");
    if (!route || (route[3] !== undefined && route[1] !== "decisions")) return empty(res, 404);
    const peek = route[1] === "decisions";
    const poll = route[1] === "decisions/poll";
    if (req.method !== (peek ? "GET" : "POST")) return empty(res, 405);
    const auth = req.headersDistinct.authorization;
    if (auth && auth.length !== 1) return empty(res, 404);
    const bearer = auth && /^Bearer (\S+)$/i.exec(auth[0]!)?.[1];
    const token = route[2] ?? bearer;
    if (!token) return empty(res, 404);
    const connector = deps.connectors.verify(token);
    if (!connector) return empty(res, 404);
    const body = peek ? { value: peekParams(new URLSearchParams(route[3])) } : await readBody(req, { allowEmpty: poll });
    // Revocation may have raced a slow body. From this check through the write there is no await.
    if (!deps.connectors.active(connector.id)) return empty(res, 404);
    if ("status" in body) return sendBodyError(res, body);
    const remote = access(deps, connector);
    if (peek || poll) {
      const result = pollDecisions(body.value, deps.ingestor, remote);
      return send(res, result.error ? (result.error === "rate_limited" ? 429 : 400) : 200, result);
    }
    if (route[1] === "events") return webhook(res, body.value, deps, remote);
    const reply = handleMcp(body.value, { ...deps, remote });
    if (reply === null) return empty(res, 204);
    send(res, reply === MCP_RATE_LIMITED ? 429 : 200, reply);
  }

  server.on("request", (req, res) => {
    // Never include req.url, headers, a body or an exception message in diagnostics.
    handle(req, res).catch((error: unknown) => {
      logFailure(deps.log, "mcp_request", error);
      if (!res.headersSent) empty(res, 500);
      else res.destroy();
    });
    res.on("finish", () => {
      if (res.getHeader("connection") === "close") req.socket.destroy();
    });
  });

  // A proxy is configured for one specific port. Do not silently fall back to another.
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => {
      server.off("error", reject);
      server.on("error", (error) => logFailure(deps.log, "mcp_listener", error));
      resolve();
    });
  });
  const address = {
    port: boundPort(), localUrl: "http://127.0.0.1:" + boundPort(),
    publicUrl: deps.host ? "https://" + deps.host : null,
  };
  return {
    address,
    async close() {
      const closed = new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
      server.closeAllConnections();
      await closed;
    },
  };
}
