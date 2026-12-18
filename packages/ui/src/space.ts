// One studio. Grid cells have permanent addresses so adding a row or column moves
// neither a seated colleague nor a walking destination. The lounge uses coordinates
// relative to the grid's right edge, with the same scale as the office.
export const COZY = "assets-cozy-v4";
export const COZY_V5 = "assets-cozy-v5";
export type SeatKind = "desk" | "rest" | "wait";
export type RoomName = "work" | "waiting";
type Point = { x: number; y: number };
export type Support = Point & { furniture: Furnishing };
export type Seat = Point & { id: string; kind: SeatKind; desk: string | null; wing: number; direction?: number; support?: Support; waitingRow?: number };
export type Desk = Point & { id: string; width: number; wing: number; vip?: boolean; scale?: number };
export type FurnishingKind = "armchair" | "stoolWood" | "stoolCushion" | "bistroTable" | "pantryCounter" | "floorLamp" | "rubberPlant" | "monsteraPlant" | "coatRack" | "vipVisitorChair";
export type Furnishing = Point & { kind: FurnishingKind; width: number; z: number; wing: number; waitingRow?: number; table?: Furnishing; foregroundY?: number; espressoSpout?: Point; dripTray?: Point };
export type Wing = { seats: Seat[]; desks: Desk[]; furnishings: Furnishing[] };
export type Geometry = { left: number; right: number; height: number };
export type Surface = Geometry & { room: RoomName };
export const roomOfSeat = (seat: Seat): RoomName => seat.kind === "wait" ? "waiting" : "work";
export const workSurface = (layout: Geometry): Surface => ({ ...layout, room: "work" });
export const waitingSurface = (layout: Geometry): Surface => ({ ...layout, room: "waiting" });

export const SLOT_WIDTH = 860;
export const SLOT_DEPTH = 670;
export const ROW1_SCALE = 1.08;
export const ROW1_OFFSET_X = -315;
export const LOUNGE_WIDTH = 940;
export const slotCenter = (col: number, row: number) => col * SLOT_WIDTH + (row ? ROW1_OFFSET_X : 0);
export const depthScale = (y: number) => 1 + (ROW1_SCALE - 1) * Math.max(0, Math.min(1, (y - 1280) / (1540 - 1280)));
export const WAITING_ROW_SEATS = 4;
export const WAITING_ROW_DEPTH = 500;
export const LOUNGE_FOLD = 325;
const TRAY = 130;
const GROW_DELAY_S = 0.8;
const SHRINK_DELAY_S = 60;
const TRANSITION_S = 3;

export function grid(level: number) {
  const columns = level < 2 ? level + 1 : level;
  const rows = level < 2 ? 1 : 2;
  return { columns, rows, slots: columns * rows };
}
export const levelFor = (slots: number) => slots <= 1 ? 0 : slots <= 2 ? 1 : Math.ceil(slots / 2);
export const capacity = (level: number) => ({ desk: grid(level).slots * 4, rest: grid(level).slots });
export const cell = (slot: number) => slot < 4 ? { col: slot % 2, row: Math.floor(slot / 2) } : { col: Math.floor(slot / 2), row: slot % 2 };
export const slotAt = (col: number, row: number) => col < 2 ? row * 2 + col : col * 2 + row;
export function geometry(level: number): Geometry {
  const { columns, rows } = grid(level);
  return { left: -1480, right: (columns - .5) * SLOT_WIDTH + LOUNGE_WIDTH, height: 1440 + (rows - 1) * SLOT_DEPTH };
}
export const loungeStart = (layout: Geometry) => layout.right - LOUNGE_WIDTH;
export const waitingGeometry = (rows: number): Geometry => ({ left: 0, right: LOUNGE_WIDTH, height: 1440 + (rows - 1) * WAITING_ROW_DEPTH });
export const waitingRowsOf = (layout: Geometry) => 1 + (layout.height - 1440) / WAITING_ROW_DEPTH;
export const waitingRowVisible = (layout: Geometry, row: number) => waitingRowsOf(layout) >= row + 1 - 0.01;

