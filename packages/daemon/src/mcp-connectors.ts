// Connector identity and limits are shared by JSON webhooks and remote MCP.
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { AGENT_SLUG, cleanHeadline } from "@agent-office/core";
import type { McpConnectorListing, Snapshots } from "@agent-office/core";
import type { Store } from "./store.ts";

const WINDOW_MS = 60_000;
const hash = (token: string) => createHash("sha256").update(token).digest();
export const connectorPrefix = (id: string) => `mcp:${id}:`;
export const redactConnectorPath = (rawPath: string): string =>
  rawPath.replace(/\/(mcp|events|decisions\/poll|decisions)\/[^/?#]+/g, "/$1/[redacted]");

export function validConnector(name: unknown, agent: unknown): boolean {
  return typeof name === "string" && name.trim().length > 0 && Array.from(name).length <= 64 && cleanHeadline(name) === name &&
    typeof agent === "string" && AGENT_SLUG.test(agent);
}

export class McpConnectorStore {
  private readonly store: Pick<Store, "db">;
  private readonly now: () => number;
  private readonly onSeen: () => void;
  private readonly writes = new Map<string, number[]>();

  constructor(store: Pick<Store, "db">, now: () => number = Date.now, onSeen: () => void = () => undefined) {
    this.store = store;
    this.now = now;
    this.onSeen = onSeen;
  }

  create(name: string, agent: string) {
    if (!validConnector(name, agent)) throw new TypeError("invalid_connector");
    const token = randomBytes(32).toString("base64url");
    const connector: McpConnectorListing = {
      id: randomBytes(12).toString("hex"), name: name.trim(), agent, created_at: new Date(this.now()).toISOString(), last_seen_at: null,
    };
    this.store.db.prepare("INSERT INTO mcp_connectors (id, name, agent, token_sha256, created_at) VALUES (?, ?, ?, ?, ?)")
      .run(connector.id, connector.name, agent, hash(token).toString("hex"), connector.created_at);
    return { connector, token };
  }

  list(): McpConnectorListing[] {
    return this.store.db.prepare("SELECT id, name, agent, created_at, last_seen_at FROM mcp_connectors ORDER BY rowid").all() as McpConnectorListing[];
  }

  activeAgentNames(rows = this.list()): Record<string, string> {
    return Object.fromEntries(rows.map(({ agent, name }) => [agent, name]));
  }

  revoke(id: string): boolean {
    const removed = this.store.db.prepare("DELETE FROM mcp_connectors WHERE id = ?").run(id).changes;
    this.writes.delete(id);
    return removed === 1;
  }

  active(id: string): boolean {
    return this.store.db.prepare("SELECT 1 FROM mcp_connectors WHERE id = ?").get(id) !== undefined;
  }

  verify(rawToken: string): McpConnectorListing | null {
    const digest = hash(rawToken);
    const rows = this.store.db.prepare("SELECT id, name, agent, created_at, last_seen_at, token_sha256 FROM mcp_connectors").all() as (McpConnectorListing & { token_sha256: string })[];
    let match: typeof rows[number] | undefined;
    // Compare every fixed-size digest, even after a match. Never index by the supplied secret.
    for (const row of rows) {
      if (timingSafeEqual(digest, Buffer.from(row.token_sha256, "hex"))) match = row;
    }
    if (!match) return null;
    const { id, name, agent, created_at } = match;
    let { last_seen_at } = match;
    const now = this.now();
    if (last_seen_at === null || now - Date.parse(last_seen_at) >= WINDOW_MS) {
      last_seen_at = new Date(now).toISOString();
      this.store.db.prepare("UPDATE mcp_connectors SET last_seen_at = ? WHERE id = ?").run(last_seen_at, id);
      this.onSeen();
    }
    return { id, name, agent, created_at, last_seen_at };
  }

  /** Called synchronously with apply/dismiss. The snapshot set includes sessions from before a restart. */
  admit(id: string, snapshots: Snapshots, newSession?: string): "rate_limited" | "session_limit" | null {
    const now = this.now();
    const recent = (this.writes.get(id) ?? []).filter((at) => at > now - WINDOW_MS);
    if (recent.length >= 30) return "rate_limited";
    if (newSession !== undefined && snapshots[newSession]?.lifecycle !== "active") {
      const prefix = connectorPrefix(id);
      let count = 0;
      for (const snapshot of Object.values(snapshots)) {
        if (snapshot.lifecycle === "active" && snapshot.session.startsWith(prefix) && ++count >= 8) return "session_limit";
      }
    }
    recent.push(now);
    this.writes.set(id, recent);
    return null;
  }
}
