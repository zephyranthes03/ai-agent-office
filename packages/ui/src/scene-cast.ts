// Reconcile the session roster, then advance its visits, travel and routines for one frame.
import type { State } from "@agent-office/core";
import { createColleagueMotion, distance, DOOR_S, workDirection } from "./colleague-motion.ts";
import type { Colleague, Place, Places, SceneActor } from "./colleague-motion.ts";
import { createActivityDirector } from "./life.ts";
import { neutralPose } from "./motion.ts";
import { makePath } from "./paths.ts";
import { sampleRoutine } from "./routines.ts";
import type { RoutineContext } from "./routines.ts";
import { seedUnit } from "./seed.ts";
import { roomOfSeat, seatById } from "./space.ts";
import type { Seat } from "./space.ts";

/** States in which a colleague rests: it never sits at a desk. */
const RESTING: readonly State[] = ["idle", "done", "paused"];
const FADE_PER_S = 1.5;
/** A colleague going home sits on a bench this long before it leaves. */
const DEPARTURE_REST_S = 2.4;
/** How far down a colleague sits on arriving at a seat: fully on a cushion or a bench, on a chair at a desk. */
export const seatSit = (seat: Seat) => (seat.kind === "desk" ? 0.55 : 1);
const WAITING_ACTIVITY = { mode: "rest" as const, canMove: false, needsHelp: false, elapsed: 0 };
/** Phases a held colleague may still finish: they turn or sit in place and never move it away. */
const IN_PLACE: readonly string[] = ["stand", "align-stand", "turn-settle", "turn", "settle", "sip-settle", "sip", "stop-settle", "portal", "exit"];

type CastStep = {
  wantedCast: readonly SceneActor[];
  wanted: ReadonlySet<string>;
  held: ReadonlySet<string>;
  level: number;
  spots: Places;
  dt: number;
  step: number;
  elapsedDt: number;
  still: boolean;
  instant: boolean;
  wanderAfterS: number;
};