// room-v5.json. The board wall, both risers, and tray keep their scale. Only
// planks below the second riser take the variable depth.
export function shellSlices(g: Geometry) {
  return {
    columns: { source: [0, 480, 985, 1344], target: [g.left - 75 * 2.65, g.left + 405 * 2.65, g.right - 276 * 2.5, g.right + 83 * 2.5] },
    rows: { source: [0, 139, 403, 483, 597, 756], target: [-310, 0, 580, 780, g.height - TRAY, g.height - TRAY + 159 * 2.5] },
  };
}
function project(value: number, axis: { source: number[]; target: number[] }) {
  const { source, target } = axis;
  let i = 0;
  while (i < source.length - 2 && value > source[i + 1]!) i++;
  return target[i]! + (value - source[i]!) * (target[i + 1]! - target[i]!) / (source[i + 1]! - source[i]!);
}
export function plateMap(layout: Geometry) {
  const { columns, rows } = shellSlices(layout);
  return (x: number, y: number) => ({ x: project(x, columns), y: project(y, rows) });
}
export const rightWallStart = (layout: Geometry) => plateMap(layout)(1011, 403).x;

/** Walking marks and artwork share the same straight wall, even folded. */
export function boardBand(g: Geometry, lounge = true) {
  const left = plateMap(g)(248, 147).x + 592;
  const counter = lounge && waitingRow(0).furnishings.find(f => f.kind === "pantryCounter");
  const pantryShelves = counter ? { x: loungeStart(g) + counter.x - 18 - 120, y: 222, width: 240, height: 240 * 216 / 358 } : null;
  const right = (pantryShelves?.x ?? rightWallStart(g)) - 20;
  const width = Math.min(1660, right - left);
  const at = (u: number) => (left + right) / 2 + width * (u - .5);
  // Reserve four clear gaps. On the short wall, shrink the clock and
  // right sconce first, then fit the three boards at one common scale.
  const gap = 8, available = width - 4 * gap, minFixtureScale = .65;
  const monthly = 300, channels = 340, schedule = 245, clock = 135, sconce = 70;
  const boards = monthly + channels + schedule, fixtures = clock + sconce;
  const target = Math.min(1.22, Math.max(.90, width / 1060));
  const k = Math.min(target, (available - fixtures * minFixtureScale) / boards);
  const fixtureScale = Math.min(target, (available - boards * k) / fixtures);
  const widths = { monthly: monthly * k, channels: channels * k, schedule: schedule * k, clock: clock * fixtureScale, sconce: sconce * fixtureScale };
  // Keep the established inspection marks wherever they fit. Spend only
  // spare width on padding so the remaining frames always fit too.
  let cursor = at(0), spare = available - boards * k - fixtures * fixtureScale;
  const place = (u: number, size: number) => {
    const pad = Math.max(0, Math.min(spare, at(u) - size / 2 - cursor));
    const centre = cursor + pad + size / 2;
    cursor += pad + size + gap;
    spare -= pad;
    return centre;
  };
  const centres = [place(.145, widths.monthly), place(.439, widths.channels), place(.706, widths.schedule)] as const;
  return { width, at, widths, centres, clock: place(.877, widths.clock), sconce: place(.967, widths.sconce), pantryShelves };
}

