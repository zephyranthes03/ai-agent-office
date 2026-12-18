// What the page knows and what follows from it: the sessions, lists and settings the daemon's stream
// sent, the office worked out from them, who sits where and who is on the way home. Nothing here
// touches the document: app.ts hands it the stream's events and shows what it holds.
import type { StandardEvent, SessionBrief } from "@agent-office/core";
import type { Settings } from "./client.ts";
import { DEFAULT_NEEDS_MARKER } from "./format.ts";
import { DEFAULT_WANDER_AFTER_S } from "./life.ts";
import { DEFAULT_BENCH_BEFORE_S, DEFAULT_CAST, DEFAULT_REST_AFTER_S, NO_ATTENTION, NO_SCHEDULE, officeOf } from "./model.ts";
import type { Attention, Notes, Office, Schedule, SessionView } from "./model.ts";
import { allocateSeats } from "./seats.ts";
import type { Seated, Seating } from "./seats.ts";
import { withSettings } from "./settings.ts";
import type { SceneChoices } from "./settings.ts";

export type OfficeStore = {
  /** A connection's full list of sessions: the ones the daemon no longer has are let go. */
  setSessions: (list: readonly StandardEvent[]) => void;
  setSession: (event: StandardEvent) => void;
  dismissBriefs: (id: string, removed: readonly SessionBrief[]) => void;
  setAttention: (list: Attention) => void;
  setSchedule: (list: Schedule) => void;
  setNotes: (list: Notes) => void;
  /** The owner's settings, as far as they choose how the office looks (settings.ts). */
  setSettings: (settings: Settings) => void;
  /** When the lounge is folded, leavers use the indoor door. */
  setShowWaiting: (shown: boolean) => void;
  /** Works out the office, who is on the way home and everyone's seat from what is known, at `nowMs`. */
  derive: (nowMs: number, focus?: { hoverId: string | null; selectedId: string | null }) => void;
  /** Colleagues that walked out of the front door: they are no longer on the way home. Whether any of them was. */
  left: (ids: Iterable<string>) => boolean;
  /** Put everyone in place at once after a connection's lists or a privacy change, until drawn. */
  instant: () => boolean;
  drawn: () => void;
  /** Whether the daemon listed this session. */
  has: (id: string) => boolean;
  office: () => Office;
  seating: () => Seating;
  /**
   * Sessions on their way home (gone away after a long rest, sent home, ended): kept in the scene,
   * with the last the daemon said about them, until they have walked out of the visible door.
   */
  departing: () => ReadonlyMap<string, SessionView>;
  attention: () => Attention;
  /** The scheduled tasks the agents' schedulers plan. */
  schedule: () => Schedule;
  notes: () => Notes;
  choices: () => SceneChoices;
  showWaiting: () => boolean;
};

