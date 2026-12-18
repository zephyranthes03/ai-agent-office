// Display metadata lives outside the reducer and the persisted snapshot. Every
// list and incremental session event passes through the same privacy checks.
import { toEvent } from "@agent-office/core";
import type { Snapshot, StandardEvent } from "@agent-office/core";
import type { SessionBriefs } from "./briefs.ts";
import type { DaemonConfig } from "./config.ts";
import type { DecisionQueue } from "./decisions.ts";
import type { SessionInfo } from "./store.ts";

export class SessionScreen {
  /** The titles the agents' own apps show, read from their files; kept in memory only. */
  private readonly titles = new Map<string, string>();
  /** Sessions a scheduler's run opened (schedule.ts, by exact thread id): shown as scheduled, named for the task; memory only. */
  private readonly scheduled = new Map<string, string | null>();

  /** A session as the screens see it: its snapshot with its working folder, where it runs and its title (not in screen-share mode); a scheduler's run is scheduled, named for its task. */
  eventOf(snapshot: Snapshot, info: SessionInfo | undefined, briefs: SessionBriefs, config: Pick<DaemonConfig, "notify" | "showBriefs">,
    decisions: DecisionQueue, canReply: boolean): StandardEvent {
    const scheduled = this.scheduled.has(snapshot.session);
    const hide = config.notify.screenShare;
    const title = hide ? null : (this.scheduled.get(snapshot.session) ?? this.titles.get(snapshot.session) ?? null);
    // Never decorate the explicit store's cached objects or put replies in a snapshot.
    const stack = hide ? [] : briefs.list(snapshot, config.showBriefs === true).map(brief => {
      if (brief.source !== "explicit") return brief;
      const decided = decisions.get(snapshot.session, brief.id);
      if (!decided && (canReply || !brief.choices)) return brief;
      const visible = { ...brief };
      if (!canReply) delete visible.choices;
      if (decided) visible.decided = decided;
      return visible;
    });
    const event = toEvent(snapshot, {
      briefs: stack, project: hide ? null : info?.project ?? null,
      cwd: hide ? null : (info?.cwd ?? null), launcher: info?.launcher ?? null, title, origin: scheduled ? "scheduled" : null });
    if (!hide) return event;
    const { waiting_on, delegations } = event;
    return {
      ...event, detail: null,
      waiting_on: waiting_on === null ? null : { reason: waiting_on.reason, target: null },
      ...(delegations && { delegations: { ...delegations, open: delegations.open.map(({ since }) => ({ since, target: null, initiation: null })) } }),
    };
  }

  setTitle(id: string, title: string): boolean {
    if (this.titles.get(id) === title) return false;
    this.titles.set(id, title);
    return true;
  }

  setScheduled(links: ReadonlyMap<string, string | null>): Set<string> {
    const changed = new Set<string>();
    for (const [id, name] of links) {
      if (this.scheduled.has(id) && this.scheduled.get(id) === name) continue;
      this.scheduled.set(id, name);
      changed.add(id);
    }
    for (const id of [...this.scheduled.keys()]) {
      if (links.has(id)) continue;
      this.scheduled.delete(id);
      changed.add(id);
    }
    return changed;
  }

  forget(id: string): void {
    this.titles.delete(id);
    this.scheduled.delete(id);
  }
}