function furnishing(kind: FurnishingKind, x: number, y: number, width: number, wing = 0): Furnishing {
  return { kind, x, y, width, z: y, wing };
}
// Measurements relative to each crop's centre and groundBottom (furniture-v5.json).
function cushion(f: Furnishing, id: string, row?: number): Seat {
  const [width, dx, dy, front] = f.kind === "armchair" ? [275, 17.5, -118, -131] as const
    : f.kind === "stoolWood" ? [180, 0, -195, -175] as const : [176, 1, -186, -162] as const;
  const k = f.width / width;
  const support = { x: f.x + dx * k, y: f.y + dy * k, furniture: f };
  f.foregroundY = f.y + front * k;
  return { id, x: support.x, y: f.y + 28, desk: null, wing: f.wing, support,
    ...(row === undefined ? { kind: "rest" } : { kind: "wait", direction: 1, waitingRow: row }) };
}
function deskSeats(d: Desk): Seat[] {
  return [1, -1].map((direction, i) => ({ id: d.id + ":" + i, kind: "desk", desk: d.id, wing: d.wing, direction,
    x: d.x - direction * (d.vip ? 94 : 108) * (d.scale ?? 1), y: d.y - 90 * (d.scale ?? 1) }));
}
const vipDesk = { id: "vip:desk", vip: true, wing: 0, x: -900, y: 632, width: 390 };
export const VIP_SEATS = deskSeats(vipDesk);
const deck = [furnishing("rubberPlant", -1153, 576, 100), { ...furnishing("vipVisitorChair", -668, 676, 112), z: 674 }];
const cells = new Map<number, Wing>();
export function wing(slot: number): Wing {
  const cached = cells.get(slot);
  if (cached) return cached;
  const { col, row } = cell(slot);
  const x = slotCenter(col, row), y = row * SLOT_DEPTH, scale = row ? ROW1_SCALE : 1;
  const name = slot === 0 ? "core" : "slot" + slot;
  const desks = ["a", "b"].map((letter, i) => ({ id: name + ":desk-" + letter, x: x - 94 * scale, y: y + 925 + 265 * i, width: 500 * scale, wing: slot, scale }));
  const chair = furnishing("armchair", x + 258 * scale, y + 1125, 168 * scale, slot);
  const rest = cushion(chair, name + ":sofa");
  const result = { seats: [...desks.flatMap(deskSeats), rest], desks, furnishings: [chair] };
  cells.set(slot, result);
  return result;
}
export function roomAt(level: number, mergedEnds: ReadonlySet<number> = new Set()): Wing {
  const room: Wing = { desks: [vipDesk], seats: [...VIP_SEATS], furnishings: [...deck] };
  for (let slot = 0; slot < grid(level).slots; slot++) {
    const w = wing(slot);
    room.desks.push(...w.desks);
    room.seats.push(...w.seats.filter(s => s.kind === "desk" || !mergedEnds.has(slot)));
    if (!mergedEnds.has(slot)) room.furnishings.push(...w.furnishings);
  }
  return room;
}
export function seatById(id: string): Seat | undefined {
  if (id.startsWith("vip:")) return VIP_SEATS.find(s => s.id === id);
  const match = /^(waiting:|slot)(\d+):/.exec(id);
  const index = Number(match?.[2] ?? 0);
  if (!Number.isSafeInteger(index)) return undefined;
  const area = match?.[1] === "waiting:" ? waitingRow(index) : wing(index);
  return area.seats.find(s => s.id === id);
}

type Lounge = Pick<Wing, "seats" | "furnishings">;
const loungeRows = new Map<number, Lounge>();
export function waitingRow(row: number): Lounge {
  const cached = loungeRows.get(row);
  if (cached) return cached;
  const seats: Seat[] = [], furnishings: Furnishing[] = [];
  // A table for each facing pair. Its top is 56 units above the seat
  // anchor, 100 ahead of either sitter, including the extra lounge rows.
  for (const pair of [0, 1]) {
    const x = 285, y = 1035 + row * WAITING_ROW_DEPTH + pair * 225;
    const scale = 154 / 245;
    const table = furnishing("bistroTable", x + .5 * scale, y - 123 - 56 + 204 * scale, 154);
    table.waitingRow = row;
    for (const dir of [1, -1]) {
      const wood = dir < 0, k = 123 / (wood ? 195 : 186);
      const f = furnishing(wood ? "stoolWood" : "stoolCushion", x - dir * 100 - (wood ? 0 : k), y, (wood ? 180 : 176) * k);
      f.waitingRow = row;
      f.table = table;
      seats.push({ ...cushion(f, "waiting:" + row + ":" + seats.length, row), direction: dir });
      furnishings.push(f);
    }
    furnishings.push(table);
  }
  if (row === 0) {
    // Machine/tray stay at the measured .98 scale. Only the cupboard below
    // the counter lip is compressed to leave a walkable aisle in front.
    const k = .98;
    const counter = furnishing("pantryCounter", 177, 733, 458 * k);
    // The near cabinet face projects forward of the standing figure.
    counter.z = 650;
    const spoutX = counter.x + (543 - 411) * k;
    counter.espressoSpout = { x: spoutX, y: 586 };
    counter.dripTray = { x: spoutX, y: 586 + 18 * k };
    counter.foregroundY = 586 + 60 * k;
    furnishings.push(counter, furnishing("floorLamp", 555, 1145, 136));
  }
  const result = { seats, furnishings };
  loungeRows.set(row, result);
  return result;
}
export function waitingRoom(rows: number): Lounge {
  const result: Lounge = { seats: [], furnishings: [] };
  for (let row = 0; row < rows; row++) {
    const w = waitingRow(row);
    result.seats.push(...w.seats);
    result.furnishings.push(...w.furnishings);
  }
  return result;
}

