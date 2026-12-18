// step computes seats, motion, projections and depth order without painting.
// paint reuses the settled shell and draws moving layers in a shared studio.
import { ease, type Places, type SceneActor } from "./colleague-motion.ts";
import { currentClockZone } from "./format.ts";
import { currentLanguage } from "./i18n/index.ts";
import type { Identity } from "./identity.ts";
import { DEFAULT_WANDER_AFTER_S } from "./life.ts";
import { DEFAULT_LIGHTING, lightingTarget, type ResolvedLighting } from "./lighting.ts";
import type { Species } from "./model.ts";
import { neutralPose, samplePose } from "./motion.ts";
import { loadOfficeArt } from "./scene-art.ts";
import type { OfficeArt } from "./scene-art.ts";
import { createSceneCast } from "./scene-cast.ts";
import { createLayerBuilder } from "./scene-layers.ts";
import type { ActorBox, LayerArt, SceneLayer } from "./scene-layers.ts";
import { cameras, placesFor, studioBounds } from "./scene-layout.ts";
import type { Camera } from "./scene-layout.ts";
import { createScenePainter, type Figure } from "./scene-paint.ts";
import type { TeamRug } from "./seats.ts";
import { cell, createSpace, createWaitingSpace, roomAt, slotAt, waitingRowsOf, waitingRoom } from "./space.ts";
import type { Geometry, Layout, RoomName } from "./space.ts";
import type { Plate, StudioLights } from "./studio-paint.ts";
import { STRIP_WIDTH, stripLamp, type StripSlot } from "./strip.ts";
import { TOOL_OF } from "./workstation.ts";
import { projectWall, slots } from "./wall-mount.ts";
import type { WallHits, WallRects, WallView } from "./wall-mount.ts";
import type { Weather } from "./weather.ts";

export type { SceneActor, WaitingPhase } from "./colleague-motion.ts";
export type { Camera } from "./scene-layout.ts";
export { cameras, placesFor } from "./scene-layout.ts";
export type { ActorBox } from "./scene-layers.ts";
export type SceneStats = { needsFrame: boolean; weather: Weather; level: number; layout: Layout; scale: number; origin: { x: number; y: number }; wallRects: WallRects | null; wallHits: WallHits | null; rightWallStart: number | null; waiting: (Camera & { layout: Geometry; rows: number }) | null; actors: ActorBox[]; walking: number; gone: string[]; art: "loading" | "ready" | "failed" };
/**
 * `instant` settles everything at once (the first full list after (re)connecting is not news);
 * `stateTime` is wall-clock seconds, which run on while motion is paused; `wanderAfterS` is the
 * owner's setting for when waiting and resting colleagues start moving; `waitingRows` how many bench
 * rows the seating needs; `showWaiting` whether the waiting room is drawn at all; `needsYouGlow`
 * whether a colleague waiting for the owner stands in a warm light (scene.needs_you_glow);
 * `covered` and `coveredBottom` reserve the header and footer overlays in CSS pixels;
 * `weather` is the panel status. The studio has no weather-dependent art.
 */
export type DrawOptions = { selectedId: string | null; hoverId: string | null; paused: boolean; reducedMotion: boolean; instant?: boolean; stateTime?: number; wanderAfterS?: number; waitingRows?: number; showWaiting?: boolean; needsYouGlow?: boolean; covered?: number; coveredBottom?: number; weather?: Weather; rugs?: readonly TeamRug[]; needsCount?: number; wallView?: WallView | null; lighting?: ResolvedLighting };

// No timestamps from SSE, task inventories or private session data in the
// backdrop key. Only the fields that determine the paint belong here.
function wallKey(view: WallView | null, minutes: number, vip: number) {
  const month = view?.monthly, mcp = view?.mcp, schedule = view?.schedule, quota = view?.quota;
  return [currentLanguage(), view?.screenShare, minutes, vip, view?.rewards, view?.earned,
    month && [month.heading, month.metric, month.todayIndex, month.values.join(","), month.stamps.join("")],
    mcp && [mcp.warningCount, mcp.rows.map(row => [row.tone, row.label, row.count])],
    schedule && [schedule.next, schedule.active, schedule.warnings],
    quota && [quota.mode, quota.text, quota.barPercent, quota.color, quota.stale && [quota.observedAt, currentClockZone()]]];
}

