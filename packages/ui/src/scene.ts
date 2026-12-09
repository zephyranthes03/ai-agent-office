// The office canvas. It draws what it is given — already judged sessions with their seats — and owns
// only presentation: the motion clock, each colleague's walk between places (the art run's
// flow-life-v3: stand up, walk around the furniture (paths.ts), turn, settle), their activities (rest, stroll, window,
// chat; life.ts), the small routines once they have arrived (flow-life-v5: typing with paws on the
// laptop's keys, a newspaper or tea at rest, a sip on a stroll; routines.ts), fades and the rooms'
// growth. Furniture is drawn by its depth on the floor: a chair, the colleague on it, the desk, the
// note and laptop, the paws on the keys, the lid; a sofa covers whoever walks behind it, and a coffee
// corner's rug lies on the floor under its table and stools. A resting body sits on its cushion
// (flow-life-v5): lifted onto it as it sits down, kept there until it has stood up, and a state change
// while half seated only finishes that movement. States keep their meaning: a waiting colleague keeps
// its marker and help gesture while it strolls.
//
// Two rooms (flow-life-v5, 2026-10-31): the office, and below it the waiting room, each with its own
// camera. A session only opened sits on a bench there until its first prompt, then walks out through
// the waiting room's back door and in through the office's front door to its desk; a session going
// home walks the other way, sits on a bench a moment, and leaves by the waiting room's front door.
// Between the doors a colleague is carried, unseen: no path crosses the gap. The waiting room can be
// switched off, in which case nobody waits or leaves on screen. Without the preview art it draws the
// same rooms and colleagues as plain shapes, so the scene and its markers keep working.
//
// A frame is two steps. `step` moves everything on by the time given and works out what the frame
// shows: who is where, in which pose, and where each name and hit area goes. It never touches the
// canvas. `paint` draws the frame `step` last worked out. `draw` does both, which is what a page
// showing the scene wants every frame; whoever only needs the scene to move on (many frames at once,
// or frames nobody will see) calls `step` alone. The art comes from scene-art.ts: a scene loads its
// own unless it is handed one that several scenes share. The walls, floors and window are the same
// from frame to frame while the rooms keep their size, so `paint` draws them once on a canvas of
// their own and copies them from there; while a room grows or shrinks it draws them piece by piece.
import type { Colleague, Places, SceneActor } from "./colleague-motion.ts";
import type { Identity } from "./identity.ts";
import { DEFAULT_WANDER_AFTER_S } from "./life.ts";
import type { Species } from "./model.ts";
import { neutralPose } from "./motion.ts";
import { loadOfficeArt } from "./scene-art.ts";
import type { OfficeArt } from "./scene-art.ts";
import { createSceneCast } from "./scene-cast.ts";
import { createLayerBuilder } from "./scene-layers.ts";
import type { ActorBox, LayerArt, SceneLayer } from "./scene-layers.ts";
import { archAt, cameras, mullionsAt, placesFor } from "./scene-layout.ts";
import type { Arch, Camera, Mullion, OfficeCamera } from "./scene-layout.ts";
import { createScenePainter } from "./scene-paint.ts";
import type { SpaceArt } from "./scene-paint.ts";
import { archSpan, createSpace, createWaitingSpace, geometry, roomAt, WAITING_ROW_DEPTH, waitingGeometry, waitingRoom, waitingSurface, workSurface } from "./space.ts";
import type { Geometry, Layout, RoomName } from "./space.ts";
import type { Weather } from "./weather.ts";
import { createWindows } from "./windows.ts";
import type { Scenery, Sky } from "./windows.ts";

const ROOM_NAMES = ["work", "waiting"] as const;
/** How long the view outside takes to change to another weather. */
const WEATHER_FADE_S = 3;

export type { SceneActor, WaitingPhase } from "./colleague-motion.ts";
export type { Camera } from "./scene-layout.ts";
export { cameras, placesFor } from "./scene-layout.ts";
export type { ActorBox } from "./scene-layers.ts";
/**
 * `origin` and `scale` are the office's camera, `wall` and `mount` how its side walls and what hangs on
 * them are drawn in it (scene-layout.ts), `arch` its rear wall's window as drawn (room units);
 * `waiting` the waiting room's camera, null while it is
 * switched off. `gone`: colleagues whose departure finished this frame (they walked out of the front door).
 */