// The crops already slope by .25. Only add the difference to the wall,
// keeping the verticals plumb. Project from the crop's bottom centre.
export const DOOR = { x: 585, y: 813, foldedY: 770, width: 254, height: 458, skew: .24 };
function doorPoint(dx: number, dy: number, width: number, height: number, bottom: number) {
  const x = dx * DOOR.width / width;
  return { x: DOOR.x + x, y: bottom + dy * DOOR.height / height + x * DOOR.skew };
}
export const EXIT = doorPoint(852 - 815, 685 - 717, 174, 314, DOOR.y);
export function foldedExit(layout: Geometry) {
  const threshold = doorPoint(1148 - 1146, 684 - 710, 182, 308, DOOR.foldedY);
  return { x: loungeStart(layout) - LOUNGE_FOLD + threshold.x, y: threshold.y };
}
export function roomDoor(surface: Surface, side: "north" | "south") {
  const approach = surface.room === "work" ? { x: loungeStart(surface) - 12, y: 715 }
    : side === "north" ? { x: 12, y: 715 } : EXIT;
  return { room: surface.room, side, approach };
}
export function walkingFloor(surface: Surface): Point[] {
  const bottom = surface.height - TRAY;
  if (surface.room === "waiting") return [{ x: -115, y: 580 }, { x: 460, y: 580 },
    { x: EXIT.x + DOOR.width / 2, y: EXIT.y - 24 }, { x: LOUNGE_WIDTH, y: 850 },
    { x: LOUNGE_WIDTH, y: bottom }, { x: -115, y: bottom }];
  const map = plateMap(surface);
  // The walkable union of the deck, treads and main floor. Constrain the
  // right edge to the connecting aisle before the pantry.
  const end = loungeStart(surface) + 160;
  return [map(174,448), map(197,392), map(206,383), map(222,377), map(249,373), map(432,373),
    map(432,388), map(455,388), map(455,403), { x: end, y: 580 }, { x: end, y: bottom },
    map(176,597), map(144,595), map(123,590), map(111,582), map(110,570), map(149,483), map(168,469)];
}
export type Footprint = Point & { id: string; width: number; height: number };
export function footprints(room: { desks: readonly Desk[]; furnishings: readonly Furnishing[] }): Footprint[] {
  const out: Footprint[] = room.desks.map(d => {
    const id = "desk:" + d.id, scale = d.scale ?? 1;
    // The curved VIP plinth projects forward of the desktop. The low
    // front edge includes groundBottom at (-982.48, 669.61).
    if (d.vip) return { id, x: d.x - 144, y: d.y + 3, width: 296, height: 35 };
    return { id, x: d.x - d.width * .46, y: d.y - 64 * scale, width: d.width * .92, height: 62 * scale };
  });
  // A standing body cannot cross the side glass. The stairs are open at the front.
  if (room.desks.some(d => d.vip)) out.push({ id: "vip:railing", x: -606, y: 540, width: 56, height: 134 });
  for (const f of room.furnishings) {
    const width = f.width * .94;
    const height = f.kind === "armchair" ? 80 : f.kind === "pantryCounter" ? 58 : 42;
    out.push({ id: f.kind + ":" + f.wing + ":" + f.x + ":" + f.y, x: f.x - width / 2, y: (f.kind === "pantryCounter" ? f.z : f.y) - height, width, height });
  }
  return out;
}
/** `from` and `to`: the outlines of the transition in progress (both the current one when settled); `progress` how far it is (eased, 0 … 1). */
export type Layout = Geometry & { level: number; wanted: number; transitioning: boolean; pendingShrink: boolean; from: Geometry; to: Geometry; progress: number };