type Frame = { transitioning: boolean; cams: ReturnType<typeof cameras>; plate: Plate; layers: SceneLayer[]; lights: StudioLights | null };

/** One still miniature per update, with the same prepared sprites, poses and tool contacts as the room. */
export function drawStrip(ctx: CanvasRenderingContext2D, painter: ReturnType<typeof createScenePainter>, stations: LayerArt["workstations"],
  slots: readonly StripSlot[], lighting: ResolvedLighting, needsGlow: boolean): void {
  const canvas = ctx.canvas;
  const rect = canvas.getBoundingClientRect();
  if (!rect.width || !rect.height) return;
  const dpr = Math.min(devicePixelRatio || 1, 2);
  const width = Math.round(rect.width * dpr), height = Math.round(rect.height * dpr);
  if (canvas.width !== width) canvas.width = width;
  if (canvas.height !== height) canvas.height = height;
  // The native title bar takes up part of the window height. Scale the cast
  // uniformly and move the tabletop with the paws, even on a shorter canvas.
  const scale = width / STRIP_WIDTH, bottom = height / scale;
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  ctx.imageSmoothingQuality = "high";
  const h = Math.min(100, bottom * .74), y = bottom * .91;
  const top = y - h * .28, edge = y - h * .07;
  const [wall, base, floor, wood, edgeColor] = ({
    day: ["#f8edd5", "#e8d6b6", "#af8b65", "#f7cd8d", "#ce8b48"],
    sunset: ["#ffc482", "#efad72", "#ab6243", "#f8bc6d", "#c47238"],
    night: ["#41364a", "#796052", "#493532", "#be824b", "#8e502e"],
  } as const)[lighting];
  const band = (from: number, to: number, a: string, b: string) => {
    const gradient = ctx.createLinearGradient(0, from, 0, to);
    gradient.addColorStop(0, a);
    gradient.addColorStop(1, b);
    ctx.fillStyle = gradient;
    ctx.fillRect(0, from, STRIP_WIDTH, to - from + 1);
  };
  band(0, bottom, wall, base);
  band(top - 16, top, floor, base);
  for (let x = 12; x < STRIP_WIDTH; x += 46) {
    ctx.fillStyle = "#68412412";
    ctx.fillRect(x, 0, 1, top - 16);
    ctx.fillStyle = "#fff0cd36";
    ctx.fillRect(x + 1, 0, 1, top - 16);
  }
  if (slots.length < 5) painter.prop("monsteraPlant", 24, top + 4, 44);
  if (slots.length < 3) painter.prop("vipShelf", 278, top - 23, 80);

  const figures = slots.map(({ view, x }) => {
    const signal = view.needs?.signal;
    const help = signal === "approval" || signal === "input";
    const work = !view.needs && view.seat === "work";
    const direction = x > 166 ? -1 : 1;
    const seat = work && stations ? stations.station({ x, y }, h, direction, TOOL_OF[view.species], view.species) : null;
    const pose = samplePose({ behavior: help ? "help" : work ? "work" : "rest", seed: view.id });
    const figure: Figure = { x, y, h: view.species === "bird" ? h * .93 : h, pose, direction, shadow: false,
      work, sit: seat ? .55 : 0, deskSeat: seat, workstation: seat && { ...seat, contactMix: 1 },
      raisedHand: help ? 1 : 0, reserveNearHand: help, face: signal === "error" || signal === "lost" ? "puzzled" : null };
    const draw = help && needsGlow ? painter.glowingFigure : painter.figure;
    draw(view, { ...figure, layer: seat ? "body" : "all" });
    return { view, figure, seat };
  });

  band(top, edge, wood, edgeColor);
  band(edge, bottom, edgeColor, floor);
  ctx.fillStyle = "#fff2bd96";
  ctx.fillRect(0, top, STRIP_WIDTH, 1);
  ctx.fillRect(0, edge, STRIP_WIDTH, 1.5);
  ctx.fillStyle = "#81411732";
  for (const x of [0, 111, 246]) ctx.fillRect(x, edge + 4, 79, .8);
  for (const { view, seat, figure } of figures) {
    if (!seat || !stations) continue;
    stations.drawTool(ctx, seat, 1);
    painter.figure(view, { ...figure, layer: "hands" });
    stations.drawLid(ctx, seat, 1);
    if (seat.tool === "laptop") painter.laptopLight(seat, 0, 1);
  }
  ctx.save();
  ctx.translate(STRIP_WIDTH, 0);
  ctx.scale(-1, 1);
  painter.deskLamp({ x: 19, y: edge - 4 }, 42, stripLamp(slots, lighting));
  ctx.restore();
}

