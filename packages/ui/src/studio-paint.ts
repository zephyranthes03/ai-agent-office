// All placements use world coordinates. The backdrop and beam texture are reusable.
// A moving colleague can pass in front of or behind the other pieces.
import { clock } from "./format.ts";
import { t } from "./i18n/index.ts";
import type { Point, Rect } from "./rig-types.ts";
import type { Studio } from "./scene-art.ts";
import type { TeamRug } from "./seats.ts";
import { cell, DOOR, grid, loungeStart, waitingRow, plateMap, shellSlices, SLOT_DEPTH, SLOT_WIDTH, slotAt, slotCenter, wing, wingOpacity } from "./space.ts";
import type { Desk, FurnishingKind, Geometry, Layout } from "./space.ts";
import type { slots, WallView } from "./wall-mount.ts";
import { shadowPool } from "./workstation.ts";

type Lamp = { kind: "deskLamp" | "floorLamp" | "wallSconce"; bulb: Point; radius: number; depth: number; dx: number; strength: number };
export type StudioLights = {
  lamps: Lamp[];
  seats: (Point & { h: number; alpha: number; laptop: Point | null })[];
};

// Inherit destination-out on the ambient mask or screen on the finished room.
function pool(ctx: CanvasRenderingContext2D, x: number, y: number, rx: number, ry: number, color: string, inner = 0) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(rx, ry);
  const gradient = ctx.createRadialGradient(0, 0, inner, 0, 0, 1);
  gradient.addColorStop(0, color);
  gradient.addColorStop(1, color.slice(0, 7) + "00");
  ctx.fillStyle = gradient;
  ctx.fillRect(-1, -1, 2, 2);
  ctx.restore();
}

// Widen one feathered gradient down the cone, then fade it into the floor.
// Make it once: stacking faint wedges on every frame leaves visible bands.
function makeBeam() {
  const canvas = document.createElement("canvas");
  canvas.width = 256;
  canvas.height = 384;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas 2D is not available");
  const across = ctx.createLinearGradient(-1, 0, 1, 0);
  across.addColorStop(0, "#ffbc6100");
  across.addColorStop(.3, "#ffca77c4");
  across.addColorStop(.5, "#ffd88b");
  across.addColorStop(.7, "#ffca77c4");
  across.addColorStop(1, "#ffbc6100");
  ctx.fillStyle = across;
  const mid = canvas.width / 2;
  for (let y = 0; y < canvas.height; y++) {
    ctx.setTransform(mid * (.1 + .9 * y / canvas.height), 0, 0, 1, mid, y);
    ctx.fillRect(-1, 0, 2, 1);
  }
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalCompositeOperation = "destination-in";
  const fade = ctx.createLinearGradient(0, 0, 0, canvas.height);
  fade.addColorStop(0, "#fff");
  fade.addColorStop(.7, "#ffffff88");
  fade.addColorStop(1, "#ffffff00");
  ctx.fillStyle = fade;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  return canvas;
}

