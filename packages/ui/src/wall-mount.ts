// Straight rear wall. Drawing, focus targets and HUD avoidance all take their
// rectangles from the same source crop, projected through the camera once.
import type { Rect } from "./rig-types.ts";
import type { Studio } from "./scene-art.ts";
import type { QuotaConsole } from "./usage.ts";
import type { wallStatus } from "./wall-status.ts";
import type { Camera } from "./scene-layout.ts";
import { boardBand, plateMap, rightWallStart, type Geometry } from "./space.ts";

type Frames = Studio["wallBoards"]["data"]["frames"];
type Key = keyof Frames;
export type WallObject = { key: Key; group: number; rect: Rect; hits: Rect[] };
export type WallRects = Record<Key | "vipShelf" | "wallSconceRight", Rect>;
export type WallHits = Record<Exclude<Key, "trophyCabinet" | "wallSconce"> | "upperShowcaseHitbox" | "lowerDrawersHitbox", Rect>;
export type MonthlyFlow = {
  heading: string; metric: string; values: (number | null)[]; todayIndex: number; stamps: boolean[];
};
export type WallView = ReturnType<typeof wallStatus> & {
  screenShare: boolean; monthly: MonthlyFlow | null; rewards: boolean; earned: boolean; quota: QuotaConsole | null;
};

// Protect each display's full projected frame, including the buttons inside
// the monthly board and cabinet. The shelf and light fixtures can sit behind a pill.
const displays: readonly (keyof WallRects)[] = [
  "vipSignboard", "vipInbox", "monthlyFlowBoard", "mcpChannelsBoard",
  "scheduleBoard", "wallClock", "trophyCabinet", "quotaConsole",
];
export function badgeWalls(rects: WallRects | null): Rect[] {
  return displays.flatMap(key => rects?.[key] ?? []);
}

export function slots(g: Geometry, frames: Frames, lounge = true) {
  const start = plateMap(g)(248, 147).x;
  const end = rightWallStart(g);
  const objects: WallObject[] = [];
  const add = (key: Key, group: number, x: number, anchorY: number, width: number) => {
    const f = frames[key], r = f.rect, k = width / r.width;
    const dy = "groundBottom" in f.anchors ? f.anchors.groundBottom.y - r.y : r.height / 2;
    const rect = { x: x - width / 2, y: anchorY - dy * k, width, height: r.height * k };
    const parts = "upperShowcaseHitbox" in f ? [f.upperShowcaseHitbox, f.lowerDrawersHitbox] : ["hitbox" in f ? f.hitbox : f.solidBounds];
    const hits = parts.map(b => ({ x: rect.x + (b.x - r.x) * k, y: rect.y + (b.y - r.y) * k, width: b.width * k, height: b.height * k }));
    objects.push({ key, group, rect, hits });
  };
  // Keep a full attention pill and brief count between the inbox and the VIP seats.
  const shelf = { x: start, y: 60, width: 151, height: 151 * 228 / 326 };
  add("vipSignboard", 1, start + 257, 103, 183);
  add("vipInbox", 1, start + 420, 105, 113);
  add("wallSconce", 7, start + 542, 120, 90);
  const { widths, centres, clock, sconce, pantryShelves } = boardBand(g, lounge);
  add("monthlyFlowBoard", 2, centres[0], 161, widths.monthly);
  add("mcpChannelsBoard", 3, centres[1], 161, widths.channels);
  add("scheduleBoard", 4, centres[2], 161, widths.schedule);
  add("wallClock", 4, clock, 147, widths.clock);
  add("wallSconce", 7, sconce, 148, widths.sconce);
  add("trophyCabinet", 5, centres[0], 590, 184);
  add("quotaConsole", 6, centres[2], 590, 182);
  return { objects, shelf, pantryShelves, end };
}

export function projectWall(wall: ReturnType<typeof slots>, { origin, scale }: Camera) {
  const project = (r: Rect): Rect => ({ x: origin.x + scale * r.x, y: origin.y + scale * r.y, width: scale * r.width, height: scale * r.height });
  const rects = { vipShelf: project(wall.shelf) } as WallRects;
  const wallHits = {} as WallHits;
  for (const item of wall.objects) {
    const key = item.key === "wallSconce" && rects.wallSconce ? "wallSconceRight" : item.key;
    rects[key] = project(item.rect);
    if (item.key === "trophyCabinet") {
      const upper = project(item.hits[0]!);
      const drawers = project(item.hits[1]!);
      // The atlas gap shrinks with the camera. Leave one CSS pixel clear
      // plus .05px for DOM rounding. Keep the original bottom edge unless
      // the drawers would shrink below a pixel in a very wide office.
      const y = Math.max(drawers.y, upper.y + upper.height + 1.05);
      wallHits.upperShowcaseHitbox = upper;
      wallHits.lowerDrawersHitbox = { ...drawers, y, height: Math.max(1, drawers.y + drawers.height - y) };
    } else if (item.key !== "wallSconce") wallHits[item.key] = project(item.hits[0]!);
  }
  return { wallRects: rects, rightWallStart: origin.x + scale * wall.end, wallHits };
}

// Compare unrounded numbers because CSSOM rounds fractional pixel strings.
const mounted = new WeakMap<HTMLElement, Rect>();
export function mount(element: HTMLElement, r: Rect): void {
  const old = mounted.get(element);
  if (old && old.x === r.x && old.y === r.y && old.width === r.width && old.height === r.height) return;
  mounted.set(element, r);
  const { style } = element;
  const transform = "translate(" + r.x + "px, " + r.y + "px)";
  if (style.transform !== transform) style.transform = transform;
  if (style.width !== r.width + "px") style.width = r.width + "px";
  if (style.height !== r.height + "px") style.height = r.height + "px";
}
