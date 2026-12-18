// Positions are in CSS pixels relative to the stage. The actor button stays on
// the body even when its non-interactive marker has to move to one side.
type Size = { width: number; height: number };
export type BadgeBox = Size & { id: string; anchorX: number; anchorY: number; fatigue?: boolean; named?: boolean; packed?: Size };
type Bounds = { id?: string; left: number; right: number; top: number; bottom: number };
type Viewport = Bounds & { ceiling?: number };

const overlaps = (a: Bounds, b: Bounds) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;

/** Find the closest free span among obstacles ordered by their left edge. */
function freeLeft(row: Bounds, occupied: readonly Bounds[], viewport: Bounds): number | null {
  const width = row.right - row.left;
  let left = viewport.left;
  let best: number | null = null;
  function gap(right: number) {
    if (right - left < width) return;
    const x = Math.max(left, Math.min(row.left, right - width));
    if (best === null || Math.abs(x - row.left) < Math.abs(best - row.left)) best = x;
  }
  for (const r of occupied) {
    if (row.top >= r.bottom || row.bottom <= r.top) continue;
    gap(Math.min(viewport.right, r.left));
    left = Math.max(left, r.right);
  }
  gap(viewport.right);
  return best;
}

function tether(box: BadgeBox, actor: Bounds | undefined) {
  const w = actor ? actor.right - actor.left : 0;
  const h = actor ? actor.bottom - actor.top : 0;
  return box.fatigue
    ? { dx: Math.max(w * 1.15, 44), dy: Math.max(h * 1.1, 56), radius: 68 }
    : { dx: Math.max(box.width / 2 + 32, 84), dy: Math.max(h * 1.05, 76), radius: Infinity };
}

/** The nearest free span can change at either edge of a blocker. Compare
 * both directions against the original anchor, including the actor's face. */
function beside(box: BadgeBox, occupied: readonly Bounds[], viewport: Viewport) {
  const { anchorX, anchorY, width, height } = box;
  const base = anchorX - width / 2;
  const { dx, dy, radius } = tether(box, occupied.find(p => p.id === box.id));
  const ceiling = box.fatigue ? viewport.top : Math.max(viewport.top, viewport.ceiling ?? 0);
  const min = Math.max(-dy, Math.ceil(ceiling - anchorY));
  const max = Math.min(dy, Math.floor(viewport.bottom - height - anchorY));
  if (min > max || width > viewport.right - viewport.left) return null;
  const start = Math.max(min, Math.min(0, max));
  const x = Math.max(viewport.left, Math.min(base, viewport.right - width));
  if (Math.abs(x - base) > dx || Math.hypot(x - base, start) > radius) return null;
  const initial = { left: x, right: x + width, top: anchorY + start, bottom: anchorY + start + height };
  if (!occupied.some(p => overlaps(initial, p))) return { left: x, lift: start };

  const sorted = [...occupied].sort((a, b) => a.left - b.left);
  const lines = new Set([start]);
  for (const p of sorted) {
    if (p.right <= base - dx || p.left >= base + width + dx) continue;
    lines.add(Math.floor(p.top - height - anchorY));
    lines.add(Math.ceil(p.bottom - anchorY));
  }
  let best: { left: number; lift: number; distance: number } | null = null;
  for (const lift of lines) {
    if (lift < min || lift > max || (best && Math.abs(lift) >= best.distance)) continue;
    const top = anchorY + lift;
    const left = freeLeft({ left: base, right: base + width, top, bottom: top + height }, sorted, viewport);
    if (left === null || Math.abs(left - base) > dx) continue;
    const distance = Math.hypot(left - base, lift);
    if (distance <= radius && (!best || distance < best.distance)) best = { left, lift, distance };
  }
  return best;
}

/** In a very small room the nearest free gap for one bubble can be its
 * neighbour's only gap. Match equal-sized bubbles to disjoint slots, trying
 * the closest ones first and moving an earlier bubble only if necessary. */
