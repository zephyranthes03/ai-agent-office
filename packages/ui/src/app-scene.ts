// Page-owned drawing, DOM targets, the frame clock and the controls for this device's view.
import type { OfficeStore } from "./office-store.ts";
import type { createOfficeScene } from "./scene.ts";
import type { createPreview } from "./preview.ts";
import type { Wall } from "./wall.ts";
import type { ListControlsDeps } from "./list-controls.ts";
import { t } from "./i18n/index.ts";
import type { ActorBox, SceneStats } from "./scene.ts";
import { createFrameClock } from "./frame-rate.ts";
import { DEFAULT_LIGHTING, isLightingMode, LIGHTING_KEY, nextLightingMode, resolveLighting } from "./lighting.ts";
import type { LightingMode, ResolvedLighting } from "./lighting.ts";
import { readChoice, writeChoice } from "./prefs.ts";
import { capacity } from "./space.ts";
import { weatherOf } from "./weather.ts";
import { sceneActors } from "./actors.ts";
import { byId, setData, setText } from "./dom.ts";
import { liftBadges } from "./badges.ts";
import { badgeWalls } from "./wall-mount.ts";
import { createDeskStrip } from "./strip.ts";

export const WAITING_ROOM_KEY = "agent-office.waiting-room";

export function createSceneLoop(deps: {
  canvas: HTMLCanvasElement;
  scene: ReturnType<typeof createOfficeScene>;
  wall: Wall;
  store: OfficeStore;
  preview: ReturnType<typeof createPreview>;
  targets: ReadonlyMap<string, HTMLButtonElement>;
  selection: () => { selectedId: string | null; hoverId: string | null };
  on: ListControlsDeps["on"];
  update: () => void;
  lightingChanged: () => void;
  screenShare: () => boolean;
  now: () => number;
}) {
  const { canvas, scene, wall, store, preview, targets, on, update, now } = deps;
  const reduce = matchMedia("(prefers-reduced-motion: reduce)");
  let userPaused = false;
  let sceneTime = 0;
  /** Which display frames the office is drawn on (frame-rate.ts). */
  const frameClock = createFrameClock();
  let frameHandle: number | null = null;
  let destroyed = false;
  let stripMode = false;
  const strip = createDeskStrip();
  const stripCanvas = byId<HTMLCanvasElement>("strip-canvas");
  const paused = () => stripMode || userPaused || reduce.matches || document.hidden;
  // Both overlays can wrap independently of the canvas size.
  const officeChrome = document.querySelector<HTMLElement>(".office-chrome");
  if (officeChrome === null) throw new Error("The office's header is missing");
  const roomFooter = document.querySelector<HTMLElement>(".room-footer");
  const stage = byId("stage");
  const dark = matchMedia("(prefers-color-scheme: dark)");
  const lightingButton = byId<HTMLButtonElement>("lighting-toggle");
  const stripLighting = byId<HTMLButtonElement>("strip-lighting");
  let mode = readChoice<LightingMode>(LIGHTING_KEY, "the lighting choice is not readable", DEFAULT_LIGHTING,
    stored => isLightingMode(stored) ? stored : DEFAULT_LIGHTING);
  let resolved: ResolvedLighting = DEFAULT_LIGHTING;
  function lightingLabel(): void {
    const { page, app } = t();
    const names = { day: page.settingsLightingDay, sunset: page.settingsLightingSunset, night: page.settingsLightingNight, auto: page.settingsLightingAuto };
    const label = app.lightingLabel(names[mode], names[nextLightingMode(mode)]);
    setText(lightingButton, names[mode]);
    setText(stripLighting, { day: "☀", sunset: "◒", night: "☾", auto: "A" }[mode]);
    for (const button of [lightingButton, stripLighting]) {
      setData(button, "mode", mode);
      button.setAttribute("aria-label", label);
      button.title = label;
    }
  }
  function refreshLighting(at: number): void {
    resolved = resolveLighting(mode, at, dark.matches === true);
    if (document.documentElement) setData(document.documentElement, "lighting", resolved);
  }
  function setLighting(next: LightingMode): void {
    if (mode === next) return;
    mode = next;
    writeChoice(LIGHTING_KEY, mode, "the lighting choice is not remembered");
    refreshLighting(now());
    lightingLabel();
    deps.lightingChanged();
    drawScene();
  }
  // The wall's nine keyboard targets stay independent of these two painted switches.
  function onSconce(event: Event): boolean {
    if (event.target !== canvas && event.target !== stage) return false;
    const rects = scene.stats()?.wallRects;
    if (!rects) return false;
    const { left, top } = canvas.getBoundingClientRect();
    const { clientX, clientY } = event as MouseEvent;
    const x = clientX - left, y = clientY - top;
    return [rects.wallSconce, rects.wallSconceRight].some(r => r && x >= r.x && x <= r.x + r.width && y >= r.y && y <= r.y + r.height);
  }
  const cycle = () => setLighting(nextLightingMode(mode));
  on(lightingButton, "click", cycle);
  on(stripLighting, "click", cycle);
  on(stage, "click", event => { if (!event.defaultPrevented && onSconce(event)) cycle(); });
  on(stage, "pointermove", event => { canvas.style.cursor = onSconce(event) ? "pointer" : ""; });
  on(stage, "pointerleave", () => { canvas.style.cursor = ""; });
  if (typeof dark.matches === "boolean" && typeof dark.addEventListener === "function") on(dark, "change", () => {
    if (mode !== "auto") return;
    const previous = resolved;
    refreshLighting(now());
    if (resolved !== previous) drawScene();
  });
  refreshLighting(now());
  lightingLabel();
  let covered = 0, coveredBottom = 0;
  // CSSOM rounds fractional pixel strings. Compare the scene coordinates before writing them.
  const placedTargets = new WeakMap<HTMLElement, ActorBox>();
  let viewport = { left: 2, top: 0, right: 0, bottom: 0 };
  const measureCovered = (): boolean => {
    const rect = stage.getBoundingClientRect();
    const top = Math.max(0, officeChrome.getBoundingClientRect().bottom - rect.top);
    const bottom = roomFooter ? Math.max(0, rect.bottom - roomFooter.getBoundingClientRect().top) : 0;
    viewport = { left: 2, top: top + 2, right: rect.width - 2, bottom: Math.max(top + 24, rect.height - bottom - 2) };
    const changed = top !== covered || bottom !== coveredBottom;
    covered = top;
    coveredBottom = bottom;
    return changed;
  };
  function placeBadges(stats: SceneStats): void {
    // projectWall already applied the camera. Leave room for fractional CSS
    // rounding and the blue bubble's tail, including on a paused redraw.
    const obstacles = badgeWalls(stats.wallRects).map(({ x, y, width, height }) =>
      ({ left: x - 2, top: y - 2, right: x + width + 2, bottom: y + height + 2 }));
    liftBadges(stats.actors, targets, obstacles, { ...viewport, ceiling: stats.origin.y });
  }
  function refreshCovered(): void {
    if (!stripMode && !document.hidden && measureCovered()) drawScene();
  }
  function resizeScene(): void {
    if (document.hidden || destroyed) return;
    refreshLighting(now());
    if (stripMode) return drawScene();
    scene.resize();
    measureCovered();
    drawScene(true);
  }
  function drawScene(resized = false): void {
    if (destroyed) return;
    if (stripMode) {
      // Event-driven only. Privacy changes also clear labels in a hidden window.
      const slots = strip.render(store.office(), deps.screenShare(), now());
      if (!document.hidden) scene.drawStrip(stripCanvas, slots, resolved, store.choices().needsYouGlow);
      return;
    }
    if (document.hidden) return;
    const previewId = preview.shownId();
    const previousBox = previewId === null ? undefined : scene.stats()?.actors.find(box => box.id === previewId);
    const seating = store.seating();
    const choices = store.choices();
    const stats = scene.draw(sceneTime, sceneActors(store.office().inOffice, store.departing().values(), seating.seats, now(), seating.walkReason), seating.level, { ...deps.selection(), lighting: resolved, rugs: seating.rugs, wallView: wall.preview(), paused: userPaused && !reduce.matches, reducedMotion: reduce.matches, instant: store.instant(), stateTime: now() / 1000, wanderAfterS: choices.wanderAfterS, waitingRows: seating.waitingRows, showWaiting: store.showWaiting(), needsYouGlow: choices.needsYouGlow, covered, coveredBottom, weather: weatherOf(store.office()) });
    if (stats === null) return syncLoop(false);
    store.drawn();
    // Out of the front door: the session is on the home tab only now.
    if (store.left(stats.gone)) {
      update();
      return;
    }
    wall.place(stats);
    setData(byId("office-panel"), "weather", stats.weather);
    // Only what changed is written: a frame in which nothing moved leaves the page as it was, and the
    // browser has nothing to lay out again.
    const shown = new Set<string>();
    for (const box of stats.actors) {
      shown.add(box.id);
      const button = targets.get(box.id);
      if (button === undefined) continue;
      if (button.hidden) button.hidden = false;
      const last = placedTargets.get(button);
      if (box.width !== last?.width) button.style.width = `${box.width}px`;
      if (box.height !== last?.height) button.style.height = `${box.height}px`;
    }
    for (const [id, button] of targets) if (!button.hidden && !shown.has(id)) button.hidden = true;
    // Badges are measured relative to their buttons. Use the new scene coordinates for
    // collisions, then move the buttons, so a walk does not force layout just to read a badge.
    placeBadges(stats);
    for (const box of stats.actors) {
      const button = targets.get(box.id);
      if (button === undefined) continue;
      const last = placedTargets.get(button);
      if (box.left !== last?.left) button.style.left = `${box.left}px`;
      if (box.top !== last?.top) button.style.top = `${box.top}px`;
      setData(button, "walking", String(box.walking));
      setData(button, "atDesk", box.atDesk ? "true" : null);
      setData(button, "routine", box.routine);
      placedTargets.set(button, box);
    }
    const layout = stats.layout;
    setText(byId("room-size-label"), t().app.desks(capacity(layout.level).desk));
    setText(byId("room-status"), layout.pendingShrink ? t().app.roomPendingShrink : layout.transitioning ? t().app.roomTransitioning : t().app.roomSettled);
    if (previewId !== null) {
      const box = stats.actors.find(actor => actor.id === previewId);
      if (resized || box?.anchorX !== previousBox?.anchorX || box?.anchorY !== previousBox?.anchorY
        || box?.top !== previousBox?.top || box?.height !== previousBox?.height) preview.place();
    }
    syncLoop(stats.needsFrame);
  }

  function syncLoop(needsFrame: boolean): void {
    if (destroyed || paused() || !needsFrame) {
      if (frameHandle !== null) cancelAnimationFrame(frameHandle);
      frameHandle = null;
      frameClock.reset();
    } else if (frameHandle === null) {
      frameHandle = requestAnimationFrame(frame);
    }
  }
  function frame(time: number): void {
    frameHandle = null;
    if (destroyed || paused()) return syncLoop(false);
    const delta = frameClock.tick(time);
    if (delta === null) return syncLoop(true);
    sceneTime += delta;
    drawScene();
  }
  function motionLabel(): void {
    const button = byId<HTMLButtonElement>("motion-toggle");
    button.disabled = reduce.matches;
    button.setAttribute("aria-pressed", String(userPaused || reduce.matches));
    button.textContent = reduce.matches ? t().app.motionReduced : userPaused ? t().app.motionShow : t().app.motionPause;
  }

  // Folding the lounge brings resting sessions inside and changes the exit door.
  function waitingLabel(): void {
    const button = byId<HTMLButtonElement>("waiting-toggle");
    button.setAttribute("aria-pressed", String(store.showWaiting()));
    button.textContent = store.showWaiting() ? t().app.waitingOff : t().app.waitingOn;
    byId("office-panel").dataset["waiting"] = String(store.showWaiting());
  }
  on(byId("waiting-toggle"), "click", () => {
    store.setShowWaiting(!store.showWaiting());
    writeChoice(WAITING_ROOM_KEY, store.showWaiting() ? "on" : "off", "the waiting room setting is not remembered");
    waitingLabel();
    update();
  });
  waitingLabel();
  on(byId("motion-toggle"), "click", () => {
    userPaused = !userPaused;
    motionLabel();
    drawScene();
  });
  on(reduce, "change", () => {
    motionLabel();
    drawScene();
  });
  const resizer = new ResizeObserver(resizeScene);
  resizer.observe(canvas);
  resizer.observe(officeChrome);
  if (roomFooter) resizer.observe(roomFooter);
  resizer.observe(stage);
  on(window, "resize", resizeScene);
  motionLabel();
  if (!document.hidden) measureCovered();

  return {
    drawScene, resizeScene, refreshCovered,
    inStrip: () => stripMode,
    setStripMode(active: boolean) {
      stripMode = active;
      if (active) syncLoop(false);
      else strip.clear();
      document.body.classList.toggle("is-strip", active);
      byId("desk-strip").hidden = !active;
    },
    getLighting: () => mode, setLighting, refreshLighting,
    relabel() {
      motionLabel();
      waitingLabel();
      lightingLabel();
    },
    suspend: () => syncLoop(false),
    refreshBadges() {
      const stats = scene.stats();
      if (!stripMode && !document.hidden && stats !== null) placeBadges(stats);
    },
    destroy() {
      destroyed = true;
      syncLoop(false);
      resizer.disconnect();
    },
  };
}
