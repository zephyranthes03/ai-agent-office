// Assemble the depth-sorted furniture and figure layers, and their screen-space hit targets.
import { distance, DOOR_S, ease, H, heightOf, workDirection } from "./colleague-motion.ts";
import type { Colleague, Place } from "./colleague-motion.ts";
import type { Point } from "./paths.ts";
import type { Rigs } from "./rig.ts";
import type { RoutineKind } from "./routines.ts";
import { seatSit } from "./scene-cast.ts";
import type { Camera, OfficeCamera } from "./scene-layout.ts";
import type { createScenePainter, Figure } from "./scene-paint.ts";
import { advancePose } from "./scene-pose.ts";
import { waitingRowVisible, wingOpacity } from "./space.ts";
import type { Geometry, Layout, RoomName, Seat, Wing } from "./space.ts";
import { TOOL_OF } from "./workstation.ts";
import type { Station, Workstations } from "./workstation.ts";

/** `routine`: the routine in progress, if any (routines.ts). */
export type ActorBox = { id: string; room: RoomName; left: number; top: number; width: number; height: number; anchorX: number; anchorY: number; walking: boolean; routine: RoutineKind | null };

export type SceneLayer = { room: RoomName; z: number; draw: () => void };
export type LayerArt = { rigs: Rigs | null; workstations: Workstations | null };
type LayerFrame = {
  cams: { work: OfficeCamera; waiting: Camera | null };
  layout: Layout;
  waitingLayout: Geometry;
  shown: Wing;
  shownWaiting: Pick<Wing, "furnishings">;
  wanted: ReadonlySet<string>;
  sillOf: (place: Place | null) => Point | null;
  still: boolean;
  step: number;
  needsYouGlow: boolean;
};

/** Depth of what lies flat on the floor (a rug): under everyone. */
const FLOOR_Z = 15;
// The coffee corner's table and its two stools (furnishings-v1.png, source pixels; flow-life-v5).
const COFFEE_TABLE: readonly (readonly [number, number])[] = [[171, 731], [178, 704], [212, 685], [370, 674], [450, 695], [473, 720], [470, 765], [437, 790], [430, 832], [239, 832], [225, 795], [175, 777]];
const COFFEE_STOOLS: readonly (readonly (readonly [number, number])[])[] = [
  [[54, 804], [65, 782], [105, 767], [169, 765], [219, 781], [242, 805], [245, 850], [230, 876], [172, 897], [109, 890], [70, 872], [54, 840]],
  [[405, 810], [420, 787], [461, 768], [513, 767], [552, 782], [575, 805], [578, 846], [560, 873], [516, 889], [458, 883], [420, 865]],
];

