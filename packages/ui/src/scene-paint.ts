// How the office scene paints its parts on the canvas: a room's walls and floor, a piece of furniture,
// a working laptop's light and a colleague's figure (in a warm light while it waits for the owner),
// each from the preview art once it has loaded, or as plain shapes without it (so the scene and its
// markers keep working when the art is missing).
import type { SceneActor } from "./colleague-motion.ts";
import { lightingTarget } from "./lighting.ts";
import type { Drawn, Rigs } from "./rig.ts";
import type { Studio } from "./scene-art.ts";
import { studioPainter } from "./studio-paint.ts";
import type { Station } from "./workstation.ts";

/** A colleague as `figure` draws it: the rig's options, its height as `h`. */
export type Figure = Omit<Parameters<Rigs["draw"]>[1], "species" | "appearance" | "height"> & { h: number };
type Appearance = Pick<SceneActor, "id" | "species" | "identity">;

/** The painter draws into `ctx` with whatever art and rigs `state` holds at the time of each call. */
export function createScenePainter(ctx: CanvasRenderingContext2D, state: { art: () => Studio | null; rigs: () => Rigs | null }) {
  // Reuse the finished frame's alpha, including the tray edges. The cached
  // daylight backdrop and the source sprites are never tinted in place.
  let mask: CanvasRenderingContext2D | null = null;
  function ambient(canvas: HTMLCanvasElement, level: number, cutout?: (mask: CanvasRenderingContext2D) => void): void {
    if (level === 0) return;
    if (!mask) {
      mask = document.createElement("canvas").getContext("2d");
      if (!mask) throw new Error("Canvas 2D is not available");
    }
    const { width, height } = canvas;
    if (mask.canvas.width !== width) mask.canvas.width = width;
    if (mask.canvas.height !== height) mask.canvas.height = height;
    mask.globalCompositeOperation = "copy";
    mask.drawImage(canvas, 0, 0);
    mask.globalCompositeOperation = "source-in";
    const sunset = lightingTarget("sunset");
    const dusk = Math.min(1, level / sunset), night = Math.max(0, (level - sunset) / (1 - sunset));
    const mix = (a: number, b: number) => Math.round(a + (b - a) * night);
    mask.fillStyle = night === 0 ? "#8a522e" : night === 1 ? "#3a2d24"
      : `rgb(${mix(138, 58)}, ${mix(82, 45)}, ${mix(46, 36)})`;
    mask.fillRect(0, 0, width, height);
    if (cutout) {
      mask.save();
      mask.globalCompositeOperation = "destination-out";
      cutout(mask);
      mask.restore();
    }
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalCompositeOperation = "multiply";
    ctx.globalAlpha = .18 * dusk + (.33 - .18) * night;
    ctx.drawImage(mask.canvas, 0, 0);
    const gold = dusk * (1 - night);
    if (gold > 0) {
      // Source-in keeps the wash out of the same cutouts and transparent edges.
      const wash = mask.createLinearGradient(0, 0, width, height);
      wash.addColorStop(0, "#ffb53632");
      wash.addColorStop(.38, "#ff9e301a");
      wash.addColorStop(.72, "#ff92260b");
      wash.addColorStop(1, "#ff922600");
      mask.fillStyle = wash;
      mask.fillRect(0, 0, width, height);
      ctx.globalCompositeOperation = "screen";
      ctx.globalAlpha = gold;
      ctx.drawImage(mask.canvas, 0, 0);
    }
    ctx.restore();
  }
  // A colleague in the warm light is drawn here first, so its rim follows the whole outline; made
  // when the first one needs it.
  let glow: { layer: HTMLCanvasElement; ctx: CanvasRenderingContext2D } | null = null;
  const amber = ctx.createRadialGradient(0, 0, 0.12, 0, 0, 1);
  amber.addColorStop(0, "rgba(246, 185, 61, 0.54)");
  amber.addColorStop(0.48, "rgba(246, 185, 61, 0.35)");
  amber.addColorStop(0.8, "rgba(246, 185, 61, 0.14)");
  amber.addColorStop(1, "rgba(246, 185, 61, 0)");
  /**
   * A working colleague's laptop is on: the small power light on its back lid glows softly (the room
   * sees the lid, never a screen). Only work turns a laptop on, so a lit laptop always means a turn in
   * progress (a resting colleague may still sit at a desk when the rest seats are full).
   */
  function laptopLight(station: Station, time: number, alpha: number): void {
    const { indicator, sprite } = station;
    const reach = sprite.width * 0.05;
    ctx.save();
    ctx.globalAlpha = alpha * (0.75 + 0.25 * Math.sin(time * 1.3));
    ctx.globalCompositeOperation = "lighter";
    const glow = ctx.createRadialGradient(indicator.x, indicator.y, 0, indicator.x, indicator.y, reach);
    glow.addColorStop(0, "rgba(255, 214, 140, 0.55)");
    glow.addColorStop(1, "rgba(255, 214, 140, 0)");
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(indicator.x, indicator.y, reach, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  /** Plain shapes: the body's lowest point (0.02 h above its floor line) rests on the cushion. */
  const plainLift = ({ h, y, sit = 0, support = null }: Figure): number => (support !== null && sit > 0 ? sit * (support.y - y + h * 0.02) : 0);

  /**
   * The seated figure's translation (room units), shared with the renderer,
   * so its name and hit area can be placed before
   * anything is drawn.
   */
  function placement(data: SceneActor, drawn: Figure): { x: number; y: number } {
    const rigs = state.rigs();
    if (rigs === null) return { x: 0, y: plainLift(drawn) };
    const { h, ...options } = drawn;
    return rigs.placement({ species: data.species, appearance: data.identity, height: h, ...options });
  }

  /** Draws a colleague; returns where its body went (lifted onto a cushion while it sits on one). */
  function figure(data: Appearance, drawn: Figure): Drawn {
    const { h, ...options } = drawn;
    const rigs = state.rigs();
    if (rigs !== null) return rigs.draw(ctx, { species: data.species, appearance: data.identity, height: h, ...options });
    const { x, pose, alpha = 1 } = options;
    const renderOffsetY = plainLift(drawn);
    const y = options.y + renderOffsetY;
    if (options.layer === "hands") return { visualX: x, visualY: y, renderOffsetX: 0, renderOffsetY };
    // Plain shapes: a round body in the identity colour, ears or crest by species.
    ctx.save();
    ctx.globalAlpha = alpha;
    const r = h * 0.2;
    const cy = y - h * 0.32 + pose.bodyY * h;
    ctx.fillStyle = data.identity.color;
    ctx.beginPath();
    ctx.ellipse(x, cy, r, h * 0.3, 0, 0, Math.PI * 2);
    ctx.fill();
    const hy = y - h * 0.72 + pose.headY * h;
    ctx.fillStyle = data.species === "cat" ? "#d9b48a" : data.species === "otter" ? "#a88462" : "#e2c46f";
    ctx.beginPath();
    ctx.arc(x, hy, h * 0.17, 0, Math.PI * 2);
    ctx.fill();
    if (data.species === "cat") {
      for (const side of [-1, 1]) {
        ctx.beginPath();
        ctx.moveTo(x + side * h * 0.05, hy - h * 0.13);
        ctx.lineTo(x + side * h * 0.15, hy - h * 0.25);
        ctx.lineTo(x + side * h * 0.17, hy - h * 0.08);
        ctx.fill();
      }
    }
    ctx.restore();
    return { visualX: x, visualY: y, renderOffsetX: 0, renderOffsetY };
  }

  /**
   * A colleague waiting for the owner, in a still, warm light (flow-attention-v1): an amber glow
   * behind its head and shoulders, and a pale rim around its outline so the amber holds on the
   * yellow floor. Nothing in it moves. The plain shapes drawn before the art loads have no light.
   */
  function glowingFigure(data: Appearance, { h, ...options }: Figure): Drawn {
    const rigs = state.rigs();
    if (rigs === null) return figure(data, { h, ...options });
    if (glow === null) {
      const layer = document.createElement("canvas");
      const maybe = layer.getContext("2d");
      if (maybe === null) throw new Error("Canvas 2D is not available");
      glow = { layer, ctx: maybe };
    }
    const { layer: glowLayer, ctx: glowCtx } = glow;
    const { x, y, alpha = 1 } = options;
    const m = ctx.getTransform();
    // The figure's box with a raised paw, a tail and a seat's lift, in canvas pixels.
    const left = Math.floor(m.a * (x - h) + m.e), top = Math.floor(m.d * (y - h * 1.7) + m.f);
    const width = Math.ceil(m.a * h * 2), height = Math.ceil(m.d * h * 2);
    if (glowLayer.width < width || glowLayer.height < height) {
      glowLayer.width = Math.max(glowLayer.width, width);
      glowLayer.height = Math.max(glowLayer.height, height);
    }
    glowCtx.setTransform(1, 0, 0, 1, 0, 0);
    glowCtx.clearRect(0, 0, width, height);
    glowCtx.setTransform(m.a, 0, 0, m.d, m.e - left, m.f - top);
    const drawn = rigs.draw(glowCtx, { species: data.species, appearance: data.identity, height: h, ...options });
    if (options.layer !== "hands") {
      ctx.save();
      ctx.globalAlpha *= alpha;
      ctx.translate(drawn.visualX, drawn.visualY - h * 0.68);
      ctx.scale(h * 0.7, h * 0.66);
      ctx.fillStyle = amber;
      ctx.fillRect(-1, -1, 2, 2);
      ctx.restore();
    }
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.shadowColor = "rgba(255, 251, 222, 0.98)";
    ctx.shadowBlur = Math.max(3, h * 0.075 * m.a);
    ctx.drawImage(glowLayer, 0, 0, width, height, left, top, width, height);
    ctx.restore();
    return drawn;
  }

  /**
   * A small, empty thought cloud beside the head of a colleague with no signal: two dots, then the cloud,
   * appearing slowly (`amount` 0 to 1) and hardly drifting (`drift` -1 to 1). Never a word, a picture or a
   * symbol inside: it shows that nothing is observed, not that something is going on. `side` is where the
   * colleague faces; `floorY` the floor line its body was drawn on.
   */
  function thoughtCloud(x: number, floorY: number, h: number, side: number, amount: number, alpha: number, drift: number): void {
    const m = ctx.getTransform();
    const dpr = Math.min(globalThis.devicePixelRatio || 1, 2);
    // At least 15 CSS pixels wide, so it still reads on a phone. In front of the brow, below the band
    // where the markers sit, so a neighbour's marker does not cover it.
    const w = Math.max(h * 0.28, (15 * dpr) / m.a);
    const cx = x + side * (h * 0.36 + w * 0.5), cy = floorY - h * 0.88 + drift * h * 0.006;
    const head = { x: x + side * h * 0.3, y: floorY - h * 0.74 }, edge = { x: cx - side * w * 0.36, y: cy + w * 0.18 };
    const stage = (from: number, length: number) => Math.max(0, Math.min(1, (amount - from) / length));
    const smooth = (t: number) => t * t * (3 - 2 * t);
    ctx.save();
    ctx.globalAlpha *= alpha;
    ctx.fillStyle = "rgba(255, 251, 243, 0.96)";
    ctx.strokeStyle = "rgba(118, 102, 84, 0.6)";
    const line = Math.max(w * 0.035, dpr / m.a);
    const blob = (circles: readonly (readonly [number, number, number])[], opacity: number) => {
      if (opacity <= 0) return;
      ctx.save();
      ctx.globalAlpha *= opacity;
      ctx.beginPath();
      for (const [px, py, r] of circles) {
        ctx.moveTo(px + r, py);
        ctx.arc(px, py, r, 0, Math.PI * 2);
      }
      // The outline of the union: a wide stroke under the fill.
      ctx.lineWidth = line * 2;
      ctx.stroke();
      ctx.fill();
      ctx.restore();
    };
    const along = (t: number) => ({ x: head.x + (edge.x - head.x) * t, y: head.y + (edge.y - head.y) * t });
    const d1 = along(0.35), d2 = along(0.72);
    blob([[d1.x, d1.y, w * 0.045]], smooth(stage(0, 0.25)));
    blob([[d2.x, d2.y, w * 0.075]], smooth(stage(0.2, 0.3)));
    const grow = smooth(stage(0.45, 0.55)), k = w * (0.75 + 0.25 * grow);
    const puffs: readonly (readonly [number, number, number])[] = [[-0.3, 0.06, 0.2], [-0.12, -0.1, 0.24], [0.12, -0.12, 0.25], [0.32, 0.02, 0.2], [0.08, 0.12, 0.22], [-0.14, 0.12, 0.18]];
    blob(puffs.map(([px, py, r]) => [cx + side * px * k, cy + py * k, r * k] as const), grow);
    ctx.restore();
  }

  return { ...studioPainter(ctx, state.art), ambient, laptopLight, placement, figure, glowingFigure, thoughtCloud };
}
