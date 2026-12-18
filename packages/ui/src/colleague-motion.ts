// How a colleague in the office scene moves, one frame at a time: standing up, walking a path
// around the furniture (paths.ts) and through the doors between the rooms, turning, settling onto a
// seat or cushion, a sip on a stroll, and leaving by the waiting room's front door. A walk with a
// destination (to work, to a bench, out of the door) goes straight there; a stroll goes a few steps at
// a time, stopping to look about and stand a moment, now and then with the species' own stretch or
// habit (temperament.ts). The scene decides where each colleague goes and draws it (scene.ts); this
// module plans the way there and advances the body along it. It draws nothing and reads no clock:
// each step is given its time.
import type { State } from "@agent-office/core";
import type { Identity } from "./identity.ts";
import type { ActivityKind, Mode } from "./life.ts";
import type { Species } from "./model.ts";
import { neutralPose, sampleJourney, STRIDE } from "./motion.ts";
import type { Pose } from "./motion.ts";
import { makePath, plannerFor, pointAt, waitingPlannerFor } from "./paths.ts";
import type { Path, Planner, Point } from "./paths.ts";
import { chooseRoutine } from "./routines.ts";
import { TOOL_OF } from "./workstation.ts";
import type { HandMode, PropKind, RoutineChoice, RoutineContext, RoutineFrame, RoutineKind } from "./routines.ts";
import { seedUnit } from "./seed.ts";
import { EXIT, foldedExit, loungeStart, roomDoor, seatById, waitingGeometry, waitingSurface, workSurface } from "./space.ts";
import type { Geometry, RoomName, Seat, Support } from "./space.ts";
import { boutSteps, planStop, survey, TEMPERAMENTS } from "./temperament.ts";
import type { StopPlan } from "./temperament.ts";

export const H = 220;
export const SPEED = H * 0.17; // room units per second while walking
const WORK_SPEED = SPEED * 1.35; // a colleague whose turn started goes straight back to its desk
const STROLL_SPEED = SPEED * 0.85; // a stroll ambles
/** How long a strolling colleague takes to slow to a stop, and to set its feet once stopped. */
const STOP_BRAKE_S = 0.5;
const STOP_SETTLE_S = 0.55;
/** A stroll stops only this far into its path and this far from its end (room units). */
const STOP_AFTER = 24;
const STOP_BEFORE_END = 70;
/** A routine cut short fades out over this long instead of vanishing. */
export const ROUTINE_RELEASE_S = 0.4;
const TURN = 1.05;
const TURN_SETTLE = .35;
const STAND = .7;
const SETTLE = .85;
const handoffSpeed = (length: number) => Math.max(WORK_SPEED, Math.min(H * .85, length / 5));
/** A colleague passes a door in this long: fading out at one, fading in at the other. */
export const DOOR_S = 0.35;
export const clamp = (x: number) => Math.max(0, Math.min(1, x));
export const ease = (x: number) => {
  const t = clamp(x);
  return t * t * (3 - 2 * t);
};
export const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
export const heightOf = (species: Species) => H * (species === "bird" ? 0.93 : 1);
/** Face the centre of the assigned desk. */
export const workDirection = (seat: Seat) => seat.direction ?? (seat.x < 0 ? 1 : -1);
/** How long a body half way onto or off a cushion takes to finish that when its plan is cancelled. */
const SEAT_RECOVERY_S = 0.7;
/** Physical support alone scales an in-place transition; state and activity clocks are unchanged. */
export const supportDuration = (support: Support | null, seconds: number) => seconds * (support === null ? 1 : 1.25);

/** An arrival uses a lounge seat. A departure goes straight to the visible door. */
export type WaitingPhase = "arrival" | "departure";
/** `elapsed`: seconds in this state when the daemon knows it (its `since` for waits, failures and finished turns). */
/** Departures keep their physical origin in the scene and have no assigned seat. */
/** `long`: its turn is on the daemon's `long` list (a turn running long): at its laptop it works on, tired. */
export type SceneActor = { id: string; species: Species; identity: Identity; state: State; lifecycle: "active" | "ended"; faded: boolean; walkReason?: "tidy-walk"; elapsed?: number; long?: boolean }
  & { parentId?: string | null; briefCount?: number; assistant?: boolean; projectless?: boolean }
  & ({ seat: string; waiting?: "arrival" } | { waiting: "departure"; seat?: string });
