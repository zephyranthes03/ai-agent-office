// Only the short, visible summaries cross into the scene. Keep the stream's
// inventory and the local actions in the dialogs, outside the animation loop.
import type { ChannelsStatus, Schedule, ServiceView, Warnings } from "@agent-office/core";
import { prioritizeChannels } from "../../core/src/mcp-servers.ts";
import { createConnectorsPanel } from "./connectors-panel.ts";
import { el } from "./dom.ts";
import { clock } from "./format.ts";
import { t } from "./i18n/index.ts";
import { vipQueue } from "./lists.ts";
import type { Office } from "./model.ts";
import { scheduleRows, serviceSlot } from "./schedule-panel.ts";
import type { QuotaConsole } from "./usage.ts";

export type WallLive = {
  office: Office; channels: ChannelsStatus; warnings: Warnings | null; services: ServiceView[];
  schedule: Schedule; quota: QuotaConsole | null; now: number;
};
export type ChannelRow = { tone: "error" | "warn" | "active" | "idle"; label: string; count?: number };

const companionSlugs = new Set(["claude-duet", "dots", "muse"]);

// Settings may arrive ahead of the daemon's masked replacement snapshot.
function visibleChannels(channels: ChannelsStatus, sharing: boolean): ChannelsStatus {
  if (!sharing) return channels;
  return {
    mcp_servers: channels.mcp_servers.map((server, i) => ({ ...server, server: "mcp-" + (i + 1) })),
    connectors: channels.connectors.map((item, i) => ({
      ...item, name: "Connector " + (i + 1), agent: companionSlugs.has(item.agent) ? item.agent : "connector-" + (i + 1),
    })),
  };
}

export function wallStatus(data: WallLive, sharing: boolean) {
  const { office, services, schedule, now } = data;
  const channels = visibleChannels(data.channels, sharing);
  const active = new Set(office.inOffice.filter(view => !view.standIn).map(view => view.event.agent));
  const activeAgents = new Set(channels.connectors.flatMap((item, i) =>
    active.has(data.channels.connectors[i]!.agent) ? [item.agent] : []));
  const priority = prioritizeChannels({ channels, services, schedule, warnings: data.warnings ?? { hooks: null }, activeAgents });
  const rows: ChannelRow[] = [];
  for (const alert of priority.alerts.slice(0, 4)) {
    rows.push({ tone: alert.severity, label: sharing && alert.kind === "schedule" ? t().schedules.tasks : alert.label });
  }
  for (const item of priority.active.slice(0, 4 - rows.length)) {
    rows.push({ tone: "active", label: item.label, count: item.count });
  }
  if (priority.healthyIdleCount && rows.length < 4) rows.push({ tone: "idle", label: t().wall.idle(priority.healthyIdleCount) });
  const tasks = schedule.tasks.filter(task => task.status === "active");
  let next = Infinity;
  for (const task of tasks) {
    if (!task.next_run_at) continue;
    const at = Date.parse(task.next_run_at);
    if (at >= now && at < next) next = at;
  }
  return {
    vipCount: vipQueue(office, sharing).length,
    mcp: { rows, warningCount: priority.warningCount },
    schedule: { active: tasks.length, next: Number.isFinite(next) ? clock(new Date(next).toISOString()) : "—",
      warnings: priority.alerts.filter(alert => alert.kind === "schedule").length },
  };
}

export function renderScheduleDialog(body: HTMLElement, data: WallLive, sharing: boolean) {
  const words = t().schedules;
  const { sources, tasks } = scheduleRows(data.schedule, data.now, sharing);
  body.replaceChildren(el("h3", undefined, words.sources), ...sources,
    ...(!sources.length ? [el("p", "detail-note", words.empty)] : []),
    el("h3", undefined, words.tasks), el("p", "detail-note", tasks.length ? words.definitionsOnly : words.noTasks), ...tasks);
}

export function createMcpDetails(body: HTMLElement, renderServices: () => void) {
  const hooks = el("section"), servers = el("section"), services = el("section");
  const heading = el("h3"), section = el("section"), list = el("div", "wall-connectors"), status = el("p", "settings-status");
  status.setAttribute("role", "status");
  section.append(heading, list, status);
  const connectors = createConnectorsPanel({ section, list, status });
  connectors.hide();
  body.append(hooks, servers, section, services);
  const date = (iso: string) => new Date(iso).toLocaleString(t().locale, { dateStyle: "medium", timeStyle: "short" });
  let serviceKey = "";
  function render(data: WallLive, local: boolean, sharing: boolean) {
    const words = t().wall;
    const warning = data.warnings?.hooks;
    const message = !data.warnings ? t().unknown : !warning ? words.healthy :
      warning.code === "hooks-not-delivered" ? t().app.hooksNotDelivered : t().app.launcherMissing;
    hooks.replaceChildren(el("h3", undefined, words.hooks),
      el("p", warning ? "control-status is-failed" : "", message + (warning?.since ? " · " + date(warning.since) : "")));
    const channels = visibleChannels(data.channels, sharing);
    const rows = channels.mcp_servers.map(server => {
      const row = el("div", "channel-server");
      const last = server.last_failed_at ? " · " + words.lastFailure + " " + date(server.last_failed_at) : "";
      row.append(el("strong", undefined, server.server), el("span", undefined, words.activeSessions(server.active_sessions)),
        el("small", undefined, t().connectors.lastSeen(date(server.last_seen_at)) + " · " + words.failures(server.failure_count) + last));
      return row;
    });
    servers.replaceChildren(el("h3", undefined, words.servers), ...rows);
    if (!rows.length) servers.append(el("p", "detail-note", words.noServers));
    heading.textContent = t().page.settingsConnectors;
    connectors.sync(channels.connectors, !local || sharing);

    // Preserve the buttons and keyboard focus across unrelated stream events.
    const key = JSON.stringify([local, t().locale, data.services.map(s => [s.agent, local ? null : s.state])]);
    if (serviceKey !== key) {
      serviceKey = key;
      services.replaceChildren(el("h3", undefined, words.services));
      if (!data.services.length) services.append(el("p", "detail-note", words.noServices));
      for (const service of data.services) {
        services.append(el("strong", undefined, service.agent), local ? serviceSlot(service.agent)
          : el("p", undefined, t().controls.service.state[service.state]));
      }
    }
    if (local) renderServices();
  }
  function clear() {
    serviceKey = "";
    connectors.hide();
    for (const group of [hooks, servers, services]) group.replaceChildren();
  }
  return { render, clear, relabel: connectors.relabel };
}
