// Only create prints the secret. Owner authentication uses the daemon's same-socket proof.
import { AGENT_SLUG, cleanHeadline } from "@agent-office/core";
import type { McpConnectorListing } from "@agent-office/core";
import { parseMcpHost } from "@agent-office/daemon";
import { deliverFresh, findDaemon, officeHome, query } from "./transport.ts";

export const CONNECTOR_USAGE = 'agent-office mcp-connector create "<name>" [--agent <slug>] | list | revoke <id>';
const PATH = "/v1/mcp/connectors";
const ID = /^[0-9a-f]{24}$/;
type Out = { write: (text: string) => void; error: (text: string) => void };
const STD: Out = { write: (text) => process.stdout.write(text), error: (text) => process.stderr.write(text) };

function parse(args: string[]) {
  const [action, value, flag, slug] = args;
  if (action === "list" && args.length === 1) return { action } as const;
  if (action === "revoke" && args.length === 2 && value && ID.test(value)) return { action, id: value } as const;
  if (action !== "create" || !value || !(args.length === 2 || (args.length === 4 && flag === "--agent"))) return null;
  const name = value.trim();
  if (!name || name.startsWith("--") || Array.from(name).length > 64 || cleanHeadline(name) !== name) return null;
  const agent = slug ?? (name.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 64).replace(/^-|-$/g, "") || "external");
  return AGENT_SLUG.test(agent) ? { action, name, agent } as const : null;
}

function listing(value: unknown): value is McpConnectorListing {
  if (value === null || typeof value !== "object") return false;
  const { id, name, agent, created_at, last_seen_at } = value as Partial<McpConnectorListing>;
  return typeof id === "string" && ID.test(id) && typeof name === "string" && cleanHeadline(name) === name &&
    typeof agent === "string" && AGENT_SLUG.test(agent) && typeof created_at === "string" && Number.isFinite(Date.parse(created_at)) &&
    (last_seen_at === null || (typeof last_seen_at === "string" && Number.isFinite(Date.parse(last_seen_at))));
}

function instructions(value: Record<string, unknown>): string | null {
  const { connector, token, local_url: local, public_url: proxy } = value;
  if (!listing(connector) || typeof token !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(token)) return null;
  if (typeof local !== "string" || !/^http:\/\/127\.0\.0\.1:[1-9][0-9]{0,4}$/.test(local) || !URL.canParse(local)) return null;
  if (proxy !== null && (typeof proxy !== "string" || !proxy.startsWith("https://") || !parseMcpHost(proxy.slice(8)))) return null;
  const base = proxy ?? local;
  const events = base + "/events/" + token;
  return [
    `Created ${connector.name} (${connector.agent}, id ${connector.id}). Keep these URLs private.`,
    `MCP URL: ${base}/mcp/${token}`,
    ...(proxy ? [`Local MCP URL: ${local}/mcp/${token}`] : []),
    `Webhook URL: ${events}`,
    ...(proxy ? [`Local webhook URL: ${local}/events/${token}`] : []),
    `curl -X POST '${events}' -H 'Content-Type: application/json' -d '{"session":"example","text":"Review is ready"}'`,
    "Assistant instructions (copy both lines)",
    "Use office_post_brief with a stable session ID and a short summary when work finishes or needs my input.",
    "For a decision, set state to waiting_user and include a safe open_url. Leave approval to me in the original tool.",
  ].join("\n") + "\n";
}

export async function runMcpConnector(args: string[], out: Out = STD): Promise<number> {
  const fail = (message: string, code = 1) => {
    out.error(message + "\n");
    return code;
  };
  const command = parse(args);
  if (!command) return fail("usage: " + CONNECTOR_USAGE, 2);
  const home = officeHome();
  const daemon = findDaemon(home);
  if ("problem" in daemon) return fail("the daemon is not running (" + daemon.problem + ")");
  const deadline = Date.now() + 3000;
  const reply = command.action === "list" ? await query(daemon, PATH, deadline)
    : command.action === "create" ? await deliverFresh(home, daemon, PATH, JSON.stringify({ name: command.name, agent: command.agent }), deadline)
    : await deliverFresh(home, daemon, PATH + "/" + command.id + "/revoke", "{}", deadline);
  if ("problem" in reply) return fail(reply.problem);
  if (reply.status === 409) return fail("Start the daemon with --mcp-port <port> to enable connectors.");
  if (reply.status === 404 && command.action === "revoke") return fail("No connector " + command.id);
  if (reply.status !== (command.action === "create" ? 201 : 200)) return fail("HTTP " + reply.status);
  const invalid = "Unreadable connector reply";
  let value: Record<string, unknown>;
  try {
    value = JSON.parse(reply.body);
  } catch (error) {
    if (error instanceof SyntaxError) return fail(invalid);
    throw error;
  }
  if (!value || typeof value !== "object") return fail(invalid);
  if (command.action === "create") {
    const text = instructions(value);
    if (!text) return fail(invalid);
    out.write(text);
  } else if (command.action === "list") {
    const list = value.connectors;
    if (!Array.isArray(list) || !list.every(listing)) return fail(invalid);
    out.write("id\tname\tagent\tcreated_at\tlast_seen_at\n");
    for (const item of list) out.write([item.id, item.name, item.agent, item.created_at, item.last_seen_at ?? "never"].join("\t") + "\n");
  } else {
    if (value.ok !== true) return fail(invalid);
    out.write("Revoked " + command.id + "\n");
  }
  return 0;
}
