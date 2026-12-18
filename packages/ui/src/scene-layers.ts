// Assemble the depth-sorted furniture and figure layers, and their screen-space hit targets.
import { DOOR_S, ease, H, heightOf, workDirection } from "./colleague-motion.ts";
import type { Colleague } from "./colleague-motion.ts";
import type { Rigs } from "./rig.ts";
import type { RoutineKind } from "./routines.ts";
import { physicalDesk, seatSit } from "./scene-cast.ts";
import type { Camera, OfficeCamera } from "./scene-layout.ts";
import type { createScenePainter, Figure } from "./scene-paint.ts";
import { advancePose } from "./scene-pose.ts";
import { depthScale, loungeStart, waitingRow, waitingRowVisible, wingOpacity } from "./space.ts";
import type { Furnishing, Geometry, Layout, RoomName, Seat, Wing } from "./space.ts";
import type { StudioLights } from "./studio-paint.ts";
import { TOOL_OF } from "./workstation.ts";
import type { Station, Workstations } from "./workstation.ts";

/** `routine`: the routine in progress, if any (routines.ts). */
export type ActorBox = { id: string; room: RoomName; left: number; top: number; width: number; height: number; anchorX: number; anchorY: number; walking: boolean; atDesk: boolean; routine: RoutineKind | null };

export type SceneLayer = { room: RoomName; z: number; draw: () => void };
export type LayerArt = { rigs: Rigs | null; workstations: Workstations | null };
type LayerFrame = {
  cams: { work: OfficeCamera; waiting: Camera | null };
  layout: Layout;
  waitingLayout: Geometry;
  shown: Wing;
  shownWaiting: Pick<Wing, "furnishings">;
  wanted: ReadonlySet<string>;
  bounds: Geometry;
  still: boolean;
  step: number;
  needsYouGlow: boolean;
  lightLevel?: number;
  needs?: number;
};

const usesLamp = (c: Colleague) => c.mode === "work" || c.mode === "dependency-wait" || c.needsHelp || c.mode === "hold";

