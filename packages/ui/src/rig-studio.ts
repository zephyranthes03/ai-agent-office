// A single right-facing solution in torso coordinates. Only the floor mark
// takes a direction. The painter mirrors the complete rig and its props.
import { articulateArm, cupAngleForReach, FRONT_GRIP } from "./anatomy.ts";
import { heightOf } from "./colleague-motion.ts";
import type { Species } from "./model.ts";
import { neutralPose } from "./motion.ts";
import type { RigAssets } from "./rig-assets.ts";
import { createRigPose, ease, mix, raisedPawAngle, type BodyFrame, type RigPose } from "./rig-pose.ts";
import type { RigShapes } from "./rig-shapes.ts";
import type { DrawOptions, Point, Rect } from "./rig-types.ts";
import { waitingRow } from "./space.ts";
import { TOOL_CROPS, TOOL_OF, type Tool } from "./workstation.ts";

type Rest = {
  near: Point; far: Point;
  nearShape: RigShapes["armShapes"][Species]["nearArm"];
  farShape: RigShapes["armShapes"][Species]["farArm"];
  naturalHands: { nearArm: Point; farArm: Point };
};
type Cup = RigAssets["props"]["frames"]["cup"];
export type StudioItem = {
  kind: "cup" | "pastry" | "satchel" | "envelope" | Tool;
  w: number; h: number; origin: Point; pivot: Point; angle: number; opacity: number;
  held: "far" | "near" | "both" | null;
  yaw?: number; brewing?: number; rim?: Point; flip?: number;
};
const pt = (x: number, y: number) => ({ x, y });
const add = (a: Point, b: Point) => pt(a.x + b.x, a.y + b.y);
const sub = (a: Point, b: Point) => pt(a.x - b.x, a.y - b.y);
const norm = (v: Point) => Math.hypot(v.x, v.y);
const angle = (v: Point) => Math.atan2(v.y, v.x);
const polar = (a: number, r: number) => pt(r * Math.cos(a), r * Math.sin(a));
const rotate = (v: Point, a: number) => pt(v.x * Math.cos(a) - v.y * Math.sin(a), v.y * Math.cos(a) + v.x * Math.sin(a));
const blend = (a: Point, b: Point, t: number) => pt(mix(a.x, b.x, t), mix(a.y, b.y, t));
const shortest = (a: number, b: number, t: number) => a + t * Math.atan2(Math.sin(b - a), Math.cos(b - a));
function arc(origin: Point, from: Point, to: Point, t: number) {
  const a = sub(from, origin), b = sub(to, origin);
  return add(origin, polar(shortest(angle(a), angle(b), t), mix(norm(a), norm(b), t)));
}
function item(kind: StudioItem["kind"], rect: Rect, w: number, pivot: Point, a: number, held: StudioItem["held"]): StudioItem {
  return { kind, w, h: w * rect.height / rect.width, pivot, origin: pt(0, 0), angle: a, held, opacity: 1 };
}
const offset = (o: StudioItem, v: Point) => pt((v.x - o.pivot.x) * o.w, (v.y - o.pivot.y) * o.h);

// Find the first point on the curved rim within the fingertip's reach.
// The handle is already facing outward in the drinking pose.
function sipTarget(mug: StudioItem, cup: Cup, shoulder: Point, mouth: Point, min: number, max: number, lean: number) {
  const lip = cup.normalizedAnchors["lip"]!, front = cup.normalizedAnchors["frontLip"]!;
  const goal = (t: number) => {
    const rim = pt(mix(lip.x, front.x, t), mix(lip.y, front.y, t * (2 - t)));
    const v = offset(mug, rim), delta = pt(-v.x, -v.y);
    const theta = cupAngleForReach(rotate(shoulder, lean), rotate(mouth, lean), delta, min, max, -.43) - lean;
    const grip = add(mouth, rotate(delta, theta));
    return { grip, theta, rim, distance: norm(sub(grip, shoulder)) };
  };
  const start = goal(0);
  if (start.distance <= max) return start;
  let lo = 0, hi = 1.45;
  for (let i = 0; i < 25; i++) {
    const mid = (lo + hi) / 2;
    if (goal(mid).distance > max) lo = mid;
    else hi = mid;
  }
  return goal(hi);
}

