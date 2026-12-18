// A meeting is a presentation-only trip. The ordinary agenda, seat allocator
// and agent states remain independent of the two synchronized gestures.
import { approachSeconds, heightOf, type Colleague, type Handoff, type Place, type createColleagueMotion } from "./colleague-motion.ts";
import { plannerFor, type Path } from "./paths.ts";
import type { Rigs } from "./rig-types.ts";
import { HANDOFF_S } from "./routines.ts";
import { depthScale, roomOfSeat, SLOT_DEPTH, type Geometry } from "./space.ts";

type Motion = ReturnType<typeof createColleagueMotion>;
type Frame = {
  level: number; layout: Geometry; step: number; still: boolean; instant: boolean; reduced: boolean;
  wanted: ReadonlySet<string>; held: ReadonlySet<string>; focused?: readonly (string | null)[];
  handoffMark?: Rigs["handoffMark"];
};
type Cast = ReadonlyMap<string, Colleague>;
const MAX_PAIRS = 2;
const MAX_WAIT_S = 12;

function meeting(giver: Colleague, taker: Colleague, cast: Cast, level: number, mark: NonNullable<Rigs["handoffMark"]>) {
  const planner = plannerFor(level), dir = giver.x <= taker.x ? 1 : -1;
  const midX = (giver.x + taker.x) / 2, midY = (giver.y + taker.y) / 2;
  // Front of the VIP steps, between desks, and in front of each row.
  const aisles = [765, 995, 1260, 765 + SLOT_DEPTH, 995 + SLOT_DEPTH, 1260 + SLOT_DEPTH];
  const others = [...cast.values()].filter(c => c !== giver && c !== taker && c.room === "work");
  for (const y of aisles.sort((a, b) => Math.abs(a - midY) - Math.abs(b - midY))) {
    let fallback = null;
    const s = depthScale(y);
    const g = mark(giver.data.species, heightOf(giver.data.species) * s);
    const t = mark(taker.data.species, heightOf(taker.data.species) * s);
    const half = (g.x + g.gap + t.x) / 2;
    for (const dx of [0, -85, 85, -170, 170, -255, 255, -340, 340]) {
      const x = midX + dx;
      const spot = (id: string, direction: number): Place =>
        ({ id, x: x - direction * half, y, direction, room: "work", kind: "chat", wing: 0 });
      const give = spot("handoff-g", dir), take = spot("handoff-t", -dir);
      if (!planner.isFree(give) || !planner.isFree(take) || !planner.clear(give, take)) continue;
      // Reserve the entire gap too. A third colleague cannot stand between the two grips.
      const gap = (p: { x: number; y: number }) => Math.hypot(Math.max(0, Math.abs(p.x - x) - half), p.y - y);
      if (others.some(c => gap(c) < 100 || (c.target?.room === "work" && gap(c.target) < 125))) continue;
      const fromGiver = planner.route(giver, give), fromTaker = planner.route(taker, take);
      if (!fromGiver || !fromTaker) continue;
      const plan = { give, take, fromGiver, fromTaker };
      // Try nearby marks if a turn around a desk would use up the wait.
      const seconds = Math.max(approachSeconds(giver, fromGiver, dir), approachSeconds(taker, fromTaker, -dir));
      if (seconds < MAX_WAIT_S - .25) return plan;
      fallback ??= plan;
    }
    // Limit expensive route comparisons to the closest usable aisle.
    if (fallback) return fallback;
  }
  return null;
}