export function createLayerBuilder(
  ctx: CanvasRenderingContext2D,
  painter: ReturnType<typeof createScenePainter>,
  art: LayerArt,
  colleagues: ReadonlyMap<string, Colleague>,
  homeOf: (c: Colleague) => Seat,
) {
  const { prop, laptopLight, placement, figure, glowingFigure, thoughtCloud } = painter;

  return function buildLayers({ cams, layout, waitingLayout, shown, shownWaiting, wanted, bounds, still, step, needsYouGlow, lightLevel = 0 }: LayerFrame) {
    const { rigs, workstations } = art;
    const layers: SceneLayer[] = [];
    const lights: StudioLights | null = lightLevel > .001 ? { lamps: [], seats: [] } : null;
    for (const item of shown.furnishings) {
      const alpha = wingOpacity(layout, item.wing);
      layers.push({ room: "work", z: item.z, draw: () => prop(item.kind, item.x, item.y, item.width, alpha) });
      if (item.kind === "armchair") {
        const sitter = [...colleagues.values()].find(c => c.support?.furniture === item);
        if (sitter) layers.push({ room: "work", z: sitter.y + .1, draw: () => prop(item.kind, item.x, item.y, item.width, alpha, true) });
      }
    }
    layers.push({ room: "work", z: 694, draw: () => painter.railing(bounds) });
    const plantY = bounds.height > 1600 ? 1245 : 1145;
    layers.push({ room: "work", z: plantY, draw: () => prop("monsteraPlant", bounds.left + 205, plantY, 184) });
    for (const [kind, dx, y, width] of [["coatRack", 455, 765, 95], ["rubberPlant", 520, 733, 100]] as const) {
      layers.push({ room: "work", z: y, draw: () => prop(kind, bounds.right - dx, y, width) });
    }
    // Keep a stool and its table through a coffee trip or the last frames of standing up.
    const occupied = new Set<Furnishing>();
    for (const c of colleagues.values()) {
      if (c.support) occupied.add(c.support.furniture);
      if (wanted.has(c.id) && !c.departure) {
        const home = homeOf(c);
        if (home.support) occupied.add(home.support.furniture);
      }
    }
    // Both stools at the first table stay out even in an empty office.
    const primary = waitingRow(0).seats[0]!.support!.furniture.table!;
    let cafeBottom = 0;
    for (const stool of occupied) if (stool.table) occupied.add(stool.table);
    for (const item of shownWaiting.furnishings) {
      if (item.waitingRow !== undefined && !waitingRowVisible(waitingLayout, item.waitingRow)) continue;
      if (item.waitingRow !== undefined && (item.table ?? item) !== primary && !occupied.has(item)) continue;
      if (item.waitingRow !== undefined || item.kind === "floorLamp") cafeBottom = Math.max(cafeBottom, item.y);
      if (lights && cams.waiting && item.kind === "floorLamp") {
        painter.addLamp(lights, "floorLamp", { x: loungeStart(layout) + item.x, y: item.y }, item.width);
      }
      layers.push({ room: "waiting", z: item.z, draw: () => prop(item.kind, item.x, item.y, item.width) });
    }
    // Desks, chairs and work tools are separate pieces, so a working colleague sits on a chair behind
    // the desk top and its paws can go on its tool. A desk's tool is its sitting colleague's: it comes
    // as the colleague sits down and goes as it gets up, walks off or fades, so an empty desk has none.
    const stations = new Map<string, Station>();
    const sitters = new Map<string, Colleague>();
    // The allocator can give a sitter a lounge seat before it gets up.
    // Keep the tool and the arm layers tied to the chair still supporting it.
    const physicalDesks = new Map<Colleague, Seat>();
    const litDesks = lights && new Set<string>();
    for (const c of colleagues.values()) {
      const seat = physicalDesk(c, shown.seats);
      if (!seat) continue;
      physicalDesks.set(c, seat);
      sitters.set(seat.id, c);
      if (litDesks && seat.desk && wanted.has(c.id) && usesLamp(c)) litDesks.add(seat.desk);
    }
    /** How much of a desk's tool shows (each colleague's drawn opacity is set below, before any layer is drawn). */
    const toolAlpha = new Map<string, number>();
    for (const desk of shown.desks) {
      if (desk.vip) {
        const placement = painter.vipPlacement(desk);
        if (lights && placement && litDesks?.has(desk.id)) painter.addLamp(lights, "deskLamp", placement.mount, placement.width);
        layers.push({ room: "work", z: desk.y, draw: () => painter.vipDesk(desk, placement) });
        continue;
      }
      const alpha = wingOpacity(layout, desk.wing);
      const lamp = workstations?.lampMount(desk), width = 76 * (desk.scale ?? 1);
      if (lights && lamp && litDesks?.has(desk.id)) painter.addLamp(lights, "deskLamp", lamp, width, alpha);
      layers.push({ room: "work", z: desk.y, draw: () => {
        if (!workstations || !lamp) return prop("desk", desk.x, desk.y, desk.width, alpha);
        workstations.drawDesk(ctx, desk, alpha);
        prop("deskLamp", lamp.x, lamp.y, width, alpha);
      } });
    }
    if (workstations !== null)
      for (const seat of shown.seats.filter((s) => s.kind === "desk")) {
        const desk = shown.desks.find((d) => d.id === seat.desk)!;
        const sitter = sitters.get(seat.id);
        const station = workstations.station(seat, H * (desk.scale ?? 1), workDirection(seat), sitter === undefined ? "laptop" : TOOL_OF[sitter.data.species], sitter?.data.species);
        stations.set(seat.id, station);
        // The front feet extend past a standing colleague's floor point.
        // Sort the chair at the cushion so the back stays behind them at sit=0.
        layers.push({ room: "work", z: station.chair.seat.y, draw: () => workstations.drawChair(ctx, station, wingOpacity(layout, seat.wing)) });
        layers.push({ room: "work", z: desk.y + 0.2, draw: () => workstations.drawTool(ctx, station, (toolAlpha.get(seat.id) ?? 0) * wingOpacity(layout, seat.wing)) });
      }
    const boxes: ActorBox[] = [];
    let walking = 0;
    for (const c of colleagues.values()) {
      const cam = c.room === "waiting" ? cams.waiting : cams.work;
      if (cam === null || c.departure?.stage === "gone") continue;
      const actor = c.data;
      const home = homeOf(c);
      const chair = physicalDesks.get(c);
      const desk = chair && shown.desks.find(d => d.id === chair.desk);
      // The first foreground seat lies inside the walking ramp. Blend into
      // the station's exact scale as the body lowers onto the cushion.
      const walkingScale = c.room === "work" ? depthScale(c.y) : 1;
      const scaleAtSeat = chair && desk ? ease(c.sit / seatSit(chair)) : 0;
      const h = heightOf(actor.species) * (walkingScale + ((desk?.scale ?? 1) - walkingScale) * scaleAtSeat);
      const peer = c.peerId === null ? undefined : colleagues.get(c.peerId);
      const { pose, walkingNow, workingPose, work, routine, face, shoulderDrop } = advancePose(c, home, peer, h, rigs, step, still);
      if (walkingNow) walking++;
      const zone = c.room === "work" && !c.departure ? wingOpacity(layout, chair?.wing ?? (home.kind === "wait" ? 0 : home.wing)) : 1;
      // Through a door: fading out at one side, in at the other; out of the front door: fading away.
      const doorAlpha = c.portal === null || c.portal.stage === "approach" ? 1 : c.portal.stage === "out" ? 1 - ease(c.portal.age / DOOR_S) : ease(c.portal.age / DOOR_S);
      const exitAlpha = c.departure?.stage === "out" ? 1 - ease(c.departure.age / DOOR_S) : 1;
      const visibleAlpha = ease((zone - 0.2) / 0.8) * c.visible * doorAlpha * exitAlpha;
      // A session with no signal is drawn in full: its blank stare and empty cloud (with the "?" marker)
      // say it now; a fade made that face unreadable. Other faded figures (a scheduled task's stand-in) stay faded.
      const alpha = visibleAlpha * (actor.faded && actor.state !== "unknown" ? 0.55 : 1);
      const atDesk = chair !== undefined;
      if (atDesk) {
        const carried = routine?.kind === "tidy-walk-carry" ? routine.studio!.mix : 0;
        toolAlpha.set(chair.id, ease(c.sit / seatSit(chair)) * alpha * (1 - carried));
      }
      const { origin, scale } = cam;
      const screenX = origin.x + c.x * scale;
      const screenY = origin.y + c.y * scale;
      const headWidth = Math.max(23, h * 0.56 * scale);
      const hitHeight = atDesk ? h * 0.54 * scale : h * 0.92 * scale;
      const box: ActorBox | null = alpha > 0.08 && wanted.has(c.id) && c.mode !== "departed" ? { id: c.id, room: c.room, left: screenX - headWidth / 2, top: screenY - h * scale, width: headWidth, height: hitHeight, anchorX: screenX, anchorY: origin.y + (c.y - h - 8) * scale, walking: walkingNow, atDesk, routine: c.routineFrame?.kind ?? null } : null;
      if (box !== null) boxes.push(box);
      const deskSeat = atDesk ? stations.get(chair.id) ?? null : null;
      const laptopOn = (c.mode === "work" || c.mode === "dependency-wait") && deskSeat?.tool === "laptop";
      const station = workingPose ? deskSeat : null;
      const options: Figure = { h, x: c.x, y: c.y, pose, direction: c.direction, turn: c.turn, sit: c.sit, work, alpha, shadow: !atDesk, routine, heldProp: c.heldProp, reserveNearHand: c.needsHelp, raisedHand: ease(c.raise), raiseFrom: c.raiseFrom ?? null, support: c.support, deskSeat, workstation: station === null ? null : { ...station, contactMix: ease(c.phaseTime / 0.8) }, face, shoulderDrop };
      // The name, markers and hit area share the body's seated translation.
      if (box !== null) {
        const offset = placement(actor, options);
        if (lights && atDesk && usesLamp(c)) {
          lights.seats.push({ x: c.x + offset.x, y: c.y + offset.y, h, alpha: toolAlpha.get(chair.id)!,
            laptop: laptopOn ? deskSeat.indicator : null });
        }
        box.left += offset.x * scale;
        box.anchorX += offset.x * scale;
        box.top += offset.y * scale;
        box.anchorY += offset.y * scale;
      }
      const paintFigure = needsYouGlow && (c.needsHelp || c.mode === "hold") ? glowingFigure : figure;
      const thought = c.cloud, drift = still ? 0 : Math.sin(c.time * 0.35);
      const finishFigure = (part: Figure) => {
        const drawn = paintFigure(actor, part);
        if (thought > 0) thoughtCloud(drawn.visualX, drawn.visualY, h, c.direction, thought, visibleAlpha, drift);
      };
      if (deskSeat !== null && desk !== undefined && chair !== undefined) {
        layers.push({ room: "work", z: deskSeat.chair.ground.y + 0.1, draw: () => paintFigure(actor, { ...options, layer: "body" }) });
        layers.push({ room: "work", z: desk.y + 0.3, draw: () => finishFigure({ ...options, layer: "hands", shadow: false }) });
        layers.push({ room: "work", z: desk.y + 0.4, draw: () => workstations?.drawLid(ctx, deskSeat, (toolAlpha.get(chair.id) ?? 0) * wingOpacity(layout, desk.wing)) });
        // A laptop is lit only while its own sitter is working.
        if (laptopOn) {
          const lightTime = c.time;
          layers.push({ room: "work", z: desk.y + 0.5, draw: () => laptopLight(deskSeat, lightTime, (toolAlpha.get(chair.id) ?? 0) * wingOpacity(layout, desk.wing)) });
        }
      } else {
        // The paws share a floor line. Paint the holder (including its grip)
        // first so the opposite paw overlaps the other end in either roster order.
        const holder = c.handoff?.stage === "exchange" && routine &&
          (c.handoff.role === "give" ? routine.progress <= .5 : routine.progress > .5);
        layers.push({ room: c.room, z: holder ? c.y - .01 : c.y, draw: () => finishFigure(options) });
      }
    }
    layers.sort((a, b) => a.z - b.z);
    return { layers, boxes, walking, cafeBottom, lights };
  };
}