export function createOfficeStore({ showWaiting: waitingShown }: { showWaiting: boolean }): OfficeStore {
  const sessions = new Map<string, StandardEvent>();
  const order: string[] = [];
  let attention: Attention = NO_ATTENTION;
  let notes: Notes = {};
  let schedule: Schedule = NO_SCHEDULE;
  let awaitingSchedule = false;
  let choices: SceneChoices = { wanderAfterS: DEFAULT_WANDER_AFTER_S, cast: DEFAULT_CAST, benchBeforeS: DEFAULT_BENCH_BEFORE_S, restAfterS: DEFAULT_REST_AFTER_S, labelsShow: "needs-you", needsMarker: DEFAULT_NEEDS_MARKER, needsYouGlow: true };
  let office: Office = officeOf(sessions, order, attention);
  let seating: Seating = allocateSeats(new Map(), []);
  const departing = new Map<string, SessionView>();
  let showWaiting = waitingShown;
  let screenShare = false;
  let agentNames: Settings["agent_names"];
  let privacyChanged = false;
  let settle = false;
  let settling = false;

  function remember(event: StandardEvent): void {
    if (!sessions.has(event.session) && !order.includes(event.session)) order.push(event.session);
    sessions.set(event.session, event);
  }

  return {
    setSessions(list) {
      const ids = new Set(list.map((event) => event.session));
      for (const id of [...sessions.keys()]) if (!ids.has(id)) sessions.delete(id);
      for (let i = order.length - 1; i >= 0; i--) if (!ids.has(order[i]!)) order.splice(i, 1);
      for (const event of list) remember(event);
      awaitingSchedule = true;
      settle = true;
      settling = true;
    },
    setSession: remember,
    dismissBriefs(id, removed) {
      // The stream may have delivered a newer stack (even a new edit of the same id)
      // before the HTTP acknowledgement. Only remove objects from the original stack.
      const event = sessions.get(id);
      if (!event?.briefs || screenShare) return;
      const briefs = event.briefs.filter(brief => !removed.includes(brief));
      if (briefs.length !== event.briefs.length) remember({ ...event, briefs });
    },
    setAttention(list) {
      attention = list;
      // The first list after a full session list completes the picture: nobody walks to a seat they already had.
      if (settling) {
        settle = true;
        settling = false;
      }
    },
    setSchedule(list) {
      schedule = list;
      awaitingSchedule = false;
    },
    setNotes(list) {
      notes = list;
    },
    setSettings(settings) {
      const sharing = settings.screen_share_mode === true;
      // PATCH can finish before the stream replaces its lists. Do not retain an
      // excerpt until the next event, or reveal it again on a later opt-in.
      if (sharing || settings.show_briefs === false) {
        for (const event of sessions.values()) {
          if (!event.briefs?.length) continue;
          const briefs = sharing ? [] : event.briefs.filter(brief => brief.source === "explicit");
          if (briefs.length !== event.briefs.length) remember({ ...event, briefs });
        }
      }
      if (sharing !== screenShare) {
        screenShare = sharing;
        departing.clear();
        // The viewer sends settings before the new schedule. Drop the previous bench list
        // if the replacement has not arrived yet, even when the stream is split across draws.
        if (awaitingSchedule) schedule = NO_SCHEDULE;
        privacyChanged = true;
        settle = true;
      }
      agentNames = sharing ? undefined : settings.agent_names;
      choices = withSettings(choices, settings);
    },
    setShowWaiting(shown) {
      showWaiting = shown;
    },
    derive(nowMs, focus) {
      const before = office;
      office = officeOf(sessions, order, attention, notes, choices.cast, schedule, choices.benchBeforeS, nowMs, choices.restAfterS, agentNames, showWaiting);
      // A session that was in the office and no longer is (away, ended, or gone from the list) walks
      // home through the visible door; one back in the office (its next turn) is simply back.
      const inOffice = new Set(office.inOffice.map((view) => view.id));
      // A privacy change replaces the whole cast, including task keys. No previous view can
      // walk out under its old name, even if motion is paused or the session is no longer listed.
      if (!privacyChanged) {
        for (const view of before.inOffice) if (!inOffice.has(view.id)) departing.set(view.id, view);
      }
      privacyChanged = false;
      for (const view of office.all) {
        if (!departing.has(view.id)) continue;
        if (inOffice.has(view.id) || view.internal !== null) departing.delete(view.id);
        else departing.set(view.id, view);
      }
      // A departure starts at the last rendered position and consumes no seat.
      const people: Seated[] = office.inOffice.map(({ id, seat, watched, event, task }) => ({
        id, need: seat, watched, agent: event.agent, origin: event.origin, parent: event.parent, child_type: event.child_type ?? null,
        project: event.project, cwd: event.cwd, task_name: task?.name ?? null, title: event.title ?? null,
      }));
      const previous = seating;
      seating = allocateSeats(previous.seats, people, { ...focus, spaces: choices.spaces, screenShare, nowMs, tidy: previous.tidy });
      // Several snapshots may land between paints. Keep the cause of an
      // unpainted move only as long as its destination is unchanged.
      for (const [id, reason] of previous.walkReason)
        if (previous.seats.get(id) === seating.seats.get(id)) seating.walkReason.set(id, reason);
    },
    left(ids) {
      let left = false;
      for (const id of ids) left = departing.delete(id) || left;
      return left;
    },
    instant: () => settle,
    drawn() {
      settle = false;
      seating.walkReason.clear();
    },
    has: (id) => sessions.has(id),
    office: () => office,
    seating: () => seating,
    departing: () => departing,
    attention: () => attention,
    schedule: () => schedule,
    notes: () => notes,
    choices: () => choices,
    showWaiting: () => showWaiting,
  };
}