function packBubbles(bubbles: BadgeBox[], obstacles: Bounds[], viewport: Viewport, shifts: Map<string, number>, lifts: Map<string, number>): boolean {
  const { width, height } = bubbles[0]!.packed ?? bubbles[0]!;
  if (width <= 0 || height <= 0 || bubbles.some(b => (b.packed ?? b).width !== width || (b.packed ?? b).height !== height)) return false;
  const sorted = [...obstacles].sort((a, b) => a.top - b.top);
  const limits = bubbles.map(b => tether(b, obstacles.find(p => p.id === b.id)));
  type Slot = { x: number; y: number };
  // Shift columns to catch gaps between desks. Only a saturated group gets
  // up to 6px more vertical room for a second row, still inside the 68px radius.
  for (const extra of [0, 6]) for (const offset of [0, .5, .25, .75, .125, .375, .625, .875]) {
    const slots: Slot[] = [];
    for (let x = viewport.left + width * (.5 + offset); x + width / 2 <= viewport.right; x += width) {
      let top = viewport.top;
      for (const r of sorted) {
        if (r.left >= x + width / 2 || r.right <= x - width / 2) continue;
        for (let y = Math.min(r.top, viewport.bottom) - height; y >= top; y -= height) slots.push({ x, y });
        top = Math.max(top, r.bottom + .1);
      }
      for (let y = top; y + height <= viewport.bottom; y += height) slots.push({ x, y });
    }
    const choices = bubbles.map(({ anchorX, anchorY }, i) => {
      const { dx, dy, radius } = limits[i]!;
      const distance = (s: Slot) => Math.hypot(s.x - anchorX, s.y - anchorY);
      return slots.filter(s => Math.abs(s.x - anchorX) <= dx && Math.abs(s.y - anchorY) <= dy + extra && distance(s) <= radius)
        .sort((a, b) => distance(a) - distance(b));
    });
    const owners = new Map<Slot, number>();
    function assign(i: number, seen: Set<Slot>): boolean {
      const free = choices[i]!.find(slot => !owners.has(slot));
      if (free) {
        owners.set(free, i);
        return true;
      }
      for (const slot of choices[i]!) {
        if (seen.has(slot)) continue;
        seen.add(slot);
        if (!assign(owners.get(slot)!, seen)) continue;
        owners.set(slot, i);
        return true;
      }
      return false;
    }
    if (!bubbles.every((_, i) => assign(i, new Set()))) continue;
    for (const [{ x, y }, i] of owners) {
      const box = bubbles[i]!;
      shifts.set(box.id, x - box.anchorX);
      lifts.set(box.id, y - box.anchorY);
    }
    return true;
  }
  return false;
}

/** Place left to right. Without a viewport retain the original six-row stack. */
export function badgeLifts(boxes: readonly BadgeBox[], occupied: readonly Bounds[] = [], viewport?: Viewport,
  shifts = new Map<string, number>()): Map<string, number> {
  return arrange(boxes, occupied, viewport, shifts).lifts;
}

function arrange(boxes: readonly BadgeBox[], occupied: readonly Bounds[], viewport: Viewport | undefined,
  shifts: Map<string, number>, compact?: (box: BadgeBox) => BadgeBox | undefined) {
  const placed = [...occupied];
  const lifts = new Map<string, number>();
  const packed = new Set<string>();
  // Place pills and bubbles carrying brief counts first. Only identical
  // small bubbles are interchangeable in the dense pass.
  const small = boxes.filter(b => b.fatigue).sort((a, b) => a.width - b.width)[0];
  const bubbles = new Set(boxes.filter(b => b.fatigue && b.width === small?.width && b.height === small.height));
  const fixed = [...occupied];
  let crowded = false;
  const order = [...boxes].sort((a, b) => (viewport ? Number(bubbles.has(a)) - Number(bubbles.has(b)) : 0) || a.anchorX - b.anchorX);
  for (let box of order) {
    const bubble = bubbles.has(box);
    let left = box.anchorX - box.width / 2, lift = 0;
    const at = (offset: number) => ({ left, right: left + box.width, top: box.anchorY + offset, bottom: box.anchorY + offset + box.height });
    if (viewport) {
      // A short face can make the desktop the nearest gap. Try both
      // widths at head height before allowing a named pill below it.
      const face = box.named && !box.fatigue && occupied.find(p => p.id === box.id);
      const nearHead = face ? { ...viewport, bottom: Math.min(viewport.bottom, face.bottom + box.height / 2) } : viewport;
      let location = beside(box, placed, nearHead);
      if (!location) {
        const tight = compact?.(box);
        if (tight) {
          box = tight;
          location = beside(box, placed, nearHead);
        }
      }
      if (face && !location) location = beside(box, placed, viewport);
      if (!location && box.packed) {
        const withoutTail = { ...box, ...box.packed };
        location = beside(withoutTail, placed, viewport);
        if (location) {
          packed.add(box.id);
          box = withoutTail;
        }
      }
      if (!location && bubble) crowded = true;
      // In a saturated row keep the displays, this actor and the other
      // badges clear before considering a gap already taken by a marker.
      location ??= beside(box, placed.filter(p => !p.id || p.id === box.id), viewport)
        ?? beside(box, occupied, viewport)
        ?? beside(box, occupied.filter(p => !p.id || p.id === box.id), viewport);
      if (!location) continue;
      ({ left, lift } = location);
    } else {
      const floor = -6 * box.height;
      while (lift > floor) {
        const row = at(lift);
        const blockers = placed.filter(p => p.id !== box.id && overlaps(row, p));
        if (!blockers.length) break;
        lift = Math.max(floor, Math.min(lift - 1, Math.floor(Math.min(...blockers.map(p => p.top)) - box.height - box.anchorY)));
      }
    }
    const result = at(lift);
    placed.push(result);
    if (!bubble) fixed.push(result);
    lifts.set(box.id, lift);
    shifts.set(box.id, left - (box.anchorX - box.width / 2));
  }
  if (crowded && viewport && bubbles.size > 1 && packBubbles([...bubbles], fixed, viewport, shifts, lifts)) {
    for (const b of bubbles) packed.add(b.id);
  }
  return { lifts, packed };
}