function machinePose(cup: Cup, frame: BodyFrame, shape: Rest["farShape"], gap: number) {
  const w = (gap / frame.unit - 1) * cup.rect.width / cup.rect.height;
  const mug = item("cup", cup.rect, w, cup.normalizedAnchors["handle"]!, -frame.bodyAngle, "far");
  const reach = norm(shape.e) + norm(sub(shape.v, shape.e));
  const shoulder = rotate(frame.joint("farArm"), .075);
  const grip = add(shoulder, polar(-.19, reach * .952));
  return { mug, grip, reach };
}

/** Invert the authored, fully extended pose instead of stretching a paw to reach the machine. */
export function brewSpot(art: RigAssets, shapes: RigShapes, rig: RigPose, species: Species, spout: Point, tray: Point, height: number, direction: number) {
  const f = rig.seated(species, neutralPose(), 0, 0, null, 0, height);
  const cup = art.props.frames.cup;
  const { mug, grip } = machinePose(cup, f, shapes.armShapes[species].farArm, tray.y - spout.y);
  const tea = add(grip, offset(mug, cup.normalizedAnchors["teaCenter"]!));
  return pt(spout.x - direction * tea.x * f.unit, spout.y - (f.bodyY + tea.y - 1) * f.unit);
}

/** Both paws meet at the same floor-relative height. Only the horizontal
 * reach depends on the species. Gap is in room units, width in rig units. */
export function handoffMark(art: RigAssets, shapes: RigShapes, rig: RigPose, species: Species, height: number) {
  const f = rig.seated(species, neutralPose(), 0, 0, null, 0, height);
  const s = height / heightOf(species), y = -98 * s;
  const shoulder = rotate(f.joint("farArm"), .095);
  const dy = y / f.unit - f.bodyY - shoulder.y;
  const { e, v } = shapes.armShapes[species].farArm;
  const r = .969 * (norm(e) + norm(sub(v, e)));
  const x = f.unit * (shoulder.x + Math.sqrt(r * r - dy * dy));
  const { rect, normalizedAnchors: { leftGrip, rightGrip } } = art.propsV5.frames.envelope;
  const line = pt(rightGrip.x - leftGrip.x, (rightGrip.y - leftGrip.y) * rect.height / rect.width);
  return { x, y, gap: norm(line) * 78 * s, envWidth: 78 * s / f.unit, theta: -angle(line) };
}

/** The front turn uses the same rigid tool and satchel as the two side views. */
function carryItem(options: DrawOptions, art: RigAssets, rest: Rest, lean: number) {
  const { species, routine, pose } = options;
  const { near, far, nearShape, farShape } = rest;
  const n = norm(nearShape.v);
  const studio = routine!.studio!;
  if (routine!.kind === "depart-satchel") {
    const bag = art.propsV5.frames.satchel;
    const clearance = (species === "bird" ? 14 : 18) - rotate(add(near, polar(.7, n)), .1).y;
    const object = item("satchel", bag.rect, Math.min(31, clearance * .96), bag.normalizedAnchors.handleGrip, studio.swing - lean, "near");
    object.origin = arc(near, rest.naturalHands.nearArm, add(near, polar(.62 + pose.nearArmAngle * .6, n)), routine!.handMix);
    return object;
  }
  const tool = TOOL_OF[species], laptop = tool === "laptop";
  const reach = norm(farShape.e) + norm(sub(farShape.v, farShape.e));
  const delta = sub(add(far, polar(.5, reach * .91)), add(near, polar(.46, n)));
  const object = item(tool, laptop ? art.laptop.data.rect : TOOL_CROPS[tool], norm(delta) / (laptop ? .63 : .77),
    laptop ? pt(.18, .775) : pt(.115, .61), angle(delta), "both");
  object.origin = add(near, polar(.46 + .34 * studio.lower, n));
  return object;
}

/** On the front crop the paper or laptop turns broadside between the
 * painted palms. The bag stays at one palm and hangs below its handle. */
