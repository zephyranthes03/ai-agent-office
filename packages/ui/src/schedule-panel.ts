// Read-only inventory, including paused/far-off tasks and sources with no visible bench sitter.
import { byId, el } from "./dom.ts";
import { clockDay, scheduleManager, scheduleRule, scheduleStatus } from "./format.ts";
import { t } from "./i18n/index.ts";
import type { Schedule } from "./model.ts";

export function serviceSlot(agent: string) {
  const service = el("div", "schedule-service");
  service.dataset["agent"] = agent;
  service.hidden = true;
  return service;
}

export function scheduleRows(schedule: Schedule, now: number, sharing: boolean, includeServices = false) {
  const words = t().schedules;
  const sources = schedule.sources.flatMap(source => {
    const state = source.code === "no_native_scheduler" ? words.noNativeScheduler : words.sourceState[source.outcome];
    const row = el("p", "schedule-source", scheduleManager(source.agent) + " · " + state);
    row.dataset["agent"] = source.agent;
    row.dataset["outcome"] = source.outcome;
    return includeServices ? [row, serviceSlot(source.agent)] : [row];
  });
  const tasks = schedule.tasks.map(task => {
    const next = task.next_run_at === null ? words.nextUnknown : t().format.nextRun + " " + clockDay(task.next_run_at, now);
    const title = sharing ? null : task.name ?? (task.key.startsWith("task:") ? null : task.key);
    const parts = [title, scheduleManager(task.agent), scheduleStatus(task), scheduleRule(task), next];
    if (task.missed) parts.push(t().format.signals.schedule_missed + " " + clockDay(task.missed.at, now));
    if (task.unsure) parts.push(t().format.unsureRun + " " + clockDay(task.unsure.at, now), t().format.unsureReasons[task.unsure.reason] ?? task.unsure.reason);
    if (task.last_status) parts.push(words.runStates[task.last_status] ?? task.last_status);
    const row = el("p", "schedule-task", parts.filter(Boolean).join(" · "));
    if (!sharing) row.dataset["key"] = task.key;
    return row;
  });
  return { sources, tasks };
}

export function renderSchedulePanel(schedule: Schedule, now: number, sharing = false): void {
  const { sources, tasks } = scheduleRows(schedule, now, sharing, true);
  byId("schedule-status").hidden = schedule.sources.length === 0;
  byId("schedule-summary").textContent = `${t().schedules.title} · ${schedule.tasks.length}`;
  byId("schedule-sources").replaceChildren(...sources);
  byId("schedule-tasks").replaceChildren(el("p", "detail-note", t().schedules.definitionsOnly), ...tasks);
}