/** Both passes share the aperture, feathered beam and landing point. */
function lampLight(ctx: CanvasRenderingContext2D, lamp: Lamp, beam: HTMLCanvasElement, pass: "cutout" | "glow") {
  const { kind, bulb: { x, y }, radius: r, depth, dx, strength } = lamp;
  const lift = pass === "cutout", wall = kind === "wallSconce", floor = kind === "floorLamp";
  const spread = wall ? 174 : floor ? 136 : r * 1.3;
  ctx.save();
  ctx.globalAlpha *= strength;
  ctx.save();
  ctx.translate(x, y);
  ctx.transform(1, 0, dx / depth, 1, 0, 0);
  ctx.globalAlpha *= lift ? .63 : wall ? .24 : .13;
  ctx.drawImage(beam, -spread, 0, spread * 2, depth * 1.12);
  ctx.restore();
  if (wall) pool(ctx, x, y + depth, 178, 40, lift ? "#ffffff66" : "#ffc47734");
  else if (floor) pool(ctx, x + dx, y + depth, 188, 78, lift ? "#ffffff65" : "#ffbd6024");
  else pool(ctx, x + dx, y + depth, r * 2.9, r * .62, lift ? "#ffffffbf" : "#ffc6772a", .2);
  if (lift) {
    pool(ctx, x, y, r * 1.2, r, "#ffffffa6");
  } else {
    pool(ctx, x, y, r * 1.24, r, "#ffab4738");
    pool(ctx, x, y, r * .72, r * .54, "#ffbd5caa");
    ctx.globalCompositeOperation = "source-over";
    ctx.fillStyle = "#ffe297";
    ctx.beginPath();
    ctx.ellipse(x, y, r * .25, r * .105, Math.sign(dx) * .35, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

export type Plate = {
  bounds: Geometry; layout: Layout; lounge: boolean; cafeBottom: number; doorOpen: boolean;
  wall: ReturnType<typeof slots> | null; view: WallView | null; minutes: number; needs: number;
  rugs: readonly TeamRug[]; merged: ReadonlySet<number>; level: number;
};
type Rug = keyof Studio["rugs"]["data"]["frames"];
type Prop = FurnishingKind | "desk" | "deskLamp" | "vipDesk" | "pantryShelves" | "vipShelf" | "botanicalFrames";

const teamColors = ["sage", "soft-blue", "warm-oat", "sand"] as const;
export function teamRugColor(col: number, row: number): Rug {
  return teamColors[(col + row * 2) % teamColors.length]!;
}

type Slice = { src: number; size: number; start: number; end: number; flip: boolean };
// Tile the middle in both directions, trimming the last repeat. Both ends
// remain the same physical size regardless of the length of the island.
function slices(src: number, size: number, a: number, b: number, length: number, scale: number): Slice[] {
  const end = length - b * scale;
  const result = [{ src, size: a, start: 0, end: a * scale, flip: false }];
  const middle = size - a - b;
  for (let start = a * scale; start < end; start += middle * scale) {
    const next = Math.min(end, start + middle * scale);
    const w = (next - start) / scale, flip = result.length % 2 === 0;
    result.push({ src: src + a + (flip ? middle - w : 0), size: w, start, end: next, flip });
  }
  return [...result, { src: src + size - b, size: b, start: end, end: length, flip: false }];
}

type Boards = Studio["wallBoards"]["data"]["frames"];

/** The free corner is below the left sticky and left of both right stickies.
 * Leave space for the pin above the paper, including at fractional zoom. */
export function scheduleCardRect({ innerRect: r, noteExclusions }: Boards["scheduleBoard"]): Rect {
  const left = r.x + 8, middle = r.x + r.width / 2;
  const right = Math.min(r.x + r.width, ...noteExclusions.filter(n => n.x >= middle).map(n => n.x)) - 8;
  const top = Math.max(r.y, ...noteExclusions.filter(n => n.x < middle).map(n => n.y + n.height)) + 10;
  return { x: left, y: top, width: right - left, height: r.y + r.height - top - 6 };
}

export function studioPainter(ctx: CanvasRenderingContext2D, get: () => Studio | null) {
  const crop = (image: CanvasImageSource, r: Rect, x: number, y: number, width: number, height: number) =>
    ctx.drawImage(image, r.x, r.y, r.width, r.height, x, y, width, height);
  // Canvas shadows are in bitmap pixels. Measure before the atlas transform
  // and restore before any lettering, dial hands or display glow.
  function hanging(draw: () => void) {
    const m = ctx.getTransform(), s = Math.hypot(m.a, m.b);
    ctx.save();
    ctx.shadowColor = "rgba(80,39,7,.25)";
    ctx.shadowBlur = Math.max(2, 11 * s);
    ctx.shadowOffsetY = Math.max(1.5, 8 * s);
    draw();
    ctx.restore();
  }
  function prop(kind: Prop, x: number, y: number, width: number, alpha = 1, front = false): void {
    const art = get();
    if (alpha <= 0) return;
    ctx.save();
    ctx.globalAlpha = alpha;
    if (!art || kind === "desk") {
      ctx.fillStyle = kind === "desk" ? "#c79153" : "#adb187";
      ctx.fillRect(x - width / 2, y - width * .4, width, width * .4);
    } else {
      const { furniture, decorRight } = art;
      const f = kind in furniture.data.frames ? furniture.data.frames[kind as keyof typeof furniture.data.frames]
        : decorRight.data.frames[kind as keyof typeof decorRight.data.frames];
      const r = f.rect, k = width / r.width;
      const ground = "groundBottom" in f.anchors ? f.anchors.groundBottom.y : r.y + r.height;
      const top = y - (ground - r.y) * k;
      const left = x - (kind === "deskLamp" ? furniture.data.frames.deskLamp.anchors.groundBottom.x - r.x : r.width / 2) * k;
      if (!front && kind !== "deskLamp" && "groundBottom" in f.anchors) {
        const lamp = kind === "floorLamp";
        shadowPool(ctx, lamp ? x + width * .18 : x, y - 3, width * (lamp ? .4 : .62), width * .12);
      }
      if (kind === "pantryCounter") {
        const machine = furniture.data.frames.pantryCounter;
        const spout = waitingRow(0).furnishings.find(item => item.kind === kind)!.espressoSpout!;
        const machineTop = spout.y - (machine.anchors.espressoSpout.y - r.y) * k;
        const split = machine.foregroundY! - r.y;
        const lip = machineTop + split * k;
        const image = furniture.images.get(machine.image)!;
        crop(image, { ...r, height: split }, left, machineTop, width, split * k);
        const baseScale = (y - lip) / (ground - r.y - split);
        crop(image, { ...r, y: r.y + split, height: r.height - split }, left, lip, width, (r.height - split) * baseScale);
      } else if (front && "foregroundImage" in f) ctx.drawImage(furniture.images.get(furniture.data.frames.armchair.foregroundImage)!, left, top, width, r.height * k);
      else {
        const image = "image" in f ? furniture.images.get(f.image)! : decorRight.image;
        if (kind === "vipShelf" || kind === "pantryShelves" || kind === "botanicalFrames") hanging(() => {
          if (kind === "botanicalFrames") ctx.transform(1, .16, 0, 1, 0, -.16 * x);
          crop(image, r, left, top, width, r.height * k);
        });
        else crop(image, r, left, top, width, r.height * k);
      }
    }
    ctx.restore();
  }

  function vipPlacement(desk: Desk) {
    const f = get()?.furniture.data.frames.vipDesk;
    if (!f) return null;
    const { deskLampMount: mount, groundBottom } = f.anchors;
    const k = desk.width / f.rect.width;
    const bottom = desk.y - 135 + (groundBottom.y - f.anchors.surfaceCenter.y) * k;
    return { bottom, width: 90, mount: {
      x: desk.x + (mount.x - f.rect.x - f.rect.width / 2) * k, y: bottom + (mount.y - groundBottom.y) * k,
    } };
  }
  function vipDesk(desk: Desk, placement: ReturnType<typeof vipPlacement>) {
    if (!placement) return prop("desk", desk.x, desk.y, desk.width);
    prop("vipDesk", desk.x, placement.bottom, desk.width);
    prop("deskLamp", placement.mount.x, placement.mount.y, placement.width);
  }

  function addLamp(lights: StudioLights, kind: "deskLamp" | "floorLamp", mount: Point, width: number, strength = 1) {
    const art = get();
    if (!art || strength <= 0) return;
    const standing = kind === "floorLamp";
    const frame = standing ? art.decorRight.data.frames.floorLamp : art.furniture.data.frames.deskLamp;
    const { bulbAnchor, groundBottom } = frame.anchors;
    // prop() centres the floor crop, whereas desk lamps register at their base.
    const originX = standing ? frame.rect.x + frame.rect.width / 2 : groundBottom.x;
    const k = width / frame.rect.width;
    const bulb = { x: mount.x + (bulbAnchor.x - originX) * k, y: mount.y + (bulbAnchor.y - groundBottom.y) * k };
    lights.lamps.push(standing
      ? { kind, bulb, radius: width * .42, depth: mount.y - bulb.y - width * .46, dx: -width * 1.05, strength }
      : { kind, bulb, radius: width * .51, depth: mount.y - bulb.y, dx: -width * .59, strength });
  }

  function railing(g: Geometry) {
    const art = get();
    if (!art) return;
    const f = art.furniture.data.frames.vipGlassRailing;
    const edge = art.room.data.vipDeckTopPolygon;
    const u = edge.at(-2)!, v = edge.at(-1)!, map = plateMap(g);
    const target = (y: number) => map(u.x + (y - u.y) * (v.x - u.x) / (v.y - u.y) - 6, y);
    const a = target(440), b = target(385);
    // The two feet constrain the shear. Keep the stiles vertical and the
    // original glass alpha by drawing the translucent layer exactly once.
    const { leftClamp, rightClamp } = f.anchors;
    const dx = rightClamp.x - leftClamp.x, sy = .72;
    // Anchor to the soles, 15 source pixels below both clamp marks.
    const base = f.anchors.groundBottom.y;
    const k = (b.x - a.x) / dx, l = (b.y - a.y - sy * (rightClamp.y - leftClamp.y)) / dx;
    const rim = (i: number) => {
      const p = f.glassPolygon[i]!, u = p.x - leftClamp.x;
      return { x: a.x + k * u, y: a.y + l * u + sy * (p.y - base) };
    };
    for (const p of [a, b]) shadowPool(ctx, p.x, p.y, 14, 6);
    ctx.save();
    ctx.translate(a.x, a.y);
    ctx.transform(k, l, 0, sy, 0, 0);
    ctx.translate(f.rect.x - leftClamp.x, f.rect.y - base);
    ctx.drawImage(art.furniture.images.get(f.layerImage)!, 0, 0);
    ctx.restore();
    ctx.save();
    ctx.lineCap = "round";
    const line = (p: typeof a, q: typeof a, color: string, width: number) => {
      ctx.strokeStyle = color;
      ctx.lineWidth = width;
      ctx.beginPath();
      ctx.moveTo(p.x, p.y);
      ctx.lineTo(q.x, q.y);
      ctx.stroke();
    };
    line(rim(4), rim(5), "#eaedcfba", 2.8);
    line(rim(0), { x: a.x, y: a.y - 18 }, "#639791aa", 2.4);
    line(rim(5), { x: b.x + 5, y: b.y - 14 }, "#739a887d", 2.2);
    for (const p of [a, b]) {
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.scale(1.6, 1.6);
      pill(-4, -5, 8, 5, "#906638", 1);
      pill(-4, -6, 8, 3, "#dfbd7d", 1);
      pill(-2, -16, 4, 13, "#b49056", 1);
      ctx.strokeStyle = "#77532e";
      ctx.lineWidth = .8;
      ctx.stroke();
      line({ x: -1, y: -15 }, { x: -1, y: -6 }, "#f5dfaa", 1.3);
      ctx.restore();
    }
    ctx.restore();
  }

  function clip(r: Rect) {
    ctx.beginPath();
    ctx.rect(r.x, r.y, r.width, r.height);
    ctx.clip();
  }
  function pill(x: number, y: number, w: number, h: number, color: string | CanvasGradient, radius = 6) {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, radius);
    ctx.fill();
  }
  function label(text: string, x: number, y: number, width: number, size: number, color: string, align: CanvasTextAlign = "center") {
    ctx.textAlign = align;
    ctx.font = 'bold ' + size + 'px "Avenir Next", "Apple SD Gothic Neo", sans-serif';
    ctx.fillStyle = color;
    ctx.fillText(text, x, y, width);
  }
  function monthlyBoard(d: Rect, month: NonNullable<WallView["monthly"]>, lit: boolean) {
    clip(d);
    const { x, y, width: w, height: h } = d;
    const { heading, metric, values, stamps, todayIndex } = month;
    label(heading, x + 7, y + 22, w - 76, 23, "#513d2d", "left");
    label(metric, x + w - 7, y + 22, 57, 23, lit ? "#66351b" : "#774122", "right");
    const bottom = y + h - (stamps.length ? 24 : 10);
    const quiet = metric === "0" || metric === "0%" || !values.some(v => v !== null && v > 0);
    const m = ctx.getTransform();
    for (let i = 0; i < 4; i++) {
      const line = bottom - i * (bottom - y - 39) / 3;
      const py = (Math.round(line * m.d + m.f) - m.f) / m.d;
      ctx.fillStyle = i === 0 && quiet ? "#c6a685" : lit ? "#9266391f" : "#dfd5c3";
      ctx.fillRect(x + 7, py, w - 14, Math.max(1, Math.round((i === 0 ? 2 : 1.4) * m.d)) / m.d);
    }
    const max = Math.max(1, ...values.map(v => v ?? 0));
    const pitch = (w - 14) / Math.max(1, values.length);
    const today = lit ? "#6b2a0a" : "#df833e", bar = lit ? "#273e2d" : "#739780";
    values.forEach((value, i) => {
      if (value === null || (quiet && value === 0)) return;
      const height = 3 + value / max * (bottom - y - 45);
      pill(x + 7 + i * pitch, bottom - height, pitch * .81, height, i === todayIndex ? today : bar, 1.5);
    });
    stamps.forEach((earned, i) =>
      pill(x + w / 2 - 39 + i * 21, bottom + 6, 15, 12, earned ? (lit ? today : "#dd8b38") : "#d7d2bf"));
  }
  function channelBoard({ innerRect: d, warningChipRect: chip }: Boards["mcpChannelsBoard"], board: WallView["mcp"], lit: boolean) {
    clip(d);
    const words = t().wall;
    label(words.channels, d.x + 6, chip.y + 12, chip.x - d.x - 12, 24, "#513d2d", "left");
    if (board.warningCount) {
      ctx.save();
      clip(chip);
      pill(chip.x, chip.y, chip.width, chip.height, "#ffbd5d");
      label("! " + board.warningCount, chip.x + chip.width / 2, chip.y + 12, chip.width - 6, 21, "#683708");
      ctx.restore();
    }
    if (!board.rows.length) label(words.noChannels, d.x + d.width / 2, d.y + 93, d.width - 16, 21, lit ? "#273e2d" : "#647462");
    const pitch = (d.height - 42) / Math.max(3, board.rows.length);
    board.rows.forEach(({ tone, label: name, count }, i) => {
      const top = d.y + 40 + pitch * i, mid = top + (pitch - 4) / 2;
      const [symbol, bg, ink] = {
        error: ["×", "#f6b5a2", "#7d301f"], warn: ["!", "#ffda94", "#784010"],
        active: ["●", "#bcd8c4", "#224f42"], idle: ["✓", "#dde1d0", "#475d49"],
      }[tone] as [string, string, string];
      pill(d.x + 5, top, d.width - 10, pitch - 4, bg);
      label(symbol, d.x + 21, mid, 19, tone === "active" ? 17 : 22, ink);
      label(name, d.x + 38, mid, d.width - (count ? 90 : 49), 20, ink, "left");
      if (count) label(String(count), d.x + d.width - 14, mid, 34, 20, ink, "right");
    });
  }
  function scheduleBoard(frame: Boards["scheduleBoard"], schedule: WallView["schedule"], lit: boolean) {
    clip(frame.innerRect);
    const { x, y, width: w, height: h } = scheduleCardRect(frame);
    const paper = lit ? "#e7d1ab" : "#fff5d9", warning = lit ? "#eac483" : "#ffe09d";
    pill(x, y, w, h, schedule.warnings ? warning : paper, 3);
    pill(x + w / 2 - 5, y - 5, 10, 10, schedule.warnings ? "#b94526" : "#578976");
    label(t().schedules.active(schedule.active), x + 8, y + 16, w - 16, 18, "#564333", "left");
    label(schedule.next, x + 8, y + 44, w - (schedule.warnings ? 55 : 16), 30, "#493322", "left");
    if (schedule.warnings) {
      pill(x + w - 43, y + 30, 39, 25, "#c34524");
      label("! " + schedule.warnings, x + w - 24, y + 43, 32, 19, "#fff9e7");
    }
  }
  function quotaScreen(d: Rect, q: WallView["quota"]) {
    clip(d);
    const { x, y, width: w } = d;
    if (!q || q.mode === "empty") return label("—", x + w / 2, y + 28, w, 34, "#ece9cd");
    if (q.stale) ctx.globalAlpha *= .7;
    if (q.mode === "tokens") {
      label(t().wall.tokens, x + w / 2, y + 13, w - 8, 18, "#fff6dd");
      return label(q.text, x + w / 2, y + 39, w - 8, 30, q.color);
    }
    const caption = q.stale && q.observedAt ? clock(q.observedAt) : t().wall.quota;
    label(caption, x + 4, y + 16, w * .48, 22, "#fff6dd", "left");
    label(q.text, x + w - 4, y + 16, w * .43, 24, q.color, "right");
    pill(x + 4, y + 34, w - 8, 14, "#706950");
    if (q.barPercent > 0) {
      ctx.shadowBlur = q.warn ? 7 : 3;
      ctx.shadowColor = q.color;
      pill(x + 4, y + 34, (w - 8) * q.barPercent / 100, 14, q.color);
    }
  }

  // Project the fixtures before restoring the faces of the wall displays.
  // Both sconces share one sprite and therefore one measured bulb anchor.
  let beam: HTMLCanvasElement | undefined;
  function deskLamp(mount: Point, width: number, strength: number) {
    prop("deskLamp", mount.x, mount.y, width);
    const lights: StudioLights = { lamps: [], seats: [] };
    addLamp(lights, "deskLamp", mount, width, strength);
    const lamp = lights.lamps[0];
    if (!lamp) return;
    // The strip mirrors this right-facing sprite and its beam together.
    lamp.dx = Math.abs(lamp.dx);
    ctx.save();
    ctx.globalCompositeOperation = "screen";
    lampLight(ctx, lamp, beam ??= makeBeam(), "glow");
    ctx.restore();
  }
  function fixtures(target: CanvasRenderingContext2D, art: Studio, plate: Plate, lights: StudioLights, pass: "cutout" | "glow") {
    const draw = (lamp: Lamp) => {
      beam ??= makeBeam();
      lampLight(target, lamp, beam, pass);
    };
    const frame = art.wallBoards.data.frames.wallSconce;
    const bulb = frame.anchors.bulbAnchor;
    for (const { key, rect } of plate.wall?.objects ?? []) {
      if (key !== "wallSconce") continue;
      const w = rect.width, k = w / frame.rect.width;
      const p = { x: rect.x + (bulb.x - frame.rect.x) * k, y: rect.y + (bulb.y - frame.rect.y) * k };
      draw({ kind: key, bulb: p, radius: w * .43, depth: Math.max(380, 610 - p.y), dx: 0, strength: 1 });
    }
    for (const lamp of lights.lamps) draw(lamp);
  }

  function cutout(mask: CanvasRenderingContext2D, plate: Plate, lights: StudioLights) {
    const art = get();
    if (!art) return;
    fixtures(mask, art, plate, lights, "cutout");
    // Reveal the original figure and its work surface without tinting the clay.
    for (const { x, y, h, alpha } of lights.seats) {
      mask.save();
      mask.globalAlpha *= alpha;
      pool(mask, x, y - h * .51, h * .72, h * .79, "#ffffffbf", .52);
      mask.restore();
    }
  }

  function illuminate(plate: Plate, lights: StudioLights, glow: number) {
    const art = get();
    if (!art) return;
    ctx.save();
    ctx.globalCompositeOperation = "screen";
    ctx.globalAlpha *= glow;
    fixtures(ctx, art, plate, lights, "glow");
    for (const { h, alpha, laptop } of lights.seats) {
      if (!laptop) continue;
      ctx.globalAlpha = glow * alpha;
      pool(ctx, laptop.x, laptop.y, h * .085, h * .05, "#ffcf822e");
    }
    ctx.restore();
    rearWall(art, plate, glow);
  }

  /** In atlas coordinates. Restore just the paper or glass beneath the lettering
   * so the ink goes down once on a clean surface and the frames stay in shade. */
  function displayLight(art: Studio, key: keyof Boards, { needs, view }: Plate, glow: number) {
    const frames = art.wallBoards.data.frames, f = frames[key];
    const halo = (d: Rect, color: string, rx: number, ry: number) =>
      pool(ctx, d.x + d.width / 2, d.y + d.height / 2, d.width * rx, d.height * ry, color);
    let surface: Rect | undefined;
    ctx.save();
    ctx.globalAlpha = glow;
    ctx.globalCompositeOperation = "screen";
    if ("innerRect" in f) {
      surface = f.innerRect;
      halo(surface, "#ffc66a50", .94, .8);
    } else if (key === "vipSignboard" && needs > 0) {
      surface = frames.vipSignboard.displayRect;
      halo(surface, "#ffb547be", 1.22, 1.1);
    } else if (key === "vipInbox" && needs) {
      const d = frames.vipInbox.hitbox;
      pool(ctx, d.x + d.width - 14, d.y + 36, 57, 57, "#ff9332c9");
    } else if (key === "trophyCabinet" && view?.rewards && view.earned) {
      halo(frames.trophyCabinet.upperShowcaseHitbox, "#ffb34388", .6, .6);
    } else if (key === "quotaConsole") {
      surface = frames.quotaConsole.screenRect;
      if (view?.quota && view.quota.mode !== "empty") halo(surface, view.quota.color + "99", .87, 1.13);
    }
    ctx.restore();
    ctx.globalAlpha = Math.min(1, glow * 2.2);
    if (surface) {
      clip(surface);
      crop(art.wallBoards.image, f.rect, f.rect.x, f.rect.y, f.rect.width, f.rect.height);
      if ("innerRect" in f) {
        // Warm the bare paper from above, before adding ink and warning chips.
        const { x, y, width, height } = surface;
        const shade = ctx.createLinearGradient(0, y, 0, y + height);
        shade.addColorStop(0, "#f5dfba");
        shade.addColorStop(1, "#e6c9a3");
        ctx.save();
        ctx.globalAlpha = glow;
        ctx.globalCompositeOperation = "multiply";
        ctx.fillStyle = shade;
        ctx.fillRect(x, y, width, height);
        ctx.restore();
      }
    }
  }

  function rearWall(art: Studio, plate: Plate, glow = 0) {
    const { wall, view, minutes, needs } = plate;
    if (!wall) return;
    const shelf = wall.shelf;
    if (!glow) prop("vipShelf", shelf.x + shelf.width / 2, shelf.y + shelf.height, shelf.width);
    const frames = art.wallBoards.data.frames;
    for (const { key, rect } of wall.objects) {
      if (view && ((key === "monthlyFlowBoard" && !view.monthly) || (key === "quotaConsole" && !view.quota))) continue;
      if (glow && (key === "wallSconce" || key === "wallClock" || (key === "trophyCabinet" && !view?.earned))) continue;
      const r = frames[key].rect, k = rect.width / r.width;
      const cabinet = key === "trophyCabinet" || key === "quotaConsole";
      if (!glow && cabinet) {
        const ground = rect.y + (frames[key].anchors.groundBottom.y - r.y) * k;
        shadowPool(ctx, rect.x + rect.width / 2, ground - 3, rect.width * .65, rect.width * .13);
      } else if (!glow) {
        hanging(() => crop(art.wallBoards.image, r, rect.x, rect.y, rect.width, rect.height));
      }
      ctx.save();
      ctx.translate(rect.x, rect.y);
      ctx.scale(k, k);
      ctx.translate(-r.x, -r.y);
      if (glow) displayLight(art, key, plate, glow);
      else if (key === "trophyCabinet" && view && !view.rewards) {
        // Keep the drawers in place with the same wood top when the showcase is private or disabled.
        const y = frames.trophyCabinet.lowerDrawersHitbox.y;
        const top = { ...r, height: frames.trophyCabinet.upperShowcaseHitbox.y - r.y + 18 };
        const lower = { ...r, y, height: r.y + r.height - y };
        crop(art.wallBoards.image, top, r.x, y - top.height, r.width, top.height);
        crop(art.wallBoards.image, lower, r.x, y, r.width, lower.height);
      } else if (cabinet) crop(art.wallBoards.image, r, r.x, r.y, r.width, r.height);
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      if (key === "vipSignboard") {
        const d = frames.vipSignboard.displayRect;
        if (needs) {
          const amber = ctx.createLinearGradient(0, d.y, 0, d.y + d.height);
          amber.addColorStop(0, "#ffe9a7");
          amber.addColorStop(1, "#ffc05b");
          ctx.shadowColor = "#ffa930";
          ctx.shadowBlur = 10;
          pill(d.x, d.y, d.width, d.height, amber, 13);
          ctx.shadowBlur = 0;
        }
        label(needs ? String(needs) : "VIP", d.x + d.width / 2, d.y + d.height / 2,
          d.width - 8, needs ? 64 : 46, needs ? "#803a0b" : glow ? "#211508" : "#77684f");
      } else if (key === "vipInbox") {
        const d = frames.vipInbox.hitbox;
        const y = d.y + d.height * .67;
        if (glow) pill(d.x + 14, y - 17, d.width - 28, 34, "#ffedbf");
        label("INBOX", d.x + d.width / 2, y, d.width - 20, 21, "#45513a");
        if (needs) {
          ctx.shadowColor = "#ffa32b";
          ctx.shadowBlur = 5;
          pill(d.x + d.width - 27, d.y + 23, 26, 26, "#ffae40", 13);
        }
      } else if (key === "monthlyFlowBoard" && view?.monthly) {
        monthlyBoard(frames.monthlyFlowBoard.innerRect, view.monthly, glow > 0);
      } else if (key === "mcpChannelsBoard" && view) {
        channelBoard(frames.mcpChannelsBoard, view.mcp, glow > 0);
      } else if (key === "scheduleBoard" && view) {
        scheduleBoard(frames.scheduleBoard, view.schedule, glow > 0);
      } else if (key === "quotaConsole") {
        ctx.shadowBlur = 0;
        ctx.shadowColor = "transparent";
        ctx.shadowOffsetX = 0;
        ctx.shadowOffsetY = 0;
        quotaScreen(frames.quotaConsole.screenRect, view?.quota ?? null);
      } else if (key === "trophyCabinet" && view?.rewards && view.earned) {
        const d = frames.trophyCabinet.upperShowcaseHitbox;
        ctx.shadowColor = "#ffd15b";
        ctx.shadowBlur = 6;
        for (const dx of [.28, .71]) label("✦", d.x + d.width * dx, d.y + 31, 36, 34, "#fff5bb");
      } else if (key === "wallClock") {
        const { anchors: { dialCenter }, dialRadius } = frames.wallClock;
        ctx.translate(dialCenter.x, dialCenter.y);
        ctx.strokeStyle = "#523c29";
        ctx.lineCap = "round";
        for (const [period, length, weight] of [[720, .53, 8], [60, .78, 5]] as const) {
          const a = minutes / period * Math.PI * 2;
          ctx.lineWidth = weight;
          ctx.beginPath();
          ctx.moveTo(0, 0);
          ctx.lineTo(Math.sin(a) * dialRadius * length, -Math.cos(a) * dialRadius * length);
          ctx.stroke();
        }
      }
      ctx.restore();
    }
  }

  function roomPlate(p: Plate) {
    const g = p.bounds, art = get();
    if (!art) {
      ctx.fillStyle = "#ece6d4";
      ctx.fillRect(g.left, 0, g.right - g.left, g.height);
      ctx.fillStyle = "#f6f1e3";
      ctx.fillRect(g.left, 0, g.right - g.left, 580);
      return;
    }
    // Common device pixel boundaries prevent transparent cracks at fractional zoom.
    const m = ctx.getTransform();
    const px = (v: number) => (Math.round(v * m.a + m.e) - m.e) / m.a;
    const py = (v: number) => (Math.round(v * m.d + m.f) - m.f) / m.d;
    const { columns: a, rows: b } = shellSlices(g);
    for (let i = 1; i < a.source.length; i++) for (let j = 1; j < b.source.length; j++) {
      const x = px(a.target[i - 1]!), y = py(b.target[j - 1]!);
      ctx.drawImage(art.room.image, a.source[i - 1]!, b.source[j - 1]!, a.source[i]! - a.source[i - 1]!, b.source[j]! - b.source[j - 1]!,
        x, y, px(a.target[i]!) - x, py(b.target[j]!) - y);
    }
    rearWall(art, p);
    const rug = (kind: Rug, x: number, y: number, w: number, h: number) => {
      const { rect: r, ninePatchInsets: n } = art.rugs.data.frames[kind];
      const xs = slices(r.x, r.width, n.left, n.right, w, 1.64);
      const ys = slices(r.y, r.height, n.top, n.bottom, h, 1.08);
      // One continuous silhouette just inside the atlas's 8px padding.
      // Applying the shadow to individual tiles would outline every seam.
      const s = Math.hypot(m.a, m.b);
      ctx.save();
      ctx.shadowColor = "rgba(84,42,18,.30)";
      ctx.shadowBlur = Math.max(2, 10 * s);
      ctx.shadowOffsetY = Math.max(1.5, 7 * s);
      pill(x + 15, y + 10, w - 30, h - 20, "#966a48", 34);
      ctx.restore();
      for (const u of xs) for (const v of ys) {
        const x0 = px(x + u.start), y0 = py(y + v.start), x1 = px(x + u.end), y1 = py(y + v.end);
        ctx.save();
        ctx.translate(u.flip ? x1 : x0, v.flip ? y1 : y0);
        ctx.scale(u.flip ? -1 : 1, v.flip ? -1 : 1);
        ctx.drawImage(art.rugs.image, u.src, v.src, u.size, v.size, 0, 0, x1 - x0, y1 - y0);
        ctx.restore();
      }
    };
    for (let i = 0; i < grid(p.level).slots; i++) {
      if (p.merged.has(i)) continue;
      const { col, row } = cell(i), team = p.rugs.find(r => r.slot === i);
      const single = SLOT_WIDTH - 76, height = 542;
      const x = slotCenter(col, row) - single / 2, y = 710 + row * SLOT_DEPTH;
      let width = single;
      if (team?.span === 2) {
        const next = slotAt(col + 1, row), desk = wing(next).desks[0]!;
        width += (desk.x + desk.width / 2 + 108 - x - single) * wingOpacity(p.layout, next);
      }
      const alpha = wingOpacity(p.layout, i);
      if (alpha <= 0) continue;
      ctx.save();
      ctx.globalAlpha = alpha;
      rug(teamRugColor(col, row), x, y, width, height);
      if (team) {
        const name = team.open ? t().app.openDesk : team.label ?? t().app.team;
        ctx.fillStyle = "#54442f";
        ctx.font = "600 32px sans-serif";
        ctx.textAlign = "right";
        ctx.fillText(name + " · " + team.count, x + width - 44, y + height - 43, 330);
      }
      ctx.restore();
    }
    const start = loungeStart(p.layout);
    if (p.lounge) {
      const top = 835;
      rug("terracotta-check", start + 65, top, 590, p.cafeBottom + 48 - top);
      const shelves = p.wall?.pantryShelves;
      if (shelves) prop("pantryShelves", shelves.x + shelves.width / 2, shelves.y + shelves.height, shelves.width);
    }
    const door = p.lounge ? p.doorOpen ? "doorOpen" : "doorClosed" : "doorLoungeFold";
    const x = loungeStart(g) + DOOR.x;
    ctx.save();
    ctx.translate(x, p.lounge ? DOOR.y : DOOR.foldedY);
    ctx.transform(1, DOOR.skew, 0, 1, 0, 0);
    crop(art.decorRight.image, art.decorRight.data.frames[door].rect, -DOOR.width / 2, -DOOR.height, DOOR.width, DOOR.height);
    ctx.restore();
    prop("botanicalFrames", x - 178, 414, 148);
  }
  return { prop, roomPlate, railing, vipDesk, vipPlacement, addLamp, deskLamp, cutout, illuminate };
}