/** `stay`: at its place with the pose of its mode (asking for help, waiting on its own work, failed or quiet). `stop-settle` and `stop`: a stop on a stroll. */
export type Phase = "work" | "stand" | "align-stand" | "travel" | "turn" | "turn-settle" | "settle" | "rest" | "stay" | "loiter" | "meeting" | "meeting-ready" | "chat" | "sip-settle" | "sip" | "stop-settle" | "stop" | "portal" | "exit" | "gone";
/** A stop on a stroll: slowing down (`age` counts it), then looking about, standing still and maybe a stretch or habit. */
export type Stop = { stage: "brake" | "look" | "still" | "habit"; plan: StopPlan; age: number };
/** Going to an assigned seat or out of the door is independent of strolling. */
export const purposeful = (intent: Intent): boolean => intent !== null && intent !== "activity";
export type Place = Point & { id: string; room: RoomName; kind: "rest" | "chat" | "wander" | "board" | "desk" | "wait" | "door" | "pantry"; direction?: number; wing: number; desk?: string | null; support?: Support };
export type Places = { rest: Place[]; wander: Place[]; groups: { id: string; points: [Place, Place] }[] };
export type Intent = "activity" | "return-work" | "return-rest" | "return-wait" | "brew" | "handoff" | "exit" | null;
export type Handoff = {
  role: "give" | "take"; peerId: string; stage: "walk" | "ready" | "exchange";
  age: number; spot: Place; waitAge: number;
};
/** Passing between the rooms: walking to this room's door, fading out, fading in at the other room's door, then on to `target`. */
export type Portal = { to: RoomName; target: Place; intent: Intent; stage: "approach" | "out" | "in"; age: number };
/** One route to the visible door. Switch local coordinates at the aisle
 * without stopping, turning into a new arrival, or fading midway. */
export type Departure = { stage: "approach"; age: number; lounge: boolean }
  | { stage: "out"; age: number } | { stage: "gone"; age: number };
type Floor = { level: number; layout: Geometry };
// The planner uses a discrete furniture level. The aisle moves continuously.
// Keep the original arc length for the gait, and project its aisle end each frame.
type TravelPath = Path & { level: number; aisle?: { edge: number; distance: number; offset: number; entering: boolean } };
export type Colleague = {
  id: string;
  data: SceneActor;
  room: RoomName;
  x: number;
  y: number;
  time: number;
  phase: Phase;
  phaseTime: number;
  sit: number;
  fromSit: number;
  targetSit: number;
  /** The cushion the body is on or getting onto; kept until it has fully stood up. */
  support: Support | null;
  /** A cancelled plan left the body half way onto or off its cushion: it finishes only that, in place. */
  seatRecovery: { from: number; to: number; age: number } | null;
  direction: number;
  toDirection: number;
  turn: number;
  speed: number;
  visible: number;
  homeSeat: string;
  rawState: State;
  lifecycle: "active" | "ended";
  waitingPhase: WaitingPhase | null;
  mode: Mode;
  needsHelp: boolean;
  /** How far its near paw is up (0 to 1): held up while it waits for the owner, lowered while it walks. */
  raise: number;
  /** Keep the winding of a raised paw even after the interrupted routine has faded. */
  raiseFrom?: HandMode | null;
  path: TravelPath | null;
  intent: Intent;
  handoff: Handoff | null;
  portal: Portal | null;
  departure: Departure | null;
  /** The allocation reason is an event. Keep it for the whole journey. */
  carryingTool?: boolean;
  /** A colleague vacating a desk keeps moving until it reaches its first place. */
  leaving: boolean;
  target: Place | null;
  spot: Place | null;
  action: ActivityKind | null;
  afterTurn: Phase | null;
  peerId: string | null;
  dwell: number;
  visits: number;
  queueTime: number;
  travelTime: number;
  pathDistance: number;
  gaitDistance: number;
  tangent: Point;
  contacts: Partial<Record<"nearFoot" | "farFoot", Point>>;
  fromPose: Pose | null;
  lastPose: Pose | null;
  /** The routine in progress, its sample this frame and its age in motion time. */
  routine: RoutineChoice | null;
  routineFrame: RoutineFrame | null;
  routineAge: number;
  routineVisit: number;
  previousRoutine: RoutineKind | null;
  /** A cup kept after tea, carried on a stroll until the next rest, work or a stop. */
  heldProp: PropKind | null;
  /** One sip per stroll: slowing down, then picking up speed again after it. */
  sipUsed: boolean;
  sipBrakeTime: number | null;
  resumeTime: number | null;
  /** The stop in progress on a stroll, where the current stretch of walking began (gait distance), its steps, the stops so far, and whether this stroll had its stretch or habit. */
  stop: Stop | null;
  boutFrom: number;
  boutSteps: number;
  stops: number;
  habitUsed: boolean;
  /** A routine cut short (a new turn, a state change): its last frame, fading out over ROUTINE_RELEASE_S. */
  release: { frame: RoutineFrame; pose?: Pose; age: number } | null;
  /** How tired it looks, 0 to 1: rising while it works in a long turn, easing back after. */
  fatigue: number;
  /** How far its thought cloud has appeared, 0 to 1, while it has no signal. */
  cloud: number;
};