export function createHandoffs(cast: Cast, motion: Motion) {
  const { homeOf, clearPlan, startTravel, pathFor, deskPlace } = motion;
  let lastLevel = 0;
  function leave(c: Colleague, frame: Frame) {
    clearPlan(c);
    if (!frame.wanted.has(c.id) || c.mode === "departed" || c.waitingPhase || frame.instant || frame.reduced) return;
    const seat = homeOf(c);
    const intent = c.mode === "rest" || seat.kind === "rest" ? "return-rest" : "return-work";
    const target: Place = seat.kind === "desk" ? deskPlace(seat) : { ...seat, room: "work", kind: "rest" };
    c.leaving = true;
    c.target = target;
    startTravel(c, pathFor(c, target, frame, intent), intent);
  }

  // Reconcile both ends before anyone moves. A departing or removed peer
  // may already have lost its plan in the normal roster reconciliation.
  function reconcile(frame: Frame, arrivals: Set<Colleague>, completed: Colleague[]) {
    const { level, wanted, held, handoffMark } = frame;
    const enabled = !frame.still && !frame.instant && !frame.reduced;
    const resized = lastLevel !== level;
    lastLevel = level;
    const eligible = (c: Colleague) => wanted.has(c.id) && c.lifecycle === "active" && !c.waitingPhase && !c.departure
      && !c.portal && c.room === "work" && roomOfSeat(homeOf(c)) === "work"
      && !c.needsHelp && c.mode !== "hold" && c.mode !== "unknown" && c.rawState !== "paused"
      && !held.has(c.id) && !frame.focused?.includes(c.id);
    let pairs = 0;
    for (const c of cast.values()) {
      const h = c.handoff;
      if (!h) continue;
      const peer = cast.get(h.peerId);
      if (!enabled || !handoffMark || !eligible(c) || !peer?.handoff || peer.handoff.peerId !== c.id || !eligible(peer)
        || (resized && !plannerFor(level).clear(h.spot, peer.handoff.spot))) {
        leave(c, frame);
        if (peer?.handoff?.peerId === c.id) leave(peer, frame);
        continue;
      }
      // Never use the ordinary straight-line escape fallback for an exchange.
      if (c.path && c.path.level !== level) {
        const route = plannerFor(level).route(c, h.spot);
        if (!route) {
          leave(c, frame);
          leave(peer, frame);
          continue;
        }
        startTravel(c, { ...route, level }, "handoff");
      }
      if (h.role === "give") pairs++;
    }
    if (!enabled || !handoffMark || pairs >= MAX_PAIRS || (!arrivals.size && !completed.length)) return;
    const available = (c: Colleague) => !c.handoff && eligible(c);
    function walk(c: Colleague, peer: Colleague, role: Handoff["role"], spot: Place, path: Path) {
      clearPlan(c);
      c.handoff = { role, peerId: peer.id, stage: "walk", age: 0, spot, waitAge: 0 };
      c.target = spot;
      startTravel(c, { ...path, level }, "handoff");
    }
    const pair = (giver: Colleague, taker: Colleague) => {
      if (pairs >= MAX_PAIRS || giver === taker || !available(giver) || !available(taker)) return;
      const plan = meeting(giver, taker, cast, level, handoffMark);
      if (!plan) return;
      walk(giver, taker, "give", plan.give, plan.fromGiver);
      walk(taker, giver, "take", plan.take, plan.fromTaker);
      pairs++;
    };
    // A parent link takes precedence over an unrelated assistant's inbox.
    for (const c of [...completed, ...arrivals]) {
      const parent = c.data.parentId && cast.get(c.data.parentId);
      if (!parent || arrivals.has(parent)) continue;
      if (arrivals.has(c)) pair(parent, c);
      else pair(c, parent);
    }
    for (const c of arrivals) {
      if (pairs >= MAX_PAIRS) break;
      if (c.data.parentId || c.data.assistant || c.data.projectless || !available(c)) continue;
      const assistant = [...cast.values()].find(a => !arrivals.has(a) && a.data.assistant && (a.data.briefCount ?? 0) > 0 && available(a));
      if (assistant) pair(assistant, c);
    }
  }

  // Run after all walkers have advanced. Only the giver advances the shared clock.
  function advance(frame: Frame) {
    for (const c of cast.values()) {
      const g = c.handoff;
      if (g?.role !== "give") continue;
      const peer = cast.get(g.peerId)!, t = peer.handoff!;
      if (g.stage === "exchange") {
        const age = Math.min(HANDOFF_S, g.age + frame.step);
        g.age = t.age = c.routineAge = peer.routineAge = age;
        if (age < HANDOFF_S - 1e-9) continue;
        c.routineAge = peer.routineAge = HANDOFF_S;
      } else {
        g.waitAge = t.waitAge = g.waitAge + frame.step;
        if (g.waitAge <= MAX_WAIT_S + 1e-9) {
          if (c.phase === "meeting-ready" && c.direction === g.spot.direction) g.stage = "ready";
          if (peer.phase === "meeting-ready" && peer.direction === t.spot.direction) t.stage = "ready";
          if (g.stage === "ready" && t.stage === "ready") g.stage = t.stage = "exchange";
          continue;
        }
      }
      leave(c, frame);
      leave(peer, frame);
    }
  }
  return { reconcile, advance, leave };
}