export type SceneStats = { needsFrame: boolean; weather: Weather; level: number; layout: Layout; scale: number; origin: { x: number; y: number }; wall: number; mount: number; arch: Arch; waiting: (Camera & { layout: Geometry; rows: number }) | null; actors: ActorBox[]; walking: number; gone: string[]; art: "loading" | "ready" | "failed" };
/**
 * `instant` settles everything at once (the first full list after (re)connecting is not news);
 * `stateTime` is wall-clock seconds, which run on while motion is paused; `wanderAfterS` is the
 * owner's setting for when waiting and resting colleagues start moving; `waitingRows` how many bench
 * rows the seating needs; `showWaiting` whether the waiting room is drawn at all; `needsYouGlow`
 * whether a colleague waiting for the owner stands in a warm light (scene.needs_you_glow); `covered`
 * how far down the canvas the page's header reaches (CSS pixels), kept clear of the office;
 * `weather` what the window looks out on (weather.ts), clear when left out.
 */
export type DrawOptions = { selectedId: string | null; hoverId: string | null; paused: boolean; reducedMotion: boolean; instant?: boolean; stateTime?: number; wanderAfterS?: number; waitingRows?: number; showWaiting?: boolean; needsYouGlow?: boolean; covered?: number; weather?: Weather };

/** What `step` worked out for `paint`: the rooms as they are drawn in their cameras, the window, and every piece and figure by depth. */
type Frame = { cams: { work: OfficeCamera; waiting: Camera | null }; layout: Layout; waitingLayout: Geometry; arch: Arch; mullions: Mullion[]; sky: Sky; layers: SceneLayer[] };