export function frontCarry(options: DrawOptions, art: RigAssets, rest: Rest, bodyY: number, t: number) {
  const object = carryItem(options, art, rest, 0);
  const center = add(object.origin, rotate(offset(object, pt(.5, .5)), object.angle));
  const palm = FRONT_GRIP[options.species], bag = object.kind === "satchel";
  const front = ease(Math.min(t, 1 - t) / .38);
  const gripY = palm.y + (.5 - object.pivot.y) * object.h;
  object.origin = pt(mix(center.x * (1 - 2 * t), bag ? -palm.x : 0, front), mix(bodyY + center.y, gripY, front));
  object.pivot = pt(.5, .5);
  object.angle *= 1 - front;
  if (!bag) object.w = mix(object.w, 2 * (palm.x + 4), front);
  return { object, palm, front };
}

export function studioHands(options: DrawOptions, art: RigAssets, shapes: RigShapes, f: BodyFrame, rest: Rest, mouth: Point) {
  const { species, routine } = options;
  const { kind, progress: p, handMix } = routine!;
  const { bite, sip, brew, mix: amount } = routine!.studio!;
  const { near, far, nearShape, farShape, naturalHands: h } = rest;
  const { e, v } = farShape, lean = f.bodyAngle, cup = art.props.frames.cup;
  const ramp = (a: number, b: number) => ease((p - a) / (b - a));
  const hold = (a: number, b: number, c: number, d: number) => ramp(a, b) * (1 - ramp(c, d));
  const items: StudioItem[] = [];
  let nearHand = h.nearArm, farHand = h.farArm, grip = v;
  if (kind === "board-inspect" || kind === "wait-error-puzzled") {
    // Counter the seated recline. Otherwise the chin gesture on a cushion
    // comes several units closer to the raised help paw than it does standing.
    const recline = routine!.poseDelta.bodyAngle - lean;
    const theta = kind === "board-inspect" ? -.53 : -.32 + .018 * Math.sin(4 * Math.PI * p) + recline;
    nearHand = arc(near, h.nearArm, add(near, polar(theta, norm(nearShape.v))), handMix);
  } else if (kind === "rest-short-armchair" || kind === "rest-snack") {
    const finger = shapes.fingertips.get(species)!;
    const reach = norm(e) + norm(sub(finger, e)), min = Math.abs(norm(e) - norm(sub(finger, e)));
    const center = cup.normalizedAnchors["teaCenter"]!, handle = cup.normalizedAnchors["handleLower"]!;
    const mug = item("cup", cup.rect, 19, pt(2 * center.x - handle.x, handle.y), -lean, "far");
    mug.yaw = -1;
    const target = sipTarget(mug, cup, far, mouth, min, reach - .001, lean);
    mug.rim = target.rim;
    if (kind === "rest-snack") {
      // The shared table stays put. Stagger both settings in depth and
      // bring each grip a little closer for the shorter arms.
      const onTable = (x: number, y: number) => {
        const seatToShoulder = sub(far, f.seatLocal);
        const delta = sub(pt(x / f.unit, y / f.unit), seatToShoulder);
        const place = add(seatToShoulder, polar(angle(delta), Math.min(norm(delta), .98 * reach)));
        return add(f.seatLocal, rotate(place, -lean));
      };
      const pastry = art.propsV5.frames.pastry, anchors = pastry.normalizedAnchors;
      const bread = item("pastry", pastry.rect, 18, anchors.grip, -lean, p >= .055 && p <= .445 ? "far" : null);
      bread.origin = onTable(55, -58);
      const biteGrip = (theta: number) => sub(mouth, rotate(offset(bread, anchors.biteEnd), theta));
      let lo = .28, hi = 1.33;
      if (norm(sub(far, biteGrip(lo))) <= reach - .01) hi = lo;
      for (let i = 0; i < 24; i++) {
        const mid = (lo + hi) / 2;
        if (norm(sub(far, biteGrip(mid))) > reach - .01) lo = mid;
        else hi = mid;
      }
      bread.angle = mix(-lean, hi, bite);
      const raise = arc(far, bread.origin, biteGrip(hi), bite);
      mug.origin = onTable(65, -69);
      mug.yaw = Math.cos(Math.PI * sip);
      mug.pivot = pt(center.x + (handle.x - center.x) * mug.yaw, handle.y);
      mug.held = p >= .56 && p <= .95 ? "far" : null;
      const take = hold(0, .055, .95, 1);
      farHand = arc(far, h.farArm, arc(far, raise, mug.origin, ramp(.445, .56)), take);
      grip = blend(v, finger, take);
      items.push(bread);
    } else {
      grip = finger;
      farHand = add(far, polar(.69 - lean, reach * .94));
    }
    farHand = arc(far, farHand, target.grip, sip);
    mug.angle = mix(-lean, target.theta, sip);
    items.push(mug);
  } else if (kind === "pantry-brew") {
    const counter = waitingRow(0).furnishings.find(f => f.kind === "pantryCounter")!;
    const machine = machinePose(cup, f, farShape, counter.dripTray!.y - counter.espressoSpout!.y);
    const carry = add(far, polar(.64 - lean, machine.reach * .85));
    const clear = add(far, polar(-.57 - lean, machine.reach * .91));
    const underSpout = arc(far, carry, rotate(machine.grip, -lean), brew);
    farHand = arc(far, underSpout, clear, hold(.68, .745, .76, .89));
    machine.mug.brewing = hold(.32, .36, .63, .68);
    items.push(machine.mug);
  } else if (kind === "handoff-give" || kind === "handoff-take") {
    const give = kind === "handoff-give", reach = routine!.studio!.reach;
    const mark = handoffMark(art, shapes, createRigPose(art.characters), species, options.height);
    const target = rotate(pt(mark.x / f.unit, mark.y / f.unit - f.bodyY), -.095);
    const radius = norm(e) + norm(sub(v, e));
    const lowered = arc(far, h.farArm, add(far, polar(1.04, radius * .86)), hold(0, .095, .905, 1));
    farHand = arc(far, lowered, target, reach);
    if (give ? p <= .5 : p >= .5) {
      const { rect, normalizedAnchors: a } = art.propsV5.frames.envelope;
      const flip = give ? 1 : -1;
      const envelope = item("envelope", rect, mark.envWidth, give ? a.leftGrip : a.rightGrip,
        flip * (mark.theta - .24 * (1 - reach)) - lean, "far");
      envelope.flip = flip;
      envelope.opacity = hold(0, .065, .935, 1);
      items.push(envelope);
    }
  } else if (kind === "tidy-walk-carry" || kind === "depart-satchel") {
    const object = carryItem(options, art, rest, lean);
    nearHand = object.origin;
    if (object.held === "both") farHand = add(nearHand, polar(object.angle, object.w * (object.kind === "laptop" ? .63 : .77)));
    items.push(object);
  }
  // During release interpolate the rotations, then rebuild the bones at
  // native length. Grip changes move the contact point within the rigid paw.
  let farPose = articulateArm(far, e, sub(grip, e), farHand);
  if (amount < 1) {
    const natural = articulateArm(far, e, sub(v, e), h.farArm);
    const upperRotation = shortest(natural.upperRotation, farPose.upperRotation, amount);
    const lowerRotation = shortest(natural.lowerRotation, farPose.lowerRotation, amount);
    const elbow = add(far, rotate(e, upperRotation));
    const hand = add(elbow, rotate(sub(blend(v, grip, amount), e), lowerRotation));
    farPose = { elbow, hand, upperRotation, lowerRotation };
    nearHand = arc(near, h.nearArm, nearHand, amount);
  }
  // Let go before raising the help paw. The departing prop follows the
  // release arc, so the laptop never swings up across the face.
  for (const object of items) {
    object.opacity *= amount;
    if (object.held) object.origin = object.held === "far" ? farPose.hand : nearHand;
  }
  const raise = options.raisedHand ?? 0;
  if (raise > 0) {
    const theta = mix(angle(sub(nearHand, near)), raisedPawAngle(options.raiseFrom), raise);
    nearHand = add(near, polar(theta, norm(nearShape.v)));
  }
  return { actualHands: { nearArm: nearHand, farArm: farPose.hand }, farPose, items };
}
