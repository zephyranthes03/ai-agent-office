// Daylight is fixed in room space. Shade crops in their own coordinates before
// animation, reversing the horizontal light vector for a mirrored draw.
import type { Painted } from "./material.ts";
import type { Point } from "./rig-types.ts";

const clamp = (n: number) => Math.max(0, Math.min(1, n));
const UMBER = [107, 71, 40];
const CREAM = [255, 245, 223];
const BOUNCE = [255, 240, 217].map(tint => (1 - .065 * (1 - tint / 255)) * (1 - .065 * .22));

function surface(width: number, height: number) {
  if (typeof document === "undefined" || !document.createElement) return;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext?.("2d", { willReadFrequently: true });
  if (typeof ctx?.getImageData === "function" && typeof ctx.putImageData === "function" && typeof ctx.drawImage === "function")
    return { canvas, ctx };
}

// The study's three radial stops, evaluated directly so the key never
// changes the original alpha or needs a second copy of the colour pixels.
function keyLight(u: number, v: number) {
  const d = Math.sqrt((u + .20) ** 2 + (v + .78) ** 2) / .69;
  if (d >= 1) return 0;
  return (d < .52 ? 69 - 39 * d / .52 : 30 * (1 - d) / .48) / 255;
}

function shade(raw: Painted, sign: number, matte: (crop: HTMLCanvasElement) => Uint8ClampedArray | undefined): Painted {
  const { x, y, width: w, height: h } = raw.rect;
  const out = surface(w, h);
  if (!out) return raw;
  out.ctx.drawImage(raw.source, x, y, w, h, 0, 0, w, h);
  const alpha = matte(out.canvas);
  if (alpha?.length !== w * h * 4) return raw;
  const pixels = out.ctx.getImageData(0, 0, w, h);
  if (pixels?.data?.length !== w * h * 4) return raw;
  const p = pixels.data;
  const coverage = (px: number, py: number) =>
    px < 0 || py < 0 || px >= w || py >= h ? 0 : alpha[(py * w + px) * 4 + 3]! / 255;
  const dx = (n: number) => sign * Math.round(h * n);
  const rimX = dx(.012), rimY = Math.round(h * .016);
  const nearX = dx(.016), nearY = Math.round(h * .022);
  const midX = dx(.044), midY = Math.round(h * .055);
  const farX = dx(.08), farY = Math.round(h * .095);
  for (let row = 0; row < h; row++) {
    const v = (row + .5) / h - 1;
    for (let col = 0; col < w; col++) {
      const i = (row * w + col) * 4;
      const opaque = clamp((p[i + 3]! - 35) / 180);
      if (!opaque) continue;
      const u = (col + .5 - w / 2) / h * sign;
      const wrap = 1 - coverage(col - rimX, row - rimY);
      const contour = 1 - (.45 * coverage(col + nearX, row + nearY)
        + .35 * coverage(col + midX, row + midY) + .2 * coverage(col + farX, row + farY));
      const side = clamp(.48 + u * 1.2 + (v + .42) * .70);
      const belly = Math.exp(-((u - .04) ** 2 / .056 + (v + .015) ** 2 / .022));
      const ao = opaque * (.27 * contour + .20 * side ** 1.6 + .135 * belly);
      const luminance = (p[i]! * .3 + p[i + 1]! * .59 + p[i + 2]! * .11) / 255;
      const keyMix = opaque * clamp((luminance - .09) * 2.5);
      const key = keyLight(u, v) * keyMix;
      const rim = opaque * wrap * (1 - side * .72);
      const highlight = .37 * rim + .045 * keyMix * (1 - side);
      for (let c = 0; c < 3; c++) {
        const cream = CREAM[c]!;
        const channel = (p[i + c]! * (1 - key) + cream * key) * BOUNCE[c]! * (1 - ao * (1 - UMBER[c]! / 255));
        p[i + c] = channel + (255 - channel) * highlight * cream / 255;
      }
    }
  }
  out.ctx.putImageData(pixels, 0, 0);
  return { source: out.canvas, rect: { x: 0, y: 0, width: w, height: h } };
}

/** Only bake during asset preparation. The draw path has a read-only lookup,
 * so even a first blink, turn, or change of colleague cannot trigger readback. */
export function createVolumeCache() {
  const frames = new Map<string, Painted>();
  const id = (sprite: string, direction: number, variant: string) => `${sprite}:${direction < 0 ? -1 : 1}:${variant}`;
  // A garment recolour preserves every alpha value. Both light directions
  // and all six colours can use one blurred silhouette, then discard it.
  let last: { sprite: string; alpha: Uint8ClampedArray } | undefined;
  function silhouette(sprite: string, crop: HTMLCanvasElement) {
    if (last?.sprite === sprite) return last.alpha;
    const { width, height } = crop;
    const mask = surface(width, height);
    if (!mask || typeof mask.ctx.filter !== "string") return;
    mask.ctx.filter = `blur(${Math.max(.5, height * .018)}px)`;
    mask.ctx.drawImage(crop, 0, 0);
    const alpha = mask.ctx.getImageData(0, 0, width, height)?.data;
    if (alpha?.length === width * height * 4) last = { sprite, alpha };
    return alpha;
  }
  function bake(sprite: string, direction: number, variant: string, raw: Painted): Painted {
    const key = id(sprite, direction, variant);
    const cached = frames.get(key);
    if (cached) return cached;
    const lit = shade(raw, direction < 0 ? -1 : 1, crop => silhouette(sprite, crop));
    frames.set(key, lit);
    return lit;
  }
  function get(sprite: string, direction: number, variant = ""): Painted {
    const key = id(sprite, direction, variant);
    const frame = frames.get(key);
    if (!frame) throw new Error("Unprepared sprite: " + key);
    return frame;
  }
  return { bake, get };
}

/** A broad penumbra to the lower right and a short, denser contact at the feet or seat. */
export function groundingShadow(ctx: CanvasRenderingContext2D, contact: Point, height: number, seated = false) {
  if (!ctx.createRadialGradient || !ctx.fillRect) return;
  ctx.save();
  ctx.translate(contact.x, contact.y);
  ctx.scale(height, height);
  ctx.globalCompositeOperation = "multiply";
  function oval(dx: number, dy: number, rx: number, ry: number, opacity: number) {
    ctx.save();
    ctx.translate(dx, dy);
    ctx.rotate(.09);
    ctx.scale(rx, ry);
    const gradient = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
    gradient.addColorStop(0, `rgba(107,71,40,${opacity})`);
    gradient.addColorStop(.56, `rgba(107,71,40,${.52 * opacity})`);
    gradient.addColorStop(1, "rgba(107,71,40,0)");
    ctx.fillStyle = gradient;
    ctx.fillRect(-1, -1, 2, 2);
    ctx.restore();
  }
  oval(seated ? .064 : .11, .036, seated ? .298 : .38, .082, .31);
  oval(.009, .012, seated ? .203 : .242, .046, .49);
  ctx.restore();
}