/** `loaded`: the art to draw with; left out, the scene loads its own (scene-art.ts). */
export function createOfficeScene(canvas: HTMLCanvasElement, loaded: Promise<OfficeArt> = loadOfficeArt()) {
  const maybe = canvas.getContext("2d");
  if (maybe === null) throw new Error("Canvas 2D is not available");
  const ctx: CanvasRenderingContext2D = maybe;
  const space = createSpace(0);
  const waitingSpace = createWaitingSpace(1);
  const layerArt: LayerArt = { rigs: null, workstations: null };
  let art: SpaceArt | null = null;
  let artState: SceneStats["art"] = "loading";
  let width = 0;
  let height = 0;
  let lastTime: number | null = null;
  let lastStateTime: number | null = null;
  let lastStats: SceneStats | null = null;
  /** The frame `step` last worked out, for `paint`. */
  let frame: Frame | null = null;
  /** The places of the room size and window last asked for: placesFor is pure, and the room seldom changes. */
  let places: { key: string; value: Places } | null = null;
  /**
   * The rooms' walls and floors with the window, kept on a canvas of their own as large as the scene's
   * (made when first needed): a frame copies them from there instead of drawing some hundreds of
   * pieces again, for as long as `key` — the canvas's size, the cameras, the rooms' sizes, the window,
   * its view and the weather — stays what they were drawn for. Only with the art.
   */
  let backdrop: { layer: HTMLCanvasElement; ctx: CanvasRenderingContext2D; roomPlate: (typeof painter)["roomPlate"]; key: string | null } | null = null;
  /** What the frame before this one needed its walls drawn for: they are kept once two frames in a row need the same, so rooms that are changing their size are drawn piece by piece as ever. */
  let lastBackdropKey: string | null = null;
  let scenery: Scenery = "forest";
  /** The weather outside, fading from one to the next when it changes. */
  let sky: Sky = { from: "clear", to: "clear", mix: 1 };

  const ready = (async () => {
    const { views, rigs: characters, workstations: stations, ...space } = await loaded;
    const windows = createWindows(views);
    windows.setScenery(scenery);
    art = { ...space, windows };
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
  const { roomPlate, plainArch } = painter;

  /** How many bench rows the waiting room is drawn with now (each frame sets it). */
  let shownRows = 1;
  const { colleagues, homeOf, heldFor, advanceCast } = createSceneCast(() => shownRows);
  const buildLayers = createLayerBuilder(ctx, painter, layerArt, colleagues, homeOf);

  /**
   * Moves the scene on to `time` and works out the frame to show; nothing is drawn. Null while the
   * canvas has no size.
   */
  function step(time: number, cast: readonly SceneActor[], level: number, { selectedId, hoverId, paused, reducedMotion, instant = false, stateTime = time, wanderAfterS = DEFAULT_WANDER_AFTER_S, waitingRows = 1, showWaiting = true, needsYouGlow = true, covered = 0, weather = "clear" }: DrawOptions): SceneStats | null {
    if (!width || !height) return null;
    const dt = lastTime === null ? 0 : Math.max(0, Math.min(time - lastTime, 0.05));
    const elapsedDt = lastStateTime === null ? 0 : Math.max(0, stateTime - lastStateTime);
    lastTime = time;
    lastStateTime = stateTime;
    const still = paused || reducedMotion || instant;
    const step = still ? 0 : dt;
    // A new weather fades in over the one shown most; held still, it is there at once.
    if (weather !== sky.to) sky = { from: sky.mix < 0.5 ? sky.from : sky.to, to: weather, mix: 0 };
    sky = { ...sky, mix: still ? 1 : Math.min(1, sky.mix + step / WEATHER_FADE_S) };
    const room = roomAt(level);
    // Without the waiting room nobody waits or leaves on screen.
    const wantedCast = showWaiting ? cast : cast.filter((actor) => actor.waiting === undefined);
    const wanted = new Set(wantedCast.map((actor) => actor.id));
    const held = heldFor(wantedCast, hoverId, selectedId);
    // A colleague still out in a wing keeps that wing open until it is back; one still on a far bench row keeps that row.
    // One on its way out of the front door (past its last sit on the bench) asks for no row: the door is below the last
    // row's threshold, and a room that grew for the walk would shrink the picture for a moment (owner, 2026-11-01).
    let visibleLevel = level;
    const outside = (c: Colleague, b: Geometry) => c.x < b.left || c.x > b.right || c.y > b.height;
    while ([...colleagues.values()].some((c) => wanted.has(c.id) && c.room === "work" && c.departure?.stage !== "gone" && outside(c, geometry(visibleLevel)))) visibleLevel++;
    const rowsNeeded = (y: number) => 1 + Math.max(0, Math.ceil((y - (waitingGeometry(1).height - 77)) / WAITING_ROW_DEPTH));
    const visibleRows = Math.max(waitingRows, ...[...colleagues.values()].filter((c) => wanted.has(c.id) && c.room === "waiting" && (c.departure === null || c.departure.stage === "wait")).map((c) => rowsNeeded(c.y)));
    const layout = space.update(visibleLevel, step, { instant: still });
    const waitingLayout = waitingSpace.update(visibleRows, step, { instant: still });
    shownRows = Math.max(visibleRows, Math.ceil(1 + (waitingLayout.height - waitingGeometry(1).height) / WAITING_ROW_DEPTH - 0.01));
    const shown = roomAt(Math.max(visibleLevel, layout.level, layout.wanted));
    const shownWaiting = waitingRoom(shownRows);
    const cams = cameras(width, height, layout, showWaiting ? waitingLayout : null, covered);
    // The window spots stand before the window the room has at its seating's size, in this camera.
    const span = archSpan(workSurface(geometry(level)), cams.work.wall);
    const placesKey = `${level} ${span.left.x} ${span.left.y} ${span.right.x} ${span.right.y} ${span.base}`;
    if (places?.key !== placesKey) places = { key: placesKey, value: placesFor(room, level, span) };
    const spots = places.value;
    const { gone, sillOf } = advanceCast({ wantedCast, wanted, held, level, spots, dt, step, elapsedDt, still, instant, wanderAfterS });

    const arch = archAt(layout, cams.work, width);
    const mullions = mullionsAt(layout, cams.work, width);
    const { layers, boxes, walking } = buildLayers({ cams, layout, waitingLayout, shown, shownWaiting, wanted, sillOf, still, step, needsYouGlow });
    frame = { cams, layout, waitingLayout, arch, mullions, sky, layers };
    // Even when the last hit target disappears, its figure can still be fading out.
    const needsFrame = wantedCast.length > 0 || colleagues.size > 0 || layout.transitioning || layout.wanted !== layout.level
      || (showWaiting && waitingLayout.transitioning) || sky.mix < 1;
    lastStats = { needsFrame, weather: sky.to, level: layout.level, layout, scale: cams.work.scale, origin: cams.work.origin, wall: cams.work.wall, mount: cams.work.mount, arch, waiting: cams.waiting === null ? null : { ...cams.waiting, layout: waitingLayout, rows: waitingLayout.rows }, actors: boxes, walking, gone, art: artState };
    return lastStats;
  }

  /** Draws the frame `step` last worked out: the rooms' walls and floors, the window over them, then every piece and figure from the back to the front. */
  function paint(): void {
    if (frame === null || !width || !height) return;
    const { cams, layout, waitingLayout, arch, mullions, sky: shownSky, layers } = frame;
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
    /** Both rooms' walls and floors into `target`, with the painter of that canvas; the window over the office's walls, so its frame finishes the opening along the side walls' edges. */
    const rooms = (target: CanvasRenderingContext2D, plate: typeof roomPlate) => {
      inRoom(target, "work", () => {
        plate(workSurface(layout), cams.work.wall);
        if (art === null) plainArch(arch, mullions);
        else art.windows.draw(target, arch, mullions, shownSky);
      });
      inRoom(target, "waiting", () => plate(waitingSurface(waitingLayout)));
    };
    if (art === null) rooms(ctx, roomPlate);
    else {
      const { work, waiting } = cams;
      let key = `${canvas.width},${canvas.height},${width},${height}|${work.scale},${work.origin.x},${work.origin.y},${work.wall},${work.mount},${work.window.height}`
        + (waiting === null ? "|off" : `|${waiting.scale},${waiting.origin.x},${waiting.origin.y}`)
        + `|${layout.left},${layout.right},${layout.height}|${waitingLayout.left},${waitingLayout.right},${waitingLayout.height}`
        + `|${arch.left.x},${arch.left.y},${arch.right.x},${arch.right.y},${arch.base},${arch.cx},${arch.cy},${arch.rx},${arch.ry},${arch.slope},${arch.crown},${arch.rim},${arch.scale}`
        + `|${art.windows.scenery()},${shownSky.from},${shownSky.to},${shownSky.mix}`;
      for (const bar of mullions) key += `|${bar.x},${bar.alpha}`;
      if (backdrop?.key !== key && key === lastBackdropKey) keepBackdrop(key, rooms);
      lastBackdropKey = key;
      if (backdrop?.key === key) {
        // The kept canvas has the scene's size and was drawn with the same transforms, so this is a copy pixel by pixel.
        ctx.save();
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.drawImage(backdrop.layer, 0, 0);
        ctx.restore();
      } else rooms(ctx, roomPlate);
    }
    for (const name of ROOM_NAMES) inRoom(ctx, name, () => {
      for (const layer of layers) if (layer.room === name) layer.draw();
    });
  }

  /** Draws the walls, floors and window on the canvas they are kept on (`rooms` draws them into a context with its painter), to be copied from there while `key` holds. */
  function keepBackdrop(key: string, rooms: (target: CanvasRenderingContext2D, plate: typeof roomPlate) => void): void {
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
    stats: () => lastStats,
    /** What the windows look out on (windows.ts); kept until the art is ready. */
    setScenery(next: Scenery): void {
      scenery = next;
      art?.windows.setScenery(next);
    },
    scenery: () => scenery,
    /** A portrait image URL for the list and cards, or null until the art is ready. */
    portrait: (species: Species, identity: Identity) => (layerArt.rigs === null ? null : layerArt.rigs.portrait(species, identity, portraitPose)),
  };
}
