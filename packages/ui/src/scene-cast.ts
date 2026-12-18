// Reconcile the session roster, then advance its visits, travel and routines for one frame.
import { clamp, createColleagueMotion, distance, DOOR_S, ease, heightOf, ROUTINE_RELEASE_S, workDirection } from "./colleague-motion.ts";
import type { Colleague, Place, Places, SceneActor } from "./colleague-motion.ts";
import { createActivityDirector } from "./life.ts";
import { neutralPose } from "./motion.ts";
import { sampleRoutine } from "./routines.ts";
import { createHandoffs } from "./scene-handoff.ts";
import type { RoutineContext } from "./routines.ts";
import { seedUnit } from "./seed.ts";
import type { Rigs } from "./rig.ts";
import { roomOfSeat, seatById, waitingRow } from "./space.ts";
import type { Geometry, Seat } from "./space.ts";

const FADE_PER_S = 1.5;
// Leave the same clearance as an aisle standing spot while a body turns off its chair.
const CHAIR_CLEARANCE = 100;
/** How far down a colleague sits on arriving at a seat: fully on a cushion or a bench, on a chair at a desk. */
export const seatSit = (seat: Seat) => (seat.kind === "desk" ? 0.55 : 1);
/** The chair still supporting this body, even if the allocator has already moved its home. */
export function physicalDesk(c: Colleague, seats: readonly Seat[]): Seat | undefined {
  if (c.room !== "work" || c.departure?.stage === "gone" || c.sit <= 0 || c.support !== null) return undefined;
  const home = seatById(c.homeSeat);
  return home?.kind === "desk" && distance(c, home) < .5 ? home
    : seats.find(seat => seat.kind === "desk" && distance(c, seat) < .5);
}
const restPlace = (seat: Seat): Place => ({ ...seat, room: "work", kind: "rest" });
const WAITING_ACTIVITY = { mode: "rest" as const, canMove: false, needsHelp: false, elapsed: 0 };
/** Phases a held colleague may still finish: they turn or sit in place and never move it away. */
const IN_PLACE: readonly string[] = ["stand", "align-stand", "turn-settle", "turn", "settle", "sip-settle", "sip", "stop-settle", "portal", "exit"];

type CastStep = {
  wantedCast: readonly SceneActor[];
  wanted: ReadonlySet<string>;
  held: ReadonlySet<string>;
  focused?: readonly (string | null)[];
  level: number;
  layout: Geometry;
  spots: Places;
  seats: readonly Seat[];
  dt: number;
  step: number;
  elapsedDt: number;
  still: boolean;
  instant: boolean;
  reduced: boolean;
  wanderAfterS: number;
  showWaiting?: boolean;
  brewSpot?: Rigs["brewSpot"];
  handoffMark?: Rigs["handoffMark"];
};

