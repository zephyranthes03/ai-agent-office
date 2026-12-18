// Only hook metadata enters the tracker. Session lifetimes and concurrent calls
// belong to the reducer, so there is no second count to unwind on replay or exit.
import { companionDescriptors, descriptors } from "@agent-office/adapters";
import { extractMcpServerSlug } from "@agent-office/core";
import type { ChannelsStatus, McpConnectorListing, McpServerActivity, Signal, Snapshots, Timeline, TimelineEntry, ViewerDetail } from "@agent-office/core";

const MAX_SERVERS = 128;
type History = Omit<McpServerActivity, "active_sessions" | "agents"> & { agents: Set<string> };
type Tool = Extract<Signal, { name: "tool_started" | "tool_finished" }>;
const callKey = ({ agent, session, tool_use_id }: Tool) => JSON.stringify([agent, session, tool_use_id]);

export class McpActivityTracker {
  private readonly history = new Map<string, History>();
  // ID-only finishes can arrive first. Mark the existing timeline entries weakly:
  // neither session IDs nor tool IDs need a second persistent index.
  private readonly unmatched = new WeakSet<TimelineEntry>();

  constructor(restored: Snapshots = {}) {
    for (const snapshot of Object.values(restored)) {
      if (snapshot.lifecycle !== "active") continue;
      for (const { tool, started_at } of Object.values(snapshot.active_tools)) this.observe(tool, snapshot.agent, started_at, null);
    }
  }

  observe(toolName: string | null | undefined, agent: string, at: string, ok: boolean | null): void {
    const server = extractMcpServerSlug(toolName);
    if (server !== null) this.record(server, agent, at, ok);
  }

  /** Times arrive normalized to UTC milliseconds by the ingestor. Late spool
   * deliveries count once but cannot move a newer observation backwards. */
  private record(server: string, agent: string, at: string, ok: boolean | null): void {
    const row: History = this.history.get(server) ?? {
      server, last_seen_at: at, last_failed_at: null, last_succeeded_at: null, failure_count: 0, agents: new Set(),
    };
    row.agents.add(agent);
    if (row.last_seen_at < at) row.last_seen_at = at;
    if (ok === false) {
      row.failure_count++;
      if (!row.last_failed_at || row.last_failed_at < at) row.last_failed_at = at;
    } else if (ok && (!row.last_succeeded_at || row.last_succeeded_at < at)) row.last_succeeded_at = at;
    this.history.delete(server);
    this.history.set(server, row);
    if (this.history.size > MAX_SERVERS) this.history.delete(this.history.keys().next().value!);
  }

  /** Only new, deduplicated inputs. OpenCode and pi can omit the name at finish.
   * Look in this batch or the prior snapshot before the reducer retires the tool. */
  observeBatch(entries: readonly TimelineEntry[], before: Timeline): void {
    const tools = entries.filter(({ input }) => input.kind === "signal" && (input.name === "tool_started" || input.name === "tool_finished"));
    if (!tools.length) return;
    // A drain may contain starts and finishes from several files in any order.
    // Only revisit the prior window for late arrivals, never recount a replay.
    const head = before.entries.at(-1)?.input.at;
    const replay = head && tools.some(({ input }) => input.at <= head);
    const fresh = new Set(tools);
    if (replay) {
      for (const prior of before.entries) {
        if ((prior.input.kind === "signal" && prior.input.name === "tool_started") || this.unmatched.has(prior)) tools.push(prior);
      }
    }
    // Replay starts at the checkpoint. It can still hold a long-running call
    // that a later turn or session end has already removed from current.
    const base = replay ? before.checkpoint : before.current;
    const starts = new Map<string, string>();
    for (const entry of tools.sort((a, b) => a.input.at < b.input.at ? -1 : a.input.at > b.input.at ? 1 : a.seq - b.seq)) {
      const { input } = entry;
      if (input.kind !== "signal") continue;
      if (input.name === "tool_started") {
        const server = extractMcpServerSlug(input.tool);
        if (!server) continue;
        starts.set(callKey(input), server);
        if (fresh.has(entry)) this.record(server, input.agent, input.at, null);
      } else if (input.name === "tool_finished") {
        const snapshot = base[input.session];
        const active = snapshot?.agent === input.agent ? snapshot.active_tools[input.tool_use_id] : undefined;
        const server = input.mcp_server ?? starts.get(callKey(input)) ??
          (active && active.started_at <= input.at ? extractMcpServerSlug(active.tool) : null);
        if (server) {
          this.unmatched.delete(entry);
          this.record(server, input.agent, input.at, input.denied ? null : input.ok);
        } else if (!active) this.unmatched.add(entry);
      }
    }
  }

  current(snapshots: Snapshots): McpServerActivity[] {
    if (!this.history.size) return [];
    const counts = new Map<string, number>();
    for (const snapshot of Object.values(snapshots)) {
      if (snapshot.lifecycle !== "active") continue;
      const servers = new Set(Object.values(snapshot.active_tools).map(({ tool }) => extractMcpServerSlug(tool)));
      for (const server of servers) if (server) counts.set(server, (counts.get(server) ?? 0) + 1);
    }
    // A touch changes LRU order but should not swap two masked names.
    return [...this.history.values()].sort((a, b) => a.server < b.server ? -1 : a.server > b.server ? 1 : 0)
      .map(row => ({ ...row, agents: [...row.agents].sort(), active_sessions: counts.get(row.server) ?? 0 }));
  }
}

export function maskedConnector({ id, agent, created_at, last_seen_at }: McpConnectorListing, index: number): McpConnectorListing {
  return {
    id, created_at, last_seen_at, name: `Connector ${index + 1}`,
    agent: Object.hasOwn(companionDescriptors, agent) ? agent : `connector-${index + 1}`,
  };
}

export function channelsForScreen(status: ChannelsStatus, { screenShare, viewerDetail }: {
  screenShare: boolean; viewerDetail?: ViewerDetail | null;
}): ChannelsStatus {
  if (!screenShare && viewerDetail !== "status") return status;
  return {
    mcp_servers: status.mcp_servers.map((row, i) => ({
      ...row, server: `mcp-${i + 1}`, agents: row.agents.filter(agent => Object.hasOwn(descriptors, agent)),
    })),
    connectors: status.connectors.map(maskedConnector),
  };
}
