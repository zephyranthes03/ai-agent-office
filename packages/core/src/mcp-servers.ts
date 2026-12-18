import type { ChannelsStatus, Schedule, ServiceView, Warnings } from "./stream.ts";
import { toMs } from "./time.ts";

/** Use the first separator after the prefix. The rest is the tool name and is never returned. */
export function extractMcpServerSlug(toolName: string | null | undefined): string | null {
  if (!toolName?.startsWith("mcp__") || /[\\/\p{Cc}\p{Cf}]/u.test(toolName) || toolName.includes("..")) return null;
  const end = toolName.indexOf("__", 5);
  if (end < 0 || end + 2 === toolName.length || /\s/.test(toolName.slice(end + 2))) return null;
  const server = toolName.slice(5, end).trim();
  // Check ASCII before case folding, which can turn a non-ASCII character into an allowed letter.
  return /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(server) ? server.toLowerCase() : null;
}

type Channel = { id: string; label: string; detail: string };
export type ChannelAlert = Channel & { kind: "hooks" | "service" | "schedule" | "mcp"; severity: "error" | "warn" };
export type ActiveChannel = Channel & { kind: "mcp" | "connector" | "service"; count: number };
export type ChannelPriorities = { alerts: ChannelAlert[]; active: ActiveChannel[]; healthyIdleCount: number; warningCount: number };

/** Shared by the board and dialog. Keep source order within each severity and use
 * status codes for detail so both screens can translate the same entries. */
export function prioritizeChannels({ channels, warnings, schedule, services, activeAgents }: {
  channels: ChannelsStatus;
  warnings: Warnings;
  schedule: Schedule;
  services: readonly ServiceView[];
  activeAgents?: ReadonlySet<string>;
}): ChannelPriorities {
  const alerts: ChannelAlert[] = [];
  const active: ActiveChannel[] = [];
  let healthyIdleCount = 0;

  if (warnings.hooks) {
    const detail = warnings.hooks.code;
    alerts.push({ kind: "hooks", id: "hooks", label: "Hooks", detail, severity: detail === "hooks-not-delivered" ? "error" : "warn" });
  }
  for (const { agent, state } of services) {
    if (state !== "running") alerts.push({ kind: "service", id: agent, label: agent, detail: state, severity: state === "stopped" ? "error" : "warn" });
  }
  for (const { agent, outcome } of schedule.sources) {
    if (outcome === "unreadable" || outcome === "unsupported") {
      alerts.push({ kind: "schedule", id: agent, label: agent, detail: outcome, severity: "warn" });
    } else if (outcome !== "absent") healthyIdleCount++;
  }
  // Count healthy watchers by source, not once per task. A task with both signals gets one alert.
  for (const task of schedule.tasks) {
    const failed = task.native_status === "error" || ["failed", "error", "delivery_failed"].includes(task.last_status ?? "");
    if (failed || task.missed !== null) {
      alerts.push({ kind: "schedule", id: task.key, label: task.name ?? task.agent,
        detail: failed ? "failed" : "missed", severity: failed ? "error" : "warn" });
    }
  }
  for (const { server, failure_count, last_failed_at, last_succeeded_at, active_sessions } of channels.mcp_servers) {
    const recovered = last_succeeded_at != null && last_failed_at !== null && toMs(last_succeeded_at) > toMs(last_failed_at);
    if (failure_count > 0 && !recovered) {
      alerts.push({ kind: "mcp", id: server, label: server, detail: "failed", severity: "error" });
    } else if (active_sessions > 0) {
      active.push({ kind: "mcp", id: server, label: server, count: active_sessions, detail: "active" });
    } else healthyIdleCount++;
  }
  for (const { agent, id, name } of channels.connectors) {
    if (activeAgents?.has(agent)) active.push({ kind: "connector", id, label: name, count: 1, detail: agent });
    else healthyIdleCount++;
  }
  for (const { agent, state } of services) {
    if (state === "running") active.push({ kind: "service", id: agent, label: agent, count: 1, detail: state });
  }
  alerts.sort((a, b) => Number(a.severity === "warn") - Number(b.severity === "warn"));
  return { alerts, active, healthyIdleCount, warningCount: alerts.length };
}