/** Reveal new columns and rows only as their own floor opens. */
export function wingOpacity(layout: Geometry, slot: number): number {
  const { col, row } = cell(slot);
  const width = (layout.right - geometry(0).right) / SLOT_WIDTH;
  const depth = (layout.height - geometry(0).height) / SLOT_DEPTH;
  return Math.max(0, Math.min(1, width - col + 1, depth - row + 1));
}

const ease = (x: number) => x * x * (3 - 2 * x);
const mix = (a: number, b: number, t: number) => a + (b - a) * t;

/**
 * The office's animated outline. Growing waits 0.8 s and shrinking 60 s before a 3 s transition
 * a target that changes mid-way continues from what is drawn. `instant`
 * (paused, reduced motion) jumps to the target.
 */
export function createSpace(initialLevel = 0) {
  checkLevel(initialLevel);
  let level = initialLevel;
  let wanted = initialLevel;
  let pending = 0;
  let elapsed = TRANSITION_S;
  let current: Geometry = geometry(level);
  let from: Geometry = { ...current };
  let to: Geometry = { ...current };
  const advance = (dt: number) => {
    elapsed = Math.min(TRANSITION_S, elapsed + dt);
    const t = ease(elapsed / TRANSITION_S);
    current = { left: mix(from.left, to.left, t), right: mix(from.right, to.right, t), height: mix(from.height, to.height, t) };
  };
  const commit = (instant: boolean) => {
    level = wanted;
    from = { ...current };
    to = geometry(level);
    elapsed = instant ? TRANSITION_S : 0;
    pending = 0;
  };
  return {
    update(requested: number, dt: number, { instant = false }: { instant?: boolean } = {}): Layout {
      checkLevel(requested);
      if (!Number.isFinite(dt) || dt < 0) throw new RangeError("Visual delta must be nonnegative");
      if (requested !== wanted) {
        wanted = requested;
        pending = 0;
      }
      if (instant) {
        commit(true);
        advance(0);
      } else if (wanted !== level) {
        const delay = wanted > level ? GROW_DELAY_S : SHRINK_DELAY_S;
        const waiting = Math.min(dt, Math.max(0, delay - pending));
        advance(waiting);
        pending += waiting;
        if (pending >= delay) commit(false);
        advance(dt - waiting);
      } else {
        pending = 0;
        advance(dt);
      }
      const transitioning = elapsed < TRANSITION_S;
      return { ...current, level, wanted, transitioning, pendingShrink: wanted < level, from: transitioning ? { ...from } : { ...current }, to: transitioning ? { ...to } : { ...current }, progress: transitioning ? ease(elapsed / TRANSITION_S) : 1 };
    },
  };
}

/** The waiting room's animated depth: it grows and shrinks by rows at 220 room units a second, never below one row. */
export function createWaitingSpace(initialRows = 1) {
  let height = waitingGeometry(initialRows).height;
  return {
    update(rows: number, dt: number, { instant = false }: { instant?: boolean } = {}): Geometry & { rows: number; transitioning: boolean } {
      if (!Number.isInteger(rows) || rows < 1) throw new RangeError("Waiting rows must be a positive integer");
      if (!Number.isFinite(dt) || dt < 0) throw new RangeError("Visual delta must be nonnegative");
      const target = waitingGeometry(rows).height;
      height = instant ? target : height + Math.sign(target - height) * Math.min(Math.abs(target - height), dt * 220);
      return { ...waitingGeometry(rows), height, rows, transitioning: Math.abs(height - target) > 0.01 };
    },
  };
}

function checkLevel(level: number): void {
  if (!Number.isInteger(level) || level < 0) throw new RangeError("Room level must be a nonnegative integer");
}
