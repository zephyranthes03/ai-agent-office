// The studio camera and motion destinations. The lounge shares the office
// camera's zoom and moves with the right edge of the grid.
import { distance, ease } from "./colleague-motion.ts";
import type { Place, Places } from "./colleague-motion.ts";
import type { Foot, Pose } from "./motion.ts";
import { plannerFor } from "./paths.ts";
import type { Point } from "./paths.ts";
import { boardBand, cell, geometry, grid, LOUNGE_FOLD, loungeStart, SLOT_DEPTH, slotCenter } from "./space.ts";
import type { Geometry, Wing } from "./space.ts";

export type Camera = { origin: Point; scale: number };
export type OfficeCamera = Camera;
/** Moves both feet from one pose to another, one after the other, the lifted one first. */
export function placeFeet(pose: Pose, from: Pose, to: Pose, progress: number, height: number): void {
  const order: ("nearFoot" | "farFoot")[] = from.farFoot.lift > from.nearFoot.lift ? ["farFoot", "nearFoot"] : ["nearFoot", "farFoot"];
  for (const [index, key] of order.entries()) {
    const t = ease(progress * 2 - index);
    const a = from[key];
    const b = to[key];
    const foot: Foot = { x: a.x + (b.x - a.x) * t, groundY: (a.groundY ?? 0) + ((b.groundY ?? 0) - (a.groundY ?? 0)) * t, lift: a.lift + (b.lift - a.lift) * t + height * Math.sin(Math.PI * t) ** 2, angle: a.angle + (b.angle - a.angle) * t };
    pose[key] = foot;
  }
}

export function placesFor(room: Wing, level: number, lounge = true): Places {
  const planner = plannerFor(level);
  const rest: Place[] = room.seats.filter(s => s.kind === "rest").map(s => ({ ...s, room: "work", kind: "rest" }));
  const used: Point[] = [...rest];
  const groups: Places["groups"] = [];
  const wander: Place[] = [];
  const free = (p: Point) => planner.isFree(p) && used.every(q => distance(p, q) >= 120);
  const { centres } = boardBand(studioBounds(geometry(level), lounge ? geometry(level) : null), lounge);
  for (const [index, x] of centres.entries()) {
    for (const direction of [1, -1]) {
      const p: Place = { id: "board:" + index, kind: "board", room: "work", wing: 0, direction,
        x: x - direction * 123, y: 635 };
      if (!free(p)) continue;
      used.push(p);
      wander.push(p);
      break;
    }
  }
  for (let wing = 0; wing < grid(level).slots; wing++) {
    const { col, row } = cell(wing);
    const cx = slotCenter(col, row), cy = row * SLOT_DEPTH;
    const point = (dx: number): Place => ({ id: "chat:" + wing + ":" + dx, x: cx + dx, y: cy + 1260, room: "work", kind: "chat", wing });
    const pair: [Place, Place] = [point(-80), point(80)];
    if (pair.every(free)) {
      used.push(...pair);
      groups.push({ id: "conversation:" + wing, points: pair });
    }
    for (const y of [670, 995, 1260]) for (let dx = -340; dx < 400; dx += 170) {
      const p: Place = { id: "stroll:" + wing + ":" + dx + ":" + y, x: cx + dx, y: cy + y, room: "work", kind: "wander", wing };
      if (free(p)) {
        used.push(p);
        wander.push(p);
      }
    }
  }
  return { rest, wander, groups };
}

export function studioBounds(layout: Geometry, lounge: Geometry | null): Geometry {
  return { left: layout.left, right: layout.right - (lounge ? 0 : LOUNGE_FOLD), height: Math.max(layout.height, lounge?.height ?? 0) };
}

export function cameras(width: number, height: number, layout: Geometry, waiting: Geometry | null, covered = 0, coveredBottom = 0): { work: OfficeCamera; waiting: Camera | null } {
  const g = studioBounds(layout, waiting);
  const top = covered + 12, available = Math.max(1, height - top - (coveredBottom + 8));
  // Reclaim up to ten pixels per side in a shallow studio. Blend back to
  // the full inset as the second row opens, without jumping at a level change.
  const shallow = Math.max(0, 1 - (g.height - geometry(0).height) / SLOT_DEPTH);
  const inset = 12 - Math.min(10, width * .0115) * shallow;
  const scale = Math.min(Math.max(1, width - 2 * inset) / (g.right - g.left), available / g.height);
  const origin = { x: (width - (g.left + g.right) * scale) / 2, y: top + (available - g.height * scale) / 2 };
  return { work: { origin, scale }, waiting: waiting && { scale, origin: { x: origin.x + loungeStart(layout) * scale, y: origin.y } } };
}