export function createSceneCast(shownRows: () => number) {
  const director = createActivityDirector();
  const colleagues = new Map<string, Colleague>();
  const reserved = new Map<string, { seat: Seat; colleague: Colleague }>();
  let finished = new Set<string>();
  let wasReduced = false;
  let live = false;
  const motion = createColleagueMotion({ colleagues, finished: () => finished, shownRows });
  const handoffs = createHandoffs(colleagues, motion);
  const { homeOf, deskPlace, benchPlace, basePhase, resetRoutine, clearPlan, finish, startTravel, face, alignWork, enterRoutine, doorPlace, pathFor, advancePortal, planExit, followDoor, advance, standingSpot } = motion;

  // A new assignment can change again while the previous chair is still blocked.
  // A wait or failure at the colleague's own desk should leave it in place.
  function holdsOtherDesk(c: Colleague, homeId: string): boolean {
    for (const { seat, colleague } of reserved.values())
      if (colleague === c && seat.id !== homeId && distance(c, seat) < CHAIR_CLEARANCE) return true;
    return false;
  }

  function heldFor(wantedCast: readonly SceneActor[], hoverId: string | null, selectedId: string | null) {
    // The colleague under the pointer, and the one whose card is open, hold still.
    // Journeys to work, to the exit and out of a reassigned chair cannot block a desk.
    const mustMove = (id: string): boolean => {
      const c = colleagues.get(id);
      const actor = wantedCast.find((a) => a.id === id);
      if (c === undefined || actor === undefined) return false;
      if (actor.waiting === "departure") return true;
      return c.intent === "return-work" || c.leaving || holdsOtherDesk(c, actor.seat);
    };
    return new Set([hoverId, selectedId].filter((id): id is string => id !== null && !mustMove(id)));
  }

  function advanceCast(frame: CastStep) {
    const { wantedCast, wanted, held, level, layout, spots, seats, dt, step, elapsedDt, still, instant, reduced, wanderAfterS, showWaiting = true, brewSpot } = frame;
    const gone: string[] = [];
    const arrivals = new Set<Colleague>(), completed: Colleague[] = [];
    const depart = (c: Colleague) => {
      c.departure = { stage: "gone", age: 0 };
      c.phase = "gone";
      resetRoutine(c);
      gone.push(c.id);
    };
    // Reserve before processing arrivals, independent of roster order. The
    // tool goes away at sit=0, but a turn can keep the body there for longer.
    if (instant || reduced) reserved.clear();
    else {
      for (const [id, { seat, colleague: c }] of reserved)
        if (colleagues.get(c.id) !== c || c.room !== "work" || distance(c, seat) >= CHAIR_CLEARANCE) reserved.delete(id);
      for (const c of colleagues.values()) {
        const chair = physicalDesk(c, seats);
        if (chair && reserved.get(chair.id)?.colleague !== c) reserved.set(chair.id, { seat: chair, colleague: c });
      }
    }
    const status = director.update({ dt: step, elapsedDt, actors: wantedCast.filter(actor => actor.waiting === undefined), frozenIds: [...held], paused: still, completed: [...finished], wanderAfterS });
    finished = new Set();

    for (const actor of wantedCast) {
      let c = colleagues.get(actor.id);
      // Folding removes the lounge camera. Bring visible returners to the
      // adjoining aisle instead of advancing an invisible walk in that room.
      const folded = !showWaiting && c?.room === "waiting";
      if (folded && c) {
        const aisle = doorPlace("work", layout);
        c.room = "work";
        c.x = aisle.x;
        c.y = aisle.y;
        c.support = null;
        c.sit = 0;
        c.portal = null;
        c.contacts = {};
        c.visible = 0;
      }
      if (actor.waiting === "departure") {
        // A never drawn session (e.g. a blank in a folded lounge) has no
        // visible origin. Do not invent a sitter to start a departure.
        if (!c) {
          gone.push(actor.id);
          continue;
        }
        if (reduced && c.departure?.stage !== "gone") depart(c);
        if (c.departure?.stage === "gone" || c.departure?.stage === "out") continue;
        if (c.departure === null) {
          clearPlan(c);
          c.data = actor;
          c.mode = "rest";
          c.rawState = actor.state;
          c.needsHelp = false;
          c.waitingPhase = "departure";
          planExit(c, frame, showWaiting);
        } else if (c.departure.lounge !== showWaiting) {
          planExit(c, frame, showWaiting);
        }
        continue;
      }
      const home = seatById(actor.seat);
      if (home === undefined) throw new Error(`Missing seat ${actor.seat} for ${actor.id}`);
      // Lounge visitors keep their own stool while sharing the machine.
      const activity = status.byId.get(actor.id) ?? WAITING_ACTIVITY;
      const atWork = activity.mode === "work" || activity.mode === "dependency-wait";
      const fresh = c === undefined;
      const entering = fresh && reserved.has(home.id);
      if (c === undefined) {
        c = { id: actor.id, data: actor, room: roomOfSeat(home), x: home.x, y: home.y, time: 0, phase: "rest", phaseTime: 0, sit: seatSit(home), fromSit: 0, targetSit: 0, support: home.support ?? null, seatRecovery: null, direction: home.direction ?? 1, toDirection: 1, turn: 0, speed: 0, visible: still ? 1 : 0, homeSeat: actor.seat, rawState: actor.state, lifecycle: actor.lifecycle, waitingPhase: actor.waiting ?? null, mode: activity.mode, needsHelp: activity.needsHelp, raise: still && activity.needsHelp ? 1 : 0, path: null, intent: null, handoff: null, portal: null, departure: null, leaving: false, target: null, spot: null, action: null, afterTurn: null, peerId: null, dwell: 0, visits: 0, queueTime: 0, travelTime: 0, pathDistance: 0, gaitDistance: 0, tangent: { x: 1, y: 0 }, contacts: {}, fromPose: null, lastPose: null, routine: null, routineFrame: null, routineAge: 0, routineVisit: 0, previousRoutine: null, heldProp: null, sipUsed: false, sipBrakeTime: null, resumeTime: null, stop: null, boutFrom: 0, boutSteps: 0, stops: 0, habitUsed: false, release: null, fatigue: 0, cloud: 0 };
        if (entering) {
          // Join from a free aisle instead of fading in on the outgoing body.
          // In a full aisle, retry on the next frame.
          const start = standingSpot(c, spots, true);
          if (!start || still) continue;
          c.x = start.x;
          c.y = start.y;
          c.sit = 0;
        }
        c.phase = basePhase(c);
        colleagues.set(actor.id, c);
      }
      // Capture edges before replacing the previous mode. A snapshot or a
      // frozen redraw consumes the event without queuing it for later.
      if (live && !still) {
        if (fresh) arrivals.add(c);
        else if (actor.parentId && !c.handoff && (c.mode === "work" || c.mode === "dependency-wait") && activity.mode === "rest") completed.push(c);
      }
      const movedDesk = home.kind === "desk" && c.homeSeat !== actor.seat;
      const continuingRest = c.mode === "rest" && activity.mode === "rest";
      const changed = entering || folded || (!continuingRest && c.rawState !== actor.state) || c.lifecycle !== actor.lifecycle || c.homeSeat !== actor.seat || c.waitingPhase !== (actor.waiting ?? null);
      const leavingChair = (changed || (c.leaving && c.path === null)) && holdsOtherDesk(c, home.id);
      const movingToRest = !atWork && c.leaving && c.intent === "return-rest" && c.homeSeat === actor.seat && (activity.mode === "rest" || leavingChair);
      // A new species (chosen on the card) fades in where the old one was.
      const newSpecies = c.data.species !== actor.species;
      if (newSpecies && !still) c.visible = 0;
      c.data = actor;
      c.homeSeat = actor.seat;
      c.rawState = actor.state;
      c.lifecycle = actor.lifecycle;
      c.waitingPhase = actor.waiting ?? null;
      c.mode = activity.mode;
      c.needsHelp = activity.needsHelp;
      // Reduced motion has no future animation tick. Reconcile once on entry
      // and on state changes, keeping a resting figure still on later redraws.
      const settle = instant || (reduced && (!wasReduced || changed || fresh));
      if (settle) {
        clearPlan(c);
        c.portal = null;
        c.departure = null;
        c.intent = null;
        c.leaving = false;
        c.spot = null;
        c.phase = basePhase(c);
        c.seatRecovery = null;
        c.heldProp = null;
        c.room = roomOfSeat(home);
        c.x = home.x;
        c.y = home.y;
        c.sit = seatSit(home);
        c.support = home.support ?? null;
        c.direction = home.direction ?? c.direction;
      } else if (newSpecies && c.handoff && !actor.waiting) {
        handoffs.leave(c, frame);
      } else if (changed && !movingToRest && (!c.handoff || actor.waiting)) {
        // A new signal can arrive even during the last fade at the door.
        c.departure = null;
        c.portal = null;
        clearPlan(c);
        c.leaving = leavingChair;
        if (atWork || c.mode === "unknown" || c.mode === "hold") c.heldProp = null;
        if (home.kind === "desk" && (atWork || movedDesk || entering || folded)) {
          if (c.room !== "work" || distance(c, home) > .5) {
            c.carryingTool = movedDesk && actor.walkReason === "tidy-walk";
            startTravel(c, pathFor(c, deskPlace(home), frame, "return-work"), "return-work");
          } else if (c.direction !== workDirection(home) || Math.abs(c.sit - .55) > .01) alignWork(c);
        } else if (home.kind === "rest" && (activity.mode === "rest" || leavingChair || folded || c.room !== "work")
          && (c.room !== "work" || distance(c, home) > .5)) {
          c.leaving = true;
          startTravel(c, pathFor(c, restPlace(home), frame, "return-rest"), "return-rest");
        } else if (home.kind === "wait" && (c.room !== "waiting" || distance(c, home) > .5)) {
          startTravel(c, pathFor(c, benchPlace(home), frame, "return-wait"), "return-wait");
        }
      }
      // A wait or error can interrupt a move before the old chair is clear.
      // Step into the aisle before holding position, retrying if it is full.
      if (!c.handoff && leavingChair && !atWork && home.kind === "desk" && !c.path && c.intent !== "return-work") {
        const aisle = standingSpot(c, spots);
        if (aisle) {
          c.target = aisle;
          startTravel(c, pathFor(c, aisle, frame, "return-rest"), "return-rest");
        }
      }
    }
    wasReduced = reduced;
    if (!still) live = true;
    else if (instant) live = false;
    handoffs.reconcile(frame, arrivals, completed);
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

    // The stool stays reserved while its sitter uses the shared machine.
    // Finish whole snack cycles, and let the longest-seated visitor go first.
    if (!still) {
      const visitors = [...colleagues.values()].filter(c => wanted.has(c.id) && c.waitingPhase === "arrival");
      const done = (c: Colleague) => c.routine !== null && c.routineAge + step >= c.routine.duration;
      const brewer = visitors.find(c => c.intent === "brew");
      if (brewer && brewer.phase === "loiter" && done(brewer)) {
        const target = benchPlace(homeOf(brewer));
        startTravel(brewer, pathFor(brewer, target, frame, "return-wait"), "return-wait");
      } else if (!brewer) {
        const next = visitors.filter(c => c.phase === "rest" && c.phaseTime >= 15 && c.routine?.context === "snack" && done(c) && !held.has(c.id))
          .sort((a, b) => b.phaseTime - a.phaseTime)[0];
        if (next) {
          const counter = waitingRow(0).furnishings.find(f => f.kind === "pantryCounter")!;
          const spout = counter.espressoSpout!, tray = counter.dripTray!, species = next.data.species;
          const mark = brewSpot?.(species, spout, tray, heightOf(species), -1) ?? { x: spout.x + 72, y: spout.y + 110 };
          const target: Place = { ...mark, kind: "pantry", id: "espresso", room: "waiting", wing: 0, direction: -1 };
          next.target = target;
          startTravel(next, pathFor(next, target, frame, "brew"), "brew");
        }
      }
    }

    const active = () => [...colleagues.values()].filter((c) => !still && !c.handoff && !c.carryingTool && !(c.leaving && c.intent === "return-rest") && !(c.intent === "return-work" && c.path !== null) && wanted.has(c.id) && status.assignments.has(c.id) && !finished.has(c.id) && c.portal === null && c.departure === null);
    const currentSpots = new Map([...spots.rest, ...spots.wander, ...spots.groups.flatMap((g) => g.points)].map((p) => [p.id, p]));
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
        startTravel(c, pathFor(c, target, frame, "activity"), "activity");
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
      const choices = c.action === "rest" ? spots.rest : spots.wander;
      const available = choices.filter((p) => !blocked(p, new Set([c.id]))).sort((a, b) => distance(c, a) - distance(c, b));
      const board = !c.needsHelp && !c.heldProp && available.find(p => p.kind === "board");
      const target = c.action === "wander" ? (board || available.find(p => p.kind === "wander" && distance(c, p) > 140) || available.find(p => p.kind === "wander")) : available[0];
      if (target !== undefined) assign(c, target);
      else if (c.action !== "wander") {
        c.action = "wander";
        c.queueTime = 0;
      }
    }
    // Replan local walks for changed obstacles. Door routes follow the moving
    // aisle instead, without restarting the stand-up or the walking clock.
    for (const c of colleagues.values())
      if (wanted.has(c.id) && c.path !== null && !c.path.aisle && c.path.level !== level && c.room === "work") {
        const home = homeOf(c);
        const target = c.intent === "return-work" ? deskPlace(home) : c.intent === "return-rest" && home.kind === "rest" ? restPlace(home) : c.target;
        if (target !== null) startTravel(c, pathFor(c, target, frame, c.intent), c.intent);
      }
    for (const c of colleagues.values())
      if (wanted.has(c.id) && c.mode !== "departed") {
        // A held colleague keeps its gestures and may finish turning or sitting where it is; it
        // only does not move away.
        c.time += step;
        if (c.routine !== null && !c.handoff) c.routineAge += step;
        if (c.release) {
          c.release.age += step;
          if (instant || reduced || c.release.age >= ROUTINE_RELEASE_S) c.release = null;
        }
        const desk = (c.intent === "return-work" || (c.intent === "return-rest" && c.target?.kind === "desk")) && c.room === "work" ? homeOf(c) : null;
        const sitter = desk && reserved.get(desk.id)?.colleague;
        const waitForChair = desk && sitter && sitter !== c && distance(c, desk) < CHAIR_CLEARANCE;
        if (step > 0 && !waitForChair && (c.leaving || !held.has(c.id) || IN_PLACE.includes(c.phase) || c.seatRecovery !== null)) advance(c, step);
        followDoor(c, layout);
        if (step > 0 && c.portal !== null && c.portal.stage !== "approach") advancePortal(c, step, frame);
        if (step > 0 && c.departure?.stage === "out") {
          c.departure.age += step;
          if (c.departure.age >= DOOR_S) depart(c);
        }
      }
    handoffs.advance(frame);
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
    // the place: at the laptop, a rest seat or a stool, a conversation both have joined, a stop.
    for (const c of colleagues.values()) {
      if (!wanted.has(c.id) || c.mode === "departed") continue;
      const home = homeOf(c);
      const peer = c.peerId === null ? undefined : colleagues.get(c.peerId);
      const atHome = distance(c, home) < .5 && c.room === roomOfSeat(home);
      const cushion = c.phase === "rest" && c.sit >= .999 && c.support;
      let context: RoutineContext | null = null;
      if (c.departure && c.departure.stage !== "gone") context = "departure";
      else if (c.handoff?.stage === "exchange") context = c.handoff.role === "give" ? "handoff-give" : "handoff-take";
      else if (c.carryingTool) context = "tidy";
      else if (c.mode === "hold" && c.phase === "stay") context = "error";
      else if (c.phase === "work" && atHome) context = c.data.long ? "work-tired" : "work";
      else if (c.phase === "loiter" && c.intent === "brew") context = "pantry";
      else if (c.phase === "loiter" && c.target?.kind === "board" && !c.needsHelp) context = "board";
      else if (cushion && atHome && home.kind === "wait") context = "snack";
      else if (cushion && atHome && home.kind === "rest" && !c.action) context = "armchair";
      else if (cushion && c.spot?.kind === "rest") context = "rest";
      else if (c.phase === "chat" && peer?.phase === "chat") context = "chat";
      else if (c.phase === "sip" || (c.phase === "stop" && c.stop?.stage === "habit")) context = "stroll-stop";
      if (context === null) {
        resetRoutine(c);
        continue;
      }
      const carrying = context === "tidy" || context === "departure";
      const repeating = context === "armchair" || context === "snack" || context === "error";
      if (c.routine !== null && c.routine.context !== context) resetRoutine(c);
      if (!carrying && c.routine !== null && c.routineAge >= c.routine.duration && context !== "stroll-stop") {
        if (context === "board") {
          finish(c);
          continue;
        }
        // The drink and place setting remain in view across whole cycles.
        if (repeating) c.routineAge %= c.routine.duration;
        else resetRoutine(c);
      }
      if (c.release) continue;
      if (c.routine === null && context !== "stroll-stop" && (!c.action || c.phaseTime < c.dwell)) enterRoutine(c, context);
      if (!c.routine) continue;
      const speaking = context === "chat" && peer !== undefined && Math.floor(c.phaseTime / 2) % 2 === (c.id < peer.id ? 0 : 1);
      let age = c.routineAge;
      if (carrying) {
        // Approach, transit and lowering follow the actual trip, regardless
        // of path length, turns or a redraw that no longer has walkReason.
        const travel = c.path?.length ? clamp(c.pathDistance / c.path.length) : 1;
        const p = c.phase === "settle" ? .68 + .21 * ease(c.sit / .55) : .25 + .43 * travel;
        age = p * c.routine.duration;
      } else if (reduced && context === "error") age = c.routine.duration / 2;
      const frame = sampleRoutine({ kind: c.routine.kind, seed: c.routine.seed, age, speaking, species: c.data.species });
      if (frame.studio && !reduced) {
        const pickup = Math.max(repeating ? c.routineFrame?.studio?.mix ?? 0 : 0, ease(c.routineAge / .28));
        const putDown = carrying || repeating ? 1 : ease((c.routine.duration - age) / .28);
        frame.studio.mix = pickup * putDown;
        for (const key of Object.keys(frame.poseDelta) as (keyof typeof frame.poseDelta)[])
          frame.poseDelta[key] *= frame.studio.mix;
      }
      c.routineFrame = frame;
    }
    return { gone };
  }

  return { colleagues, homeOf, heldFor, advanceCast };
}