export function createSceneCast(shownRows: () => number) {
  const director = createActivityDirector();
  const colleagues = new Map<string, Colleague>();
  let finished = new Set<string>();
  const { homeOf, deskPlace, benchPlace, basePhase, resetRoutine, clearPlan, finish, startTravel, face, alignWork, enterRoutine, plannerOf, doorPlace, pathFor, advancePortal, planExit, advance, standingSpot } = createColleagueMotion({ colleagues, finished: () => finished, shownRows });

  function heldFor(wantedCast: readonly SceneActor[], hoverId: string | null, selectedId: string | null) {
    // The colleague under the pointer, and the one whose card is open, hold still.
    // A colleague going to its desk to work, or a resting one getting up from a desk, keeps moving:
    // desks hold only work, so neither stops at or near one.
    const mustMove = (id: string): boolean => {
      const c = colleagues.get(id);
      const actor = wantedCast.find((a) => a.id === id);
      if (c === undefined || actor === undefined) return false;
      const seat = seatById(actor.seat);
      if (seat?.kind === "desk" && RESTING.includes(actor.state) && distance(c, seat) < 12) c.leaving = true;
      return c.intent === "return-work" || c.leaving;
    };
    return new Set([hoverId, selectedId].filter((id): id is string => id !== null && !mustMove(id)));
  }

  function advanceCast({ wantedCast, wanted, held, level, spots, dt, step, elapsedDt, still, instant, wanderAfterS }: CastStep) {
    const gone: string[] = [];
    const status = director.update({ dt: step, elapsedDt, actors: wantedCast.filter((actor) => actor.waiting === undefined).map(({ id, state, lifecycle, elapsed, seat }) => ({ id, state, lifecycle, atDesk: seatById(seat)?.kind === "desk", ...(elapsed === undefined ? {} : { elapsed }) })), frozenIds: [...held], paused: still, completed: [...finished], wanderAfterS });
    finished = new Set();

    for (const actor of wantedCast) {
      const home = seatById(actor.seat);
      if (home === undefined) throw new Error(`Missing seat ${actor.seat} for ${actor.id}`);
      // A waiting colleague has no agenda: it keeps its bench, like a resting one that may not move.
      const activity = status.byId.get(actor.id) ?? WAITING_ACTIVITY;
      let c = colleagues.get(actor.id);
      const fresh = c === undefined;
      if (c === undefined) {
        c = { id: actor.id, data: actor, room: roomOfSeat(home), x: home.x, y: home.y, time: 0, phase: "rest", phaseTime: 0, sit: seatSit(home), fromSit: 0, targetSit: 0, support: home.support ?? null, seatRecovery: null, direction: home.kind === "desk" ? workDirection(home) : 1, toDirection: 1, turn: 0, speed: 0, visible: still ? 1 : 0, homeSeat: actor.seat, rawState: actor.state, lifecycle: actor.lifecycle, waitingPhase: actor.waiting ?? null, mode: activity.mode, needsHelp: activity.needsHelp, raise: still && activity.needsHelp ? 1 : 0, path: null, intent: null, portal: null, departure: null, leaving: false, target: null, spot: null, action: null, afterTurn: null, peerId: null, dwell: 0, visits: 0, queueTime: 0, travelTime: 0, pathDistance: 0, gaitDistance: 0, tangent: { x: 1, y: 0 }, contacts: {}, fromPose: null, lastPose: null, routine: null, routineFrame: null, routineAge: 0, routineVisit: 0, previousRoutine: null, heldProp: null, sipUsed: false, sipBrakeTime: null, resumeTime: null, stop: null, boutFrom: 0, boutSteps: 0, stops: 0, habitUsed: false, release: null, fatigue: 0, cloud: 0 };
        c.phase = basePhase(c);
        colleagues.set(actor.id, c);
      }
      const changed = c.rawState !== actor.state || c.lifecycle !== actor.lifecycle || c.homeSeat !== actor.seat || c.waitingPhase !== (actor.waiting ?? null);
      // A new species (chosen on the card) fades in where the old one was.
      if (c.data.species !== actor.species && !still) c.visible = 0;
      c.data = actor;
      c.homeSeat = actor.seat;
      c.rawState = actor.state;
      c.lifecycle = actor.lifecycle;
      c.waitingPhase = actor.waiting ?? null;
      c.mode = activity.mode;
      c.needsHelp = activity.needsHelp;
      const atWork = c.mode === "work" || c.mode === "dependency-wait";
      // A resting colleague whose seat is a desk (the rest seats are full) never starts there.
      const standing = !atWork && c.waitingPhase === null && RESTING.includes(actor.state) && home.kind === "desk" && (instant || fresh) ? standingSpot(c, spots) : null;
      if (instant || standing !== null) {
        // Settling after (re)connecting: everyone is simply at their seat, or standing in the room.
        clearPlan(c);
        c.portal = null;
        c.departure = null;
        c.phase = basePhase(c);
        c.seatRecovery = null;
        c.heldProp = null;
        c.room = roomOfSeat(home);
        c.x = standing?.x ?? home.x;
        c.y = standing?.y ?? home.y;
        c.sit = standing !== null ? 0 : seatSit(home);
        c.support = standing === null ? (home.support ?? null) : null;
        if (standing === null) c.direction = home.kind === "desk" ? workDirection(home) : home.kind === "wait" ? 1 : c.direction;
      } else if (changed) {
        clearPlan(c);
        c.leaving = false;
        if (atWork || c.mode === "unknown" || actor.state === "error") c.heldProp = null;
        if (atWork && c.portal === null) {
          if (c.room !== "work" || distance(c, home) > 10) startTravel(c, pathFor(c, deskPlace(home), level, "return-work"), "return-work");
          else if (c.direction !== workDirection(home) || Math.abs(c.sit - 0.55) > 0.01) alignWork(c);
          else c.phase = basePhase(c);
        }
      }
      // Given a bench (only opened, or on its way home) a colleague walks there from wherever it is,
      // through the door when it is in the office, and sits facing the front. One going home sits a
      // moment, then walks out of the front door.
      if (home.kind === "wait" && c.waitingPhase !== null && c.departure === null && c.portal === null && c.path === null && c.phase !== "settle" && c.phase !== "stand" && c.phase !== "turn" && c.phase !== "turn-settle" && (c.room !== "waiting" || distance(c, home) > 0.5)) {
        if (still) {
          clearPlan(c);
          c.room = "waiting";
          c.x = home.x;
          c.y = home.y;
          c.sit = 1;
          c.support = home.support ?? null;
          c.direction = 1;
        } else startTravel(c, pathFor(c, benchPlace(home), level, "return-wait"), "return-wait");
      }
      if (home.kind === "wait" && c.waitingPhase === "departure" && c.room === "waiting" && c.departure === null && c.portal === null && c.path === null && c.phase === "rest" && c.sit >= 0.999 && distance(c, home) < 0.5) c.departure = { stage: "wait", age: 0 };
      if (c.departure?.stage === "wait") {
        c.departure.age += step;
        if (c.departure.age >= DEPARTURE_REST_S && !held.has(c.id)) planExit(c, level);
      }
    }
    for (const id of status.released) {
      const c = colleagues.get(id);
      if (c?.action) clearPlan(c);
    }
    for (const c of [...colleagues.values()])
      if (!wanted.has(c.id) || c.mode === "departed" || c.departure?.stage === "gone") {
        resetRoutine(c);
        c.heldProp = null;
        c.visible = still || c.departure?.stage === "gone" ? 0 : Math.max(0, c.visible - dt * FADE_PER_S);
        if (c.visible === 0 && (!wanted.has(c.id) || c.departure?.stage !== "gone")) colleagues.delete(c.id);
      } else c.visible = still ? 1 : Math.min(1, c.visible + dt * FADE_PER_S);

    const active = () => [...colleagues.values()].filter((c) => wanted.has(c.id) && status.assignments.has(c.id) && !finished.has(c.id) && c.portal === null && c.departure === null);
    const currentSpots = new Map([...spots.rest, ...spots.window, ...spots.wander, ...spots.groups.flatMap((g) => g.points)].map((p) => [p.id, p]));
    // Where a paw rests follows the window as the canvas changes its size; the spot before it does not move.
    const sillOf = (place: Place | null) => (place === null ? null : (currentSpots.get(place.id)?.sill ?? place.sill ?? null));
    const cleanPairs = () => {
      for (const c of colleagues.values())
        if (c.peerId !== null) {
          const peer = colleagues.get(c.peerId);
          if (!wanted.has(c.peerId) || !status.assignments.has(c.peerId) || finished.has(c.peerId) || peer?.peerId !== c.id || peer.action !== "chat") finish(c);
        }
    };
    cleanPairs();
    // A place is taken when someone is heading there, standing there, or it is their own rest seat.
    const blocked = (spot: Place, except: Set<string>) => [...colleagues.values()].some((other) => wanted.has(other.id) && !except.has(other.id) && ((other.target !== null && other.target.room === spot.room && distance(spot, other.target) < 125) || (other.path === null && other.room === spot.room && distance(spot, other) < 100) || (homeOf(other).kind !== "desk" && other.homeSeat === spot.id)));
    const assign = (c: Colleague, target: Place) => {
      c.target = target;
      c.dwell = (c.action === "rest" ? 10 : c.action === "chat" ? 8 : 5) + seedUnit(c.id, `dwell:${c.visits}`) * 5;
      c.queueTime = 0;
      if (c.room !== target.room || distance(c, target) >= 0.5) {
        startTravel(c, pathFor(c, target, level, "activity"), "activity");
        return;
      }
      // Already there (its own rest seat again): it settles from where it is, never standing up first.
      resetRoutine(c);
      c.seatRecovery = null;
      c.path = null;
      c.intent = "activity";
      c.fromPose = c.lastPose ?? neutralPose();
      c.fromSit = c.sit;
      c.targetSit = c.action === "rest" ? 1 : 0;
      c.phase = "settle";
      c.phaseTime = 0;
      c.contacts = {};
    };
    for (const c of active()) {
      if (c.action === null) {
        const assignment = status.assignments.get(c.id)!;
        c.action = assignment.kind;
        c.visits = assignment.visit;
        c.queueTime = 0;
      }
      c.queueTime += held.has(c.id) ? 0 : step;
      if (c.target !== null && (!currentSpots.has(c.target.id) || distance(c.target, currentSpots.get(c.target.id)!) > 0.01 || blocked(c.target, new Set([c.id, ...(c.peerId === null ? [] : [c.peerId])])))) {
        if (c.peerId !== null) {
          finish(c);
          continue;
        }
        c.path = null;
        c.target = null;
        c.phase = basePhase(c);
        c.contacts = {};
      }
    }
    const candidates = active().filter((c) => c.target === null && !held.has(c.id));
    for (const c of candidates) {
      if (c.target !== null || finished.has(c.id)) continue;
      if (c.action === "chat") {
        // A conversation needs a free pair of spots and a second colleague who also wants to chat.
        const peer = candidates.find((other) => other !== c && other.target === null && !finished.has(other.id) && other.action === "chat");
        if (peer !== undefined) {
          const except = new Set([c.id, peer.id]);
          const group = [...spots.groups].sort((a, b) => distance(c, a.points[0]) + distance(peer, a.points[1]) - distance(c, b.points[0]) - distance(peer, b.points[1])).find((g) => g.points.every((p) => !blocked(p, except)));
          if (group !== undefined) {
            c.peerId = peer.id;
            peer.peerId = c.id;
            assign(c, group.points[0]);
            assign(peer, group.points[1]);
            continue;
          }
        }
        if (c.queueTime < 2.5) continue;
        c.action = "wander";
      }
      const choices = c.action === "rest" ? spots.rest : c.action === "window" ? spots.window : spots.wander;
      const available = choices.filter((p) => !blocked(p, new Set([c.id]))).sort((a, b) => distance(c, a) - distance(c, b));
      const target = c.action === "wander" ? (available.find((p) => distance(c, p) > 140) ?? available[0]) : available[0];
      if (target !== undefined) assign(c, target);
      else if (c.action !== "wander") {
        c.action = "wander";
        c.queueTime = 0;
      }
    }
    // A room change moves the aisle too, even when the destination stays.
    for (const c of colleagues.values())
      if (wanted.has(c.id) && c.path !== null && c.path.level !== level && c.room === "work") {
        const home = homeOf(c);
        const target = c.portal !== null ? doorPlace("work", "south", level) : c.intent === "return-work" ? deskPlace(home) : c.target;
        if (target !== null) {
          const portal = c.portal;
          startTravel(c, { ...(plannerOf("work", level).route(c, target) ?? makePath([c, target])), level }, c.intent);
          c.portal = portal;
        }
      }
    for (const c of colleagues.values())
      if (wanted.has(c.id) && c.mode !== "departed") {
        // A held colleague keeps its gestures and may finish turning or sitting where it is; it
        // only does not move away.
        c.time += step;
        if (c.routine !== null) c.routineAge += step;
        if (step > 0 && (!held.has(c.id) || IN_PLACE.includes(c.phase) || c.seatRecovery !== null)) advance(c, step);
        if (step > 0 && c.portal !== null && c.portal.stage !== "approach") advancePortal(c, step, level);
        if (step > 0 && c.departure?.stage === "out") {
          c.departure.age += step;
          if (c.departure.age >= DOOR_S) {
            c.departure = { stage: "gone", age: 0 };
            c.phase = "gone";
            resetRoutine(c);
            gone.push(c.id);
          }
        }
      }
    cleanPairs();
    for (const c of active())
      if (c.peerId !== null) {
        const peer = colleagues.get(c.peerId)!;
        if (c.phase === "meeting" && peer.phase === "meeting") {
          face(c, c.x < peer.x ? 1 : -1, "meeting-ready");
          face(peer, peer.x < c.x ? 1 : -1, "meeting-ready");
        }
        if (c.phase === "meeting-ready" && peer.phase === "meeting-ready") {
          c.phase = "chat";
          peer.phase = "chat";
          c.phaseTime = 0;
          peer.phaseTime = 0;
        }
      }
    // Routines start only once a colleague has arrived, faced its place and sat down, and end with
    // the place: at the laptop, a rest seat or a bench, the window, a conversation both have joined, a stop.
    for (const c of colleagues.values()) {
      if (!wanted.has(c.id) || c.mode === "departed") continue;
      const home = homeOf(c);
      const peer = c.peerId === null ? undefined : colleagues.get(c.peerId);
      const onBench = home.kind === "wait" && c.waitingPhase !== null && c.room === "waiting" && c.departure === null;
      // In a long turn the work routines are the tired ones. A session with no signal takes none, even
      // on a bench (where the waiting room seats it as resting): it only stares far off.
      const context: RoutineContext | null =
        c.data.state === "unknown" ? null : c.phase === "work" && distance(c, home) < 0.5 ? (c.data.long === true ? "work-tired" : "work") : c.phase === "rest" && c.sit > 0.7 && (c.spot?.kind === "rest" || home.kind === "rest" || onBench) ? "rest" : c.phase === "window" ? "window" : c.phase === "chat" && peer?.phase === "chat" ? "chat" : c.phase === "sip" || (c.phase === "stop" && c.stop?.stage === "habit") ? "stroll-stop" : null;
      if (context === null) {
        resetRoutine(c);
        continue;
      }
      if (c.routine !== null && c.routine.context !== context) resetRoutine(c);
      if (c.routine !== null && c.routineAge >= c.routine.duration && context !== "stroll-stop") resetRoutine(c);
      // Settled on its own rest seat or bench, a colleague moves in place there without any visit dwell;
      // leaving the seat still waits for scene.wander_after_s.
      const atOwnRestSeat = context === "rest" && c.target === null && (home.kind === "rest" || onBench) && distance(c, home) < 0.5;
      if (c.routine === null && context !== "stroll-stop" && (context === "work" || context === "work-tired" || atOwnRestSeat || c.phaseTime < c.dwell)) enterRoutine(c, context);
      const speaking = context === "chat" && peer !== undefined && Math.floor(c.phaseTime / 2) % 2 === (c.id < peer.id ? 0 : 1);
      c.routineFrame = c.routine === null ? null : sampleRoutine({ kind: c.routine.kind, seed: c.routine.seed, age: c.routineAge, speaking, species: c.data.species });
    }
    return { gone, sillOf };
  }

  return { colleagues, homeOf, heldFor, advanceCast };
}