export function createLayerBuilder(
  ctx: CanvasRenderingContext2D,
  painter: ReturnType<typeof createScenePainter>,
  art: LayerArt,
  colleagues: ReadonlyMap<string, Colleague>,
  homeOf: (c: Colleague) => Seat,
) {
  const { prop, laptopLight, placement, figure, glowingFigure, thoughtCloud } = painter;

  return function buildLayers({ cams, layout, waitingLayout, shown, shownWaiting, wanted, sillOf, still, step, needsYouGlow }: LayerFrame) {
    const { rigs, workstations } = art;
    const layers: SceneLayer[] = [];
    for (const item of shown.furnishings) {
      const paint = (clip: readonly (readonly [number, number])[] | null = null) => prop(item.kind, item.x, item.y, item.width, wingOpacity(layout, item.wing), clip, item.height ?? null);
      if (item.kind === "coffee") {
        // The rug is floor; the table and the two stools each cover only what is behind them.
        layers.push({ room: "work", z: FLOOR_Z, draw: () => paint() });
        layers.push({ room: "work", z: item.y - 65, draw: () => paint(COFFEE_TABLE) });
        for (const stool of COFFEE_STOOLS) layers.push({ room: "work", z: item.y - 20, draw: () => paint(stool) });
      } else layers.push({ room: "work", z: item.z, draw: () => paint() });
    }
    for (const item of shownWaiting.furnishings) layers.push({ room: "waiting", z: item.z, draw: () => prop(item.kind, item.x, item.y, item.width, waitingRowVisible(waitingLayout, item.waitingRow ?? 0) ? 1 : 0, null, item.height ?? null) });
    // Desks, chairs and work tools are separate pieces, so a working colleague sits on a chair behind
    // the desk top and its paws can go on its tool. A desk's tool is its sitting colleague's: it comes
    // as the colleague sits down and goes as it gets up, walks off or fades, so an empty desk has none.
    const stations = new Map<string, Station>();
    const sitters = new Map<string, Colleague>();
    for (const c of colleagues.values()) {
      const home = homeOf(c);
      if (home.kind === "desk" && c.room === "work" && c.departure?.stage !== "gone" && distance(c, home) < 0.5) sitters.set(home.id, c);
    }
    /** How much of a desk's tool shows (each colleague's drawn opacity is set below, before any layer is drawn). */
    const toolAlpha = new Map<string, number>();
    for (const desk of shown.desks) layers.push({ room: "work", z: desk.y, draw: () => (art.workstations === null ? prop("desk", desk.x, desk.y, desk.width, wingOpacity(layout, desk.wing)) : art.workstations.drawDesk(ctx, desk, wingOpacity(layout, desk.wing))) });
    if (workstations !== null)
      for (const seat of shown.seats.filter((s) => s.kind === "desk")) {
        const desk = shown.desks.find((d) => d.id === seat.desk)!;
        const sitter = sitters.get(seat.id);
        const station = workstations.station(seat, H, workDirection(seat), sitter === undefined ? "laptop" : TOOL_OF[sitter.data.species], sitter?.data.species);
        stations.set(seat.id, station);
        layers.push({ room: "work", z: station.chair.ground.y, draw: () => workstations.drawChair(ctx, station, wingOpacity(layout, seat.wing)) });
        layers.push({ room: "work", z: desk.y + 0.2, draw: () => workstations.drawTool(ctx, station, (toolAlpha.get(seat.id) ?? 0) * wingOpacity(layout, seat.wing)) });
      }
    const boxes: ActorBox[] = [];
    let walking = 0;
    for (const c of colleagues.values()) {
      const cam = c.room === "waiting" ? cams.waiting : cams.work;
      if (cam === null || c.departure?.stage === "gone") continue;
      const actor = c.data;
      const home = homeOf(c);
      const h = heightOf(actor.species);
      const peer = c.peerId === null ? undefined : colleagues.get(c.peerId);
      const { pose, walkingNow, workingPose, work, routine, face, shoulderDrop } = advancePose(c, home, peer, h, rigs, step);
      if (walkingNow) walking++;
      const zone = c.room === "work" ? wingOpacity(layout, home.kind === "wait" ? 0 : home.wing) : 1;
      // Through a door: fading out at one side, in at the other; out of the front door: fading away.
      const doorAlpha = c.portal === null || c.portal.stage === "approach" ? 1 : c.portal.stage === "out" ? 1 - ease(c.portal.age / DOOR_S) : ease(c.portal.age / DOOR_S);
      const exitAlpha = c.departure?.stage === "out" ? 1 - ease(c.departure.age / DOOR_S) : 1;
      const visibleAlpha = ease((zone - 0.2) / 0.8) * c.visible * doorAlpha * exitAlpha;
      // A session with no signal is drawn in full: its blank stare and empty cloud (with the "?" marker)
      // say it now; a fade made that face unreadable. Other faded figures (a scheduled task's stand-in) stay faded.
      const alpha = visibleAlpha * (actor.faded && actor.state !== "unknown" ? 0.55 : 1);
      if (sitters.get(home.id) === c) toolAlpha.set(home.id, ease(c.sit / seatSit(home)) * alpha);
      const atDesk = home.kind === "desk" && c.room === "work" && distance(c, home) <= 8;
      const { origin, scale } = cam;
      const screenX = origin.x + c.x * scale;
      const screenY = origin.y + c.y * scale;
      const headWidth = Math.max(23, h * 0.56 * scale);
      const hitHeight = atDesk ? h * 0.54 * scale : h * 0.92 * scale;
      const box: ActorBox | null = alpha > 0.08 && wanted.has(c.id) && c.mode !== "departed" ? { id: c.id, room: c.room, left: screenX - headWidth / 2, top: screenY - h * scale, width: headWidth, height: hitHeight, anchorX: screenX, anchorY: origin.y + (c.y - h - 8) * scale, walking: walkingNow, routine: c.routineFrame?.kind ?? null } : null;
      if (box !== null) boxes.push(box);
      const station = workingPose ? stations.get(home.id) : undefined;
      // A physical seat outlasts the work state. Keep its placement through
      // settle/stand, including a reassignment to a rest seat while getting up.
      const physicalDesk = c.room === "work" && c.sit > 0 && c.support === null
        ? shown.seats.find(seat => seat.kind === "desk" && distance(c, seat) < .5)
        : undefined;
      const deskSeat = physicalDesk === undefined || workstations === null ? null : workstations.station(physicalDesk, H, workDirection(physicalDesk), TOOL_OF[actor.species], actor.species);
      const options: Figure = { h, x: c.x, y: c.y, pose, direction: c.direction, turn: c.turn, sit: c.sit, work, alpha, shadow: !atDesk, routine, heldProp: c.heldProp, reserveNearHand: c.needsHelp, raisedHand: ease(c.raise), support: c.support, deskSeat, windowSill: c.phase === "window" ? sillOf(c.target) ?? sillOf(c.spot) : null, workstation: station === undefined ? null : { ...station, contactMix: ease(c.phaseTime / 0.8) }, face, shoulderDrop };
      // The name, markers and hit area share the body's seated translation.
      if (box !== null) {
        const offset = placement(actor, options);
        box.left += offset.x * scale;
        box.anchorX += offset.x * scale;
        box.top += offset.y * scale;
        box.anchorY += offset.y * scale;
      }
      const desk = home.kind === "desk" ? shown.desks.find((d) => d.id === home.desk) : undefined;
      if (station !== undefined && desk !== undefined) {
        // At the laptop: chair, body, desk, note and laptop, the paws on the keys, the lid over them.
        layers.push({ room: "work", z: station.chair.ground.y + 0.1, draw: () => figure(actor, { ...options, layer: "body" }) });
        layers.push({ room: "work", z: desk.y + 0.3, draw: () => figure(actor, { ...options, layer: "hands", shadow: false }) });
        layers.push({ room: "work", z: desk.y + 0.4, draw: () => workstations?.drawLid(ctx, station, alpha * wingOpacity(layout, desk.wing)) });
      } else {
        const glowing = needsYouGlow && c.needsHelp;
        const thought = c.cloud, drift = still ? 0 : Math.sin(c.time * 0.35);
        layers.push({
          room: c.room,
          z: c.y,
          draw: () => {
            const drawn = glowing ? glowingFigure(actor, options) : figure(actor, options);
            if (thought > 0) thoughtCloud(drawn.visualX, drawn.visualY, h, c.direction, thought, visibleAlpha, drift);
          },
        });
      }
      // A laptop is on for the whole turn, as long as it is there (while its colleague sits at it); a paper tool has no light.
      const lit = (c.mode === "work" || c.mode === "dependency-wait") && desk !== undefined ? stations.get(home.id) : undefined;
      if (lit !== undefined && lit.tool === "laptop" && desk !== undefined) {
        const lightTime = c.time;
        layers.push({ room: "work", z: desk.y + 0.5, draw: () => laptopLight(lit, lightTime, (toolAlpha.get(home.id) ?? 0) * wingOpacity(layout, desk.wing)) });
      }
    }
    layers.sort((a, b) => a.z - b.z);
    return { layers, boxes, walking };
  };
}