/** `loaded`: the art to draw with; left out, the scene loads its own (scene-art.ts). */
export function createOfficeScene(canvas: HTMLCanvasElement, loaded: Promise<OfficeArt> = loadOfficeArt()) {
  const maybe = canvas.getContext("2d");
  if (maybe === null) throw new Error("Canvas 2D is not available");
  const ctx: CanvasRenderingContext2D = maybe;
  const space = createSpace(0);
  const waitingSpace = createWaitingSpace(1);
  const layerArt: LayerArt = { rigs: null, workstations: null };
  let art: OfficeArt["studio"] | null = null;
  let artState: SceneStats["art"] = "loading";
  let width = 0;
  let height = 0;
  let lastTime: number | null = null;
  let lastStateTime: number | null = null;
  let lastStats: SceneStats | null = null;
  let lightLevel = 0, lightFrom = 0, lightTarget = 0, lightStart = 0;
  /** The frame `step` last worked out, for `paint`. */
  let frame: Frame | null = null;
  /** The places of the room size last asked for: placesFor is pure, and the room seldom changes. */
  let places: { key: string; value: Places } | null = null;
  let backdrop: { layer: HTMLCanvasElement; ctx: CanvasRenderingContext2D; roomPlate: (typeof painter)["roomPlate"]; key: string | null } | null = null;
  const ready = (async () => {
    const { studio, rigs: characters, workstations: stations } = await loaded;
    art = studio;
    layerArt.rigs = characters;
    layerArt.workstations = stations;
    artState = "ready";
  })().catch((error: unknown) => {
    artState = "failed";
    throw error;
  });

  function resize(): void {
    const r = canvas.getBoundingClientRect();
    const dpr = Math.min(devicePixelRatio || 1, 2);
    width = r.width;
    height = r.height;
    const pixelWidth = Math.round(width * dpr);
    const pixelHeight = Math.round(height * dpr);
    if (canvas.width !== pixelWidth) canvas.width = pixelWidth;
    if (canvas.height !== pixelHeight) canvas.height = pixelHeight;
  }

  const painterState = { art: () => art, rigs: () => layerArt.rigs };
  const painter = createScenePainter(ctx, painterState);
  let miniature: ReturnType<typeof createScenePainter> | undefined;
  const { roomPlate } = painter;

  /** How many bench rows the waiting room is drawn with now (each frame sets it). */
  let shownRows = 1;
  const { colleagues, homeOf, heldFor, advanceCast } = createSceneCast(() => shownRows);
  const buildLayers = createLayerBuilder(ctx, painter, layerArt, colleagues, homeOf);

  /**
   * Moves the scene on to `time` and works out the frame to show; nothing is drawn. Null while the
   * canvas has no size.
   */
  function step(time: number, cast: readonly SceneActor[], level: number, { selectedId, hoverId, paused, reducedMotion, instant = false, stateTime = time, wanderAfterS = DEFAULT_WANDER_AFTER_S, waitingRows = 1, showWaiting = true, needsYouGlow = true, covered = 0, coveredBottom = 0, weather = "clear", rugs = [], needsCount = 0, wallView = null, lighting = DEFAULT_LIGHTING }: DrawOptions): SceneStats | null {
    if (!width || !height) return null;
    const first = lastTime === null;
    const dt = lastTime === null ? 0 : Math.max(0, Math.min(time - lastTime, 0.05));
    const elapsedDt = lastStateTime === null ? 0 : Math.max(0, stateTime - lastStateTime);
    lastTime = time;
    lastStateTime = stateTime;
    const still = paused || reducedMotion || instant;
    const target = lightingTarget(lighting);
    if (target !== lightTarget) {
      lightFrom = lightLevel;
      lightTarget = target;
      lightStart = time;
    }
    if (still || first) lightLevel = target;
    else if (lightLevel !== target) lightLevel = lightFrom + (target - lightFrom) * ease((time - lightStart) / .55);
    const lightTransitioning = Math.abs(target - lightLevel) > .001;
    if (!lightTransitioning) lightLevel = target;
    const step = still ? 0 : dt;
    const wantedCast = showWaiting ? cast : cast.filter(actor => actor.waiting !== "arrival");
    const wanted = new Set(wantedCast.map((actor) => actor.id));
    const held = heldFor(wantedCast, hoverId, selectedId);
    const present = [...colleagues.values()].filter(c => wanted.has(c.id) && c.room === "waiting");
    const visibleRows = Math.max(waitingRows, ...present.map(c => 1 + (homeOf(c).waitingRow ?? 0)));
    // Time before the request (e.g. a sleeping empty scene) does not count
    // toward the new debounce or empty-slot deadline.
    const layout = space.update(level, lastStats?.layout.wanted === level ? elapsedDt : 0, { instant: still || first });
    const waitingLayout = waitingSpace.update(visibleRows, step, { instant: still || first });
    shownRows = Math.max(visibleRows, Math.ceil(waitingRowsOf(waitingLayout) - .01));
    const merged = new Set<number>();
    for (const rug of rugs) if (rug.span === 2) {
      const { col, row } = cell(rug.slot);
      merged.add(slotAt(col + 1, row));
    }
    const shownLevel = Math.max(level, layout.level);
    const shown = roomAt(shownLevel, merged);
    const shownWaiting = waitingRoom(shownRows);
    const cams = cameras(width, height, layout, showWaiting ? waitingLayout : null, covered, coveredBottom);
    const bounds = studioBounds(layout, showWaiting ? waitingLayout : null);
    const placesKey = [shownLevel, showWaiting, ...merged].join(",");
    if (places?.key !== placesKey) places = { key: placesKey, value: placesFor(shown, shownLevel, showWaiting) };
    const spots = places.value;
    const { gone } = advanceCast({ wantedCast, wanted, held, focused: [hoverId, selectedId], level: shownLevel, layout, spots, seats: shown.seats,
      dt, step, elapsedDt, still, instant, reduced: reducedMotion && !paused, wanderAfterS, showWaiting,
      brewSpot: layerArt.rigs?.brewSpot, handoffMark: layerArt.rigs?.handoffMark });
    const needs = wallView?.vipCount ?? needsCount;
    const { layers, boxes, walking, cafeBottom, lights } = buildLayers({ cams, layout, bounds, waitingLayout, shown, shownWaiting, wanted, still, step, needsYouGlow, lightLevel, needs });
    const wall = art && slots(bounds, art.wallBoards.data.frames, showWaiting);
    const projected = wall ? projectWall(wall, cams.work) : { wallRects: null, wallHits: null, rightWallStart: null };
    const clock = new Date(stateTime * 1000);
    const minutes = clock.getHours() * 60 + clock.getMinutes();
    const doorOpen = showWaiting && [...colleagues.values()].some(c => c.room === "waiting" && (c.departure?.stage === "approach" || c.departure?.stage === "out"));
    frame = { transitioning: layout.transitioning || (showWaiting && waitingLayout.transitioning), cams, plate: { bounds, layout, wall, lounge: showWaiting, cafeBottom, doorOpen, minutes, needs, view: wallView, rugs, merged, level: shownLevel }, layers, lights };
    // Even when the last hit target disappears, its figure can still be fading out.
    const needsFrame = wantedCast.length > 0 || colleagues.size > 0 || layout.transitioning || layout.wanted !== layout.level
      || (showWaiting && waitingLayout.transitioning) || lightTransitioning;
    lastStats = { needsFrame, weather, level: layout.level, layout, scale: cams.work.scale, origin: cams.work.origin, ...projected, waiting: cams.waiting === null ? null : { ...cams.waiting, layout: waitingLayout, rows: waitingLayout.rows }, actors: boxes, walking, gone, art: artState };
    return lastStats;
  }

  /** Draws the frame `step` last worked out: the studio, then every piece and figure from the back to the front. */
  function paint(): void {
    if (frame === null || !width || !height) return;
    const { cams, plate, layers, lights } = frame;
    const dpr = canvas.width / width;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    const inRoom = (target: CanvasRenderingContext2D, name: RoomName, work: () => void) => {
      const cam = name === "waiting" ? cams.waiting : cams.work;
      if (cam === null) return;
      target.save();
      target.setTransform(dpr * cam.scale, 0, 0, dpr * cam.scale, dpr * cam.origin.x, dpr * cam.origin.y);
      work();
      target.restore();
    };
    const rooms = (target: CanvasRenderingContext2D, drawPlate: typeof roomPlate) =>
      inRoom(target, "work", () => drawPlate(plate));
    if (art === null || frame.transitioning) rooms(ctx, roomPlate);
    else {
      const { bounds, layout, lounge, doorOpen, minutes, needs, view, rugs, level } = plate;
      const key = JSON.stringify([canvas.width, canvas.height, width, height, cams.work, bounds, layout.height, level,
        lounge, plate.cafeBottom, doorOpen, wallKey(view, minutes, needs), rugs]);
      // Use the same compositing path for the first still frame and every
      // repeat. Drawing antialiased clock hands directly on the main canvas
      // and later copying a layer can change edge pixels between frames.
      const layer = backdrop?.key === key ? backdrop.layer : keepBackdrop(key, rooms);
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.drawImage(layer, 0, 0);
      ctx.restore();
    }
    // The lounge has a translated origin but shares the floor and depth order.
    for (const layer of layers) inRoom(ctx, layer.room, layer.draw);
    if (lights) {
      painter.ambient(canvas, lightLevel, mask => inRoom(mask, "work", () => painter.cutout(mask, plate, lights)));
      inRoom(ctx, "work", () => painter.illuminate(plate, lights, Math.min(1, lightLevel * 1.15)));
    }
  }

  /** Draws the shell, rugs and boards on the canvas they are kept on (`rooms` draws them into a context with its painter), to be copied from there while `key` holds. */
  function keepBackdrop(key: string, rooms: (target: CanvasRenderingContext2D, plate: typeof roomPlate) => void): HTMLCanvasElement {
    if (backdrop === null) {
      const layer = document.createElement("canvas");
      const maybe = layer.getContext("2d");
      if (maybe === null) throw new Error("Canvas 2D is not available");
      backdrop = { layer, ctx: maybe, roomPlate: createScenePainter(maybe, painterState).roomPlate, key: null };
    }
    const { layer, ctx: kept } = backdrop;
    // Not kept for anything until it is drawn in full.
    backdrop.key = null;
    if (layer.width !== canvas.width || layer.height !== canvas.height) {
      layer.width = canvas.width;
      layer.height = canvas.height;
    } else {
      kept.setTransform(1, 0, 0, 1, 0, 0);
      kept.clearRect(0, 0, layer.width, layer.height);
    }
    kept.imageSmoothingEnabled = true;
    kept.imageSmoothingQuality = "high";
    rooms(kept, backdrop.roomPlate);
    backdrop.key = key;
    return layer;
  }

  /** One frame of a scene on screen: `step`, then `paint`. */
  function draw(time: number, cast: readonly SceneActor[], level: number, options: DrawOptions): SceneStats | null {
    const stats = step(time, cast, level, options);
    if (stats !== null) paint();
    return stats;
  }

  const portraitPose = neutralPose();
  resize();
  return {
    ready,
    resize,
    step,
    paint,
    draw,
    drawStrip(canvas: HTMLCanvasElement, slots: readonly StripSlot[], lighting: ResolvedLighting, needsGlow: boolean) {
      const target = canvas.getContext("2d");
      if (!target) throw new Error("Canvas 2D is not available");
      miniature ??= createScenePainter(target, painterState);
      drawStrip(target, miniature, layerArt.workstations, slots, lighting, needsGlow);
    },
    stats: () => lastStats,
    /** A portrait image URL for the list and cards, or null until the art is ready. */
    portrait: (species: Species, identity: Identity) => (layerArt.rigs === null ? null : layerArt.rigs.portrait(species, identity, portraitPose)),
  };
}