export type MotionDeps = {
  /** Everyone in the scene: a free strolling place keeps away from them. */
  colleagues: ReadonlyMap<string, Colleague>;
  /** The colleagues whose activity ended this frame (the scene tells the activity director next frame). */
  finished: () => Set<string>;
  /** How many bench rows the waiting room is drawn with now. */
  shownRows: () => number;
};

/** Allow for turning around obstacles as well as travelling the path.
 * A short detour with two reversals can outlast a much longer straight aisle. */
export function approachSeconds(c: Colleague, path: Path, facing: number) {
  let direction = c.direction;
  let seconds = supportDuration(c.support, STAND) + Math.max(1.4, path.length / handoffSpeed(path.length) + .7) + SETTLE;
  for (const { dx } of path.segments) {
    if (Math.abs(dx) <= .1 || Math.sign(dx) === direction) continue;
    direction = Math.sign(dx);
    seconds += TURN_SETTLE + TURN + STAND;
  }
  return seconds + (direction === facing ? 0 : TURN_SETTLE + TURN);
}

/** Each colleague's plan and step, for the scene that holds `colleagues`. */
export function createColleagueMotion({ colleagues, finished, shownRows }: MotionDeps) {
  const homeOf = (c: Colleague): Seat => {
    const seat = seatById(c.homeSeat);
    if (seat === undefined) throw new Error(`Missing seat ${c.homeSeat} for ${c.id}`);
    return seat;
  };
  const deskPlace = (seat: Seat): Place => ({ ...seat, room: "work", kind: "desk" });
  const benchPlace = (seat: Seat): Place => ({ ...seat, room: "waiting", kind: "wait" });
  const basePhase = (c: Colleague): Phase => (c.mode === "work" ? "work" : (c.mode === "rest" || c.mode === "departed") && !c.needsHelp ? "rest" : "stay");
  function resetRoutine(c: Colleague): void {
    // Cut short, a routine lets go of the pose and the paws over a moment; the new plan starts at once.
    const frame = c.routineFrame;
    if (frame && !frame.done && (c.routineAge < frame.duration || frame.handMode === "carry")) {
      c.release = { frame, age: 0, ...(frame.studio && c.lastPose ? { pose: c.lastPose } : {}) };
    }
    c.routine = null;
    c.routineFrame = null;
    c.routineAge = 0;
  }
  function clearPlan(c: Colleague): void {
    // A cancelled plan stops at once, but a body half way onto or off its cushion still needs it:
    // only that movement is finished, in place.
    if (c.support !== null && c.sit > 0 && c.sit < 1 && c.seatRecovery === null) c.seatRecovery = { from: c.sit, to: c.phase === "settle" ? 1 : 0, age: 0 };
    resetRoutine(c);
    c.sipBrakeTime = null;
    c.resumeTime = null;
    c.stop = null;
    c.carryingTool = false;
    c.intent = null;
    c.handoff = null;
    c.path = null;
    c.target = null;
    c.peerId = null;
    c.action = null;
    c.afterTurn = null;
    // A colleague half way through a door finishes passing it; one already leaving stays gone.
    if (c.portal !== null && c.portal.stage === "approach") c.portal = null;
    if (c.departure !== null && c.departure.stage !== "out" && c.departure.stage !== "gone") c.departure = null;
    c.phase = c.portal !== null ? "portal" : c.departure?.stage === "out" ? "exit" : c.departure?.stage === "gone" ? "gone" : basePhase(c);
    c.phaseTime = 0;
    c.turn = 0;
    c.speed = 0;
    c.contacts = {};
  }
  function finish(c: Colleague): void {
    finished().add(c.id);
    clearPlan(c);
  }
  function startTravel(c: Colleague, path: TravelPath, intent: Intent): void {
    c.seatRecovery = null;
    if (c.routine?.context !== "departure" && c.routine?.context !== "tidy") resetRoutine(c);
    c.sipUsed = false;
    c.sipBrakeTime = null;
    c.resumeTime = null;
    if (intent !== "activity") c.heldProp = null;
    c.fromPose = c.lastPose ?? neutralPose();
    const start = pointAt(path, 0);
    c.tangent = { x: start.dx, y: start.dy };
    c.path = path;
    c.intent = intent;
    c.speed = 0;
    c.travelTime = 0;
    c.pathDistance = 0;
    c.phaseTime = 0;
    c.fromSit = c.sit;
    c.phase = "stand";
    c.afterTurn = null;
    c.contacts = {};
    c.gaitDistance = (0.07 - seedUnit(c.id, "gait")) * 0.22;
    c.stop = null;
    c.stops = 0;
    c.habitUsed = false;
    c.boutFrom = c.gaitDistance;
    c.boutSteps = boutSteps(c.data.species, strollSeed(c), 0);
  }
  /** Each stroll plans its stops anew. */
  const strollSeed = (c: Colleague) => `${c.id}:stroll:${c.visits}`;
  /** After a stop: the feet get ready, then the walk picks up its route again for a few more steps. */
  function walkOn(c: Colleague): void {
    resetRoutine(c);
    c.fromPose = c.lastPose ?? neutralPose();
    c.fromSit = 0;
    c.stop = null;
    c.turn = 0;
    c.phase = "stand";
    c.phaseTime = 0;
    c.resumeTime = 0;
    c.contacts = {};
    c.boutFrom = c.gaitDistance;
    c.boutSteps = boutSteps(c.data.species, strollSeed(c), c.stops);
  }
  function face(c: Colleague, direction: number, after: Phase): void {
    c.phaseTime = 0;
    c.contacts = {};
    c.speed = 0;
    if (direction === c.direction) {
      c.phase = after;
      return;
    }
    c.phase = "turn";
    c.turn = 0;
    c.toDirection = direction;
    c.afterTurn = after;
  }
  /** Already at its desk when work starts: stand, face the laptop, sit down to it. */
  function alignWork(c: Colleague): void {
    c.seatRecovery = null;
    resetRoutine(c);
    c.heldProp = null;
    c.intent = "return-work";
    c.fromPose = c.lastPose ?? neutralPose();
    c.targetSit = 0.55;
    c.fromSit = c.sit;
    c.phase = "align-stand";
    c.phaseTime = 0;
    c.contacts = {};
  }
  function enterRoutine(c: Colleague, context: RoutineContext, only: readonly RoutineKind[] | null = null): void {
    const choice = chooseRoutine({ context, seed: c.id, visit: c.routineVisit++, previousKind: c.previousRoutine, needsHelp: c.needsHelp && context !== "tidy", hasCup: c.heldProp === "cup", only, onPaper: context === "work" && TOOL_OF[c.data.species] !== "laptop" });
    if (choice === null) return;
    c.routine = choice;
    c.routineAge = 0;
    c.previousRoutine = choice.kind;
    if (choice.kind === "rest-tea") c.heldProp = "cup";
  }
  /** The planner of a room as it is drawn now. */
  const plannerOf = (room: RoomName, level: number): Planner => (room === "waiting" ? waitingPlannerFor(shownRows()) : plannerFor(level));
  const doorPlace = (room: RoomName, layout: Geometry) => room === "work"
    ? roomDoor(workSurface(layout), "south").approach
    : roomDoor(waitingSurface(waitingGeometry(shownRows())), "north").approach;
  const aisleAt = (layout: Geometry, distance: number, entering = false) =>
    ({ edge: loungeStart(layout), distance, offset: 0, entering });
  /**
   * The way to `target` that keeps the walking body clear of the furniture. Every place has one (the
   * places are checked against the room); a colleague the room changed around walks straight to it.
   * A target in the other room: the way to this room's door, and a note to go on from the other door.
   */
  function pathFor(c: Colleague, target: Place, { level, layout }: Floor, intent: Intent): TravelPath {
    const planner = plannerOf(c.room, level);
    if (target.room === c.room) {
      c.portal = null;
      return { ...(planner.route(c, target) ?? makePath([c, target])), level };
    }
    const door = doorPlace(c.room, layout);
    c.portal = { to: target.room, target, intent, stage: "approach", age: 0 };
    const path = planner.route(c, door) ?? makePath([c, door]);
    return { ...path, level, ...(c.room === "work" && { aisle: aisleAt(layout, path.length) }) };
  }
  /** Through the door: fading out at this room's door, appearing at the other room's, then on to the target. */
  function advancePortal(c: Colleague, dt: number, floor: Floor): void {
    const portal = c.portal!;
    portal.age += dt;
    if (portal.stage === "out" && portal.age >= DOOR_S) {
      const gate = doorPlace(portal.to, floor.layout);
      c.room = portal.to;
      c.x = gate.x;
      c.y = gate.y;
      c.sit = 0;
      c.support = null;
      c.contacts = {};
      c.speed = 0;
      c.turn = 0;
      c.direction = portal.to === "work" ? (portal.target.x < gate.x ? -1 : 1) : 1;
      c.fromPose = neutralPose();
      portal.stage = "in";
      portal.age = 0;
      return;
    }
    if (portal.stage === "in" && portal.age >= DOOR_S) {
      const { target, intent } = portal;
      c.portal = null;
      if (distance(c, target) < 0.5) {
        c.phase = basePhase(c);
        c.phaseTime = 0;
        return;
      }
      const path = pathFor(c, target, floor, intent);
      if (c.room === "work") path.aisle = aisleAt(floor.layout, path.length, true);
      startTravel(c, path, intent);
    }
  }
  function planExit(c: Colleague, { level, layout }: Floor, lounge = true): void {
    const departure: Departure = { stage: "approach", age: 0, lounge };
    c.portal = null;
    c.departure = departure;
    c.leaving = true;
    const route = (room: RoomName, from: Point, to: Point) =>
      plannerOf(room, level).route(from, to) ?? makePath([from, to]);
    if (c.room === "waiting") {
      startTravel(c, { ...route("waiting", c, EXIT), level }, "exit");
      return;
    }
    const first = route("work", c, doorPlace("work", layout));
    const aisle = aisleAt(layout, first.length);
    const tail = lounge
      ? route("waiting", doorPlace("waiting", layout), EXIT).points.map(p => ({ x: p.x + aisle.edge, y: p.y }))
      : [foldedExit(layout)];
    startTravel(c, { ...makePath([...first.points, ...tail]), level, aisle }, "exit");
  }

  /** Keep the desk end fixed and translate the lounge end with the camera.
   * Beyond the aisle the entire remaining route moves with the door. */
  function followDoor(c: Colleague, layout: Geometry): void {
    if (c.room !== "work") return;
    if (c.departure?.stage === "out") c.x = foldedExit(layout).x;
    if (c.portal && c.portal.stage !== "approach") c.x = doorPlace("work", layout).x;
    const path = c.path, aisle = path?.aisle;
    if (!path || !aisle) return;
    const edge = loungeStart(layout);
    const progress = aisle.distance ? ease(c.pathDistance / aisle.distance) : 1;
    const offset = (edge - aisle.edge) * (aisle.entering ? 1 - progress : progress);
    const delta = offset - aisle.offset;
    aisle.offset = offset;
    if (offset || delta) c.x = pointAt(path, c.pathDistance).x + offset;
    if (c.contacts.nearFoot) c.contacts.nearFoot.x += delta;
    if (c.contacts.farFoot) c.contacts.farFoot.x += delta;
    // A newly allocated outer desk can itself be beyond the expanding edge.
    // Switch rooms only on the segment connecting the two aisle marks.
    if (c.departure?.stage !== "approach" || !c.departure.lounge || c.pathDistance < aisle.distance || c.x < edge) return;
    // Convert the body and planted feet at the live seam. The unscaled route
    // is in its original coordinates, so subtract its original seam exactly once.
    c.room = "waiting";
    c.x -= edge;
    if (c.contacts.nearFoot) c.contacts.nearFoot.x -= edge;
    if (c.contacts.farFoot) c.contacts.farFoot.x -= edge;
    c.path = { ...makePath(path.points.map(p => ({ x: p.x - aisle.edge, y: p.y }))), level: path.level };
  }
  function advance(c: Colleague, dt: number): void {
    c.phaseTime += dt;
    if (c.seatRecovery !== null) {
      const recovery = c.seatRecovery;
      const duration = supportDuration(c.support, SEAT_RECOVERY_S);
      recovery.age += dt;
      c.sit = recovery.from + (recovery.to - recovery.from) * ease(recovery.age / duration);
      if (recovery.age >= duration) {
        c.sit = recovery.to;
        if (c.sit === 0) c.support = null;
        c.seatRecovery = null;
      }
      return;
    }
    if (c.phase === "portal" || c.phase === "exit" || c.phase === "gone") return;
    if (c.phase === "stand") {
      const duration = supportDuration(c.support, STAND);
      c.sit = c.fromSit * (1 - ease(c.phaseTime / duration));
      if (c.phaseTime >= duration) {
        c.sit = 0;
        c.support = null;
        c.phase = "travel";
        c.phaseTime = 0;
      }
      return;
    }
    if (c.phase === "align-stand") {
      const duration = supportDuration(c.support, 0.7);
      c.sit = c.fromSit * (1 - ease(c.phaseTime / duration));
      if (c.phaseTime >= duration) {
        c.sit = 0;
        c.fromSit = 0;
        c.support = null;
        c.fromPose = neutralPose();
        face(c, workDirection(homeOf(c)), "settle");
      }
      return;
    }
    if (c.phase === "sip-settle") {
      if (c.phaseTime >= 0.55) {
        c.phase = "sip";
        c.phaseTime = 0;
        enterRoutine(c, "stroll-stop");
      }
      return;
    }
    if (c.phase === "sip") {
      // After the sip, the feet get ready again before the walk picks up its route.
      if (c.routine === null || c.routineAge >= c.routine.duration) {
        c.fromPose = c.lastPose ?? neutralPose();
        c.fromSit = 0;
        resetRoutine(c);
        c.phase = "stand";
        c.phaseTime = 0;
        c.resumeTime = 0;
        c.contacts = {};
      }
      return;
    }
    if (c.phase === "stop-settle") {
      if (c.phaseTime >= STOP_SETTLE_S) {
        c.phase = "stop";
        c.phaseTime = 0;
      }
      return;
    }
    if (c.phase === "stop") {
      // Look about, stand a moment, sometimes its own stretch or habit, then walk on.
      const stop = c.stop!;
      if (stop.stage === "look") {
        // A colleague asking for help keeps its raised paw in view: it looks about without turning to the viewer.
        c.turn = survey(c.data.species, c.phaseTime, !c.needsHelp).turn;
        if (c.phaseTime >= stop.plan.look) {
          c.turn = 0;
          stop.stage = "still";
          c.phaseTime = 0;
        }
        return;
      }
      if (stop.stage === "still") {
        if (c.phaseTime < stop.plan.still) return;
        if (stop.plan.habit) {
          c.habitUsed = true;
          const own = TEMPERAMENTS[c.data.species].habit && seedUnit(strollSeed(c), `habit-kind:${c.stops}`) < 0.5;
          enterRoutine(c, "stroll-stop", own ? ["stroll-habit"] : ["stroll-stretch"]);
          if (c.routine !== null) {
            stop.stage = "habit";
            c.phaseTime = 0;
            return;
          }
        }
        walkOn(c);
        return;
      }
      if (c.routine === null || c.routineAge >= c.routine.duration) walkOn(c);
      return;
    }
    if (c.phase === "turn-settle") {
      if (c.phaseTime >= TURN_SETTLE) {
        c.phase = "turn";
        c.phaseTime = 0;
        c.turn = 0;
      }
      return;
    }
    if (c.phase === "turn") {
      c.turn = clamp(c.phaseTime / TURN);
      if (c.phaseTime >= TURN) {
        c.direction = c.toDirection;
        c.turn = 0;
        c.phase = c.afterTurn ?? "stand";
        c.afterTurn = null;
        c.phaseTime = 0;
        c.speed = 0;
        c.fromSit = 0;
        c.fromPose = neutralPose();
        c.contacts = {};
        c.gaitDistance = (0.07 - seedUnit(c.id, "gait")) * 0.22;
      }
      return;
    }
    if (c.phase === "settle") {
      // From where it is to the place's seat: on a rest seat or a bench the cushion takes the body,
      // and an already seated body reassigned the same seat stays seated.
      if (c.intent === "return-wait" || c.intent === "return-rest") c.support = homeOf(c).support ?? c.support;
      else if (c.intent !== "return-work" && c.action === "rest") c.support = c.target?.support ?? c.support;
      const duration = supportDuration(c.support, SETTLE);
      c.sit = c.fromSit + (c.targetSit - c.fromSit) * ease(c.phaseTime / duration);
      if (c.phaseTime >= duration) {
        c.phaseTime = 0;
        c.path = null;
        c.leaving = false;
        if (c.intent === "return-rest" || c.intent === "return-wait") c.target = null;
        c.carryingTool = false;
        if (c.intent === "handoff") c.phase = "meeting-ready";
        else if (c.intent === "brew") c.phase = "loiter";
        else if (c.intent === "return-work" || c.intent === "return-wait" || c.intent === "return-rest") c.phase = basePhase(c);
        else {
          if (c.action === "rest") c.heldProp = null;
          c.spot = c.target;
          c.phase = c.action === "chat" ? "meeting" : c.action === "wander" ? "loiter" : "rest";
        }
      }
      return;
    }
    if (c.phase !== "travel" || c.path === null) {
      // An activity ends after its stay at the place it went to, and its routine; one still choosing
      // a place (a chat waiting for a partner) has not started yet.
      if (c.action !== null && c.target !== null && ["rest", "loiter", "chat"].includes(c.phase) && c.phaseTime >= c.dwell && (c.routine === null || c.routineAge >= c.routine.duration)) finish(c);
      return;
    }
    // A carried cup may be sipped once, well inside a stroll (never on the way to work).
    if (!c.sipUsed && c.sipBrakeTime === null && c.stop === null && c.heldProp === "cup" && c.intent === "activity" && c.pathDistance > 90 && c.path.length - c.pathDistance > 100) {
      c.sipUsed = true;
      c.sipBrakeTime = 0;
    }
    // A stroll goes a few steps at a time, then stops (never on the way to work, a bench or the door,
    // through a door, or within reach of its start or end). On the way to a chat too: the chat starts
    // only once both have arrived.
    const stride = STRIDE * TEMPERAMENTS[c.data.species].stroll.stride;
    if (c.intent === "activity" && c.portal === null && c.stop === null && c.sipBrakeTime === null && c.resumeTime === null && c.pathDistance > STOP_AFTER && c.path.length - c.pathDistance > STOP_BEFORE_END && (c.gaitDistance - c.boutFrom) / (stride / 2) >= c.boutSteps)
      c.stop = { stage: "brake", plan: planStop(c.data.species, strollSeed(c), c.stops++, !c.habitUsed), age: 0 };
    let rate = 1;
    if (c.sipBrakeTime !== null) {
      c.sipBrakeTime += dt;
      rate = 1 - ease(c.sipBrakeTime / 0.7);
    } else if (c.stop !== null) {
      c.stop.age += dt;
      rate = 1 - ease(c.stop.age / STOP_BRAKE_S);
    } else if (c.resumeTime !== null) {
      c.resumeTime += dt;
      rate = ease(c.resumeTime / 0.7);
      if (c.resumeTime >= 0.7) c.resumeTime = null;
    }
    const travelStep = dt * rate;
    // A trip across several slots should finish before the emptied floor folds.
    // Strolls retain their usual cadence. Gait and contacts use distance travelled.
    // Leave time for standing, corner turns and facing the peer within the 12s approach.
    const speed = c.intent === "activity" ? STROLL_SPEED
      : c.intent === "handoff" ? handoffSpeed(c.path.length)
      : Math.max(c.intent === "return-work" ? WORK_SPEED : SPEED, c.path.length / 18);
    const journey = sampleJourney(c.travelTime + travelStep, { distance: c.path.length, speed, dwell: 0, ramp: 0.7, turn: TURN });
    const at = pointAt(c.path, journey.position);
    const nextDirection = Math.abs(at.dx) > 0.1 ? Math.sign(at.dx) : c.direction;
    if (nextDirection !== c.direction) {
      c.fromPose = c.lastPose ?? neutralPose();
      c.tangent = { x: at.dx, y: at.dy };
      c.phase = "turn-settle";
      c.phaseTime = 0;
      c.turn = 0;
      c.toDirection = nextDirection;
      c.contacts = {};
      return;
    }
    const travelled = Math.max(0, journey.position - c.pathDistance);
    c.travelTime += travelStep;
    c.gaitDistance += travelled / heightOf(c.data.species);
    c.pathDistance = journey.position;
    c.x = at.x;
    c.y = at.y;
    c.tangent = { x: at.dx, y: at.dy };
    c.speed = journey.speed * rate;
    if (c.sipBrakeTime !== null && c.sipBrakeTime >= 0.7) {
      c.sipBrakeTime = null;
      c.speed = 0;
      c.fromPose = c.lastPose ?? neutralPose();
      c.phase = "sip-settle";
      c.phaseTime = 0;
      c.contacts = {};
      return;
    }
    if (c.stop !== null && c.stop.age >= STOP_BRAKE_S) {
      c.speed = 0;
      c.fromPose = c.lastPose ?? neutralPose();
      c.stop = { ...c.stop, stage: "look", age: 0 };
      c.phase = "stop-settle";
      c.phaseTime = 0;
      c.contacts = {};
      return;
    }
    if (journey.phase !== "walk") {
      const end = c.path.points.at(-1)!;
      c.x = end.x;
      c.y = end.y;
      c.speed = 0;
      c.contacts = {};
      c.fromPose = c.lastPose ?? neutralPose();
      c.path = null;
      // At a door: through it (the other room continues the walk), or out of the house.
      if (c.portal !== null && c.portal.stage === "approach") {
        c.portal.stage = "out";
        c.portal.age = 0;
        c.phase = "portal";
        c.phaseTime = 0;
        return;
      }
      if (c.intent === "exit") {
        c.departure = { stage: "out", age: 0 };
        c.phase = "exit";
        c.phaseTime = 0;
        return;
      }
      c.fromSit = c.sit;
      c.phase = "settle";
      c.phaseTime = 0;
      const cushion = c.action === "rest" || c.intent === "return-wait" || (c.intent === "return-rest" && homeOf(c).kind === "rest");
      const desk = c.intent === "return-work" || (c.intent === "return-rest" && c.target?.kind === "desk");
      c.targetSit = desk ? 0.55 : cushion ? 1 : 0;
      // Back at the desk, it turns to the laptop before sitting down; on a bench it faces the room's front.
      const facing = desk ? workDirection(homeOf(c))
        : c.intent === "return-wait" ? homeOf(c).direction ?? 1
        : c.intent === "return-rest" ? 1 : c.target?.direction ?? c.direction;
      if (c.direction !== facing) {
        c.toDirection = facing;
        c.afterTurn = "settle";
        c.phase = "turn-settle";
      }
    }
  }

  /** A free strolling place, away from everyone else, for a resting colleague with no rest seat. */
  function standingSpot(c: Colleague, spots: Places, entering = false): Place | null {
    const others = [...colleagues.values()].filter((other) => other !== c && other.room === "work");
    const free = spots.wander.filter((p) => others.every((other) => distance(p, other) > 100 && (other.target === null || distance(p, other.target) > 100)));
    // An arriving worker approaches the chair from the nearest aisle. A distant
    // stroll point can send it head-on into the departing sitter's route.
    if (entering) return free.sort((a, b) => distance(c, a) - distance(c, b))[0] ?? null;
    return free.length === 0 ? null : free[Math.floor(seedUnit(c.id, "standing") * free.length)]!;
  }

  return { homeOf, deskPlace, benchPlace, basePhase, resetRoutine, clearPlan, finish, startTravel, face, alignWork, enterRoutine, plannerOf, doorPlace, pathFor, advancePortal, planExit, followDoor, advance, standingSpot };
}