// renderTargets replaces a badge when its content changes. Remember its full
// size while tight so settled frames can retry it without forcing two layouts.
const fullSizes = new WeakMap<HTMLElement, Size & { desktop: boolean }>();
const measure = (badge: HTMLElement) => ({ width: badge.offsetWidth + 2, height: badge.offsetHeight + 3 });

/** Measure the whole frame before writing offsets. offsetTop includes the
 * previous lift. CSS anchors the bottom, so a change in height moves the top. */
export function liftBadges(actors: readonly { id: string; anchorX: number; top: number; left: number; width: number; height: number }[], targets: ReadonlyMap<string, HTMLElement>, obstacles: readonly Bounds[] = [], viewport?: Viewport): void {
  const boxes: BadgeBox[] = [];
  const markers = new Map<string, { badge: HTMLElement; previousLift: number; previousShift: number; canShrink: boolean; desktop: boolean; tight: boolean }>();
  for (const actor of actors) {
    const target = targets.get(actor.id);
    if (!target || target.hidden) continue;
    const badge = target.querySelector<HTMLElement>(".actor-badge");
    if (!badge || badge.hidden) continue;
    const previousLift = Number.parseFloat(badge.style.getPropertyValue("--lift")) || 0;
    const previousShift = Number.parseFloat(badge.style.getPropertyValue("--shift")) || 0;
    const named = badge.classList?.contains("named");
    const canShrink = !!viewport && !!named && !badge.closest(".is-crowded");
    const desktop = canShrink && !!badge.querySelector<HTMLElement>(".tag-name")?.offsetWidth;
    const cached = fullSizes.get(badge);
    if (cached && (!canShrink || desktop !== cached.desktop)) {
      fullSizes.delete(badge);
      badge.classList.toggle("is-tight", false);
    }
    const current = measure(badge);
    const size = fullSizes.get(badge) ?? current;
    const anchorY = actor.top + badge.offsetTop - Math.round(previousLift) + current.height - size.height;
    const box: BadgeBox = { id: actor.id, anchorX: actor.anchorX, anchorY, width: size.width, height: size.height, named, fatigue: badge.classList?.contains("fatigue") };
    // The dense pass needs only a narrow gutter around the visible bubble.
    if (box.fatigue) box.packed = { width: badge.offsetWidth + 1, height: badge.offsetHeight + .5 };
    boxes.push(box);
    markers.set(actor.id, { badge, previousLift, previousShift, canShrink, desktop, tight: false });
  }
  if (!boxes.length) return;
  // offsetTop rounds to whole CSS pixels. Reserve that rounding error when a
  // marker sits immediately below a face.
  const occupied = actors.map(actor => ({ id: actor.id, left: actor.left, right: actor.left + actor.width, top: actor.top, bottom: actor.top + actor.height + .5 }));
  const shifts = new Map<string, number>();
  const { lifts, packed } = arrange(boxes, [...occupied, ...obstacles], viewport, shifts, box => {
    const marker = markers.get(box.id)!;
    if (!marker.canShrink) return;
    const { badge } = marker;
    marker.tight = true;
    if (!fullSizes.has(badge)) {
      fullSizes.set(badge, { width: box.width, height: box.height, desktop: marker.desktop });
      badge.classList.toggle("is-tight", true);
    }
    const size = measure(badge);
    return { ...box, ...size, anchorY: box.anchorY + box.height - size.height };
  });
  for (const box of boxes) {
    const { id } = box;
    const { badge, previousLift, previousShift, tight } = markers.get(id)!;
    if (!tight && fullSizes.delete(badge)) badge.classList.toggle("is-tight", false);
    if (box.fatigue) badge.classList.toggle("is-packed", packed.has(id));
    const next = lifts.get(id);
    // A collapsed stage may have no in-bounds point within the tether.
    // Keep measuring on redraw so the marker returns as soon as it fits.
    if (next === undefined) {
      badge.style.visibility = "hidden";
      continue;
    }
    if (badge.style.visibility === "hidden") badge.style.visibility = "";
    const shift = shifts.get(id)!;
    if (next !== previousLift) badge.style.setProperty("--lift", `${next}px`);
    if (shift !== previousShift) badge.style.setProperty("--shift", `${shift}px`);
  }
}
