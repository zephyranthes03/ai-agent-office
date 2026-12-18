// Keep credential management on the authenticated loopback API. Only its owner can mint a token.
import type { IncomingMessage, ServerResponse } from "node:http";
import { sceneSettings } from "./config.ts";
import type { DaemonConfig } from "./config.ts";
import type { DaemonOptions } from "./daemon-options.ts";
import { readBody, send, sendBodyError } from "./http.ts";
import { maskedConnector } from "./mcp-activity.ts";
import { handleMcp } from "./mcp.ts";
import type { McpDeps } from "./mcp.ts";
import { McpConnectorStore, validConnector } from "./mcp-connectors.ts";
import { startMcpListener } from "./mcp-listener.ts";
import type { Store } from "./store.ts";
import { parseViewerHost } from "./viewer.ts";

export const parseMcpHost = parseViewerHost;
export type ConnectorRoute = (req: IncomingMessage, res: ServerResponse, path: string, who: "owner" | "ui") => Promise<void>;

export function wireMcp(deps: Omit<McpDeps, "settings"> & {
  options: Pick<DaemonOptions, "mcpPort" | "mcpHost">;
  store: Store;
  config: DaemonConfig;
  log: (line: string) => void;
  changed: () => void;
  channelsChanged: () => void;
}) {
  const { options, store, config, log, changed } = deps;
  const connectors = new McpConnectorStore(store, deps.now, deps.channelsChanged);
  const channels = () => ({ mcp_servers: deps.ingestor.mcpServers(), connectors: connectors.list() });
  const loadNames = () => {
    const rows = connectors.list();
    deps.ingestor.setConnectorAliases(rows.map(maskedConnector));
    return { names: connectors.activeAgentNames(rows), count: rows.length };
  };
  let registered = loadNames();
  const settings = () => sceneSettings(config, registered.names);
  const tools: McpDeps = { ...deps, settings, allowedUrlSchemes: config.allowedUrlSchemes };
  let listener: Awaited<ReturnType<typeof startMcpListener>> | undefined;
  const refresh = () => {
    registered = loadNames();
    deps.channelsChanged();
    changed();
  };

  const route: ConnectorRoute = async (req, res, path, who) => {
    if (path === "/v1/mcp/connectors") {
      if (req.method === "GET") {
        const rows = connectors.list();
        return send(res, 200, { connectors: config.notify.screenShare ? rows.map(maskedConnector) : rows });
      }
      if (req.method !== "POST") return send(res, 405, { error: "method_not_allowed" });
      if (who !== "owner") return send(res, 403, { error: "forbidden" });
      if (!listener) return send(res, 409, { error: "mcp_off" });
      const body = await readBody(req);
      if ("status" in body) return sendBodyError(res, body);
      const input = body.value as { name?: unknown; agent?: unknown } | null;
      const name = input?.name;
      const agent = input?.agent;
      if (typeof name !== "string" || typeof agent !== "string" || !validConnector(name, agent)) {
        return send(res, 400, { error: "invalid_connector" });
      }
      const created = connectors.create(name, agent);
      refresh();
      const { localUrl, publicUrl } = listener.address;
      const connector = config.notify.screenShare ? maskedConnector(created.connector, registered.count - 1) : created.connector;
      return send(res, 201, { connector, token: created.token, local_url: localUrl, public_url: publicUrl });
    }
    const revoke = /^\/v1\/mcp\/connectors\/([a-f0-9]{24})\/revoke$/.exec(path);
    if (!revoke) return send(res, 404, { error: "not_found" });
    if (req.method !== "POST") return send(res, 405, { error: "method_not_allowed" });
    if (!connectors.revoke(revoke[1]!)) return send(res, 404, { error: "not_found" });
    deps.ingestor.decisions.clearConnector(revoke[1]!);
    refresh();
    send(res, 200, { ok: true });
  };

  return {
    settings, route, channels,
    local: (input: unknown) => handleMcp(input, tools),
    async start() {
      if (options.mcpPort === undefined) {
        if (options.mcpHost !== undefined) throw new Error("--mcp-host needs --mcp-port");
        return;
      }
      const host = options.mcpHost === undefined ? null : parseMcpHost(options.mcpHost);
      if (options.mcpHost !== undefined && host === null) throw new Error("--mcp-host requires a DNS name");
      listener = await startMcpListener(options.mcpPort, { ...tools, connectors, log, host });
    },
    address: () => listener?.address ?? null,
    close: () => listener?.close(),
  };
}
