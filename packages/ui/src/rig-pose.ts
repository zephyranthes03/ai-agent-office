import type { Pose } from "./motion.ts";
import type { Species } from "./model.ts";
import type { RoutineFrame } from "./routines.ts";
import type { Station } from "./workstation.ts";
import type { Character, DrawOptions, Leg, Point } from "./rig-types.ts";

export const clamp = (x: number) => Math.max(0, Math.min(1, x));
export const ease = (x: number) => {
  const t = clamp(x);
  return t * t * (3 - 2 * t);
};
export const mix = (a: number, b: number, t: number) => a + (b - a) * t;

/** Choose one winding for the whole release. A forward gesture raises
 * the paw in front of the face, a hanging one behind the shoulder. */
export function raisedPawAngle(from: DrawOptions["raiseFrom"]) {
  const forward = from === "yawn" || from === "chin" || from === "prop" || from === "gesture" || from === "paper" || from === "carry";
  return (forward ? -Math.PI : Math.PI) + 1.36;
}

/**
 * Blend the whole routine with the base pose. The hand solver raises the
 * help paw from that pose, including the first frame of an interruption.
 */
export function posed(options: DrawOptions): Pose {
  const { species: name, sit = 0, routine = null, support = null } = options;
  const pose: Pose = { ...options.pose };
  if (routine)
    for (const [key, value] of Object.entries(routine.poseDelta) as [
      keyof RoutineFrame["poseDelta"],
      number
    ][])
      pose[key] += value;
  pose.blink = clamp(pose.blink);
  if (support && sit > 0) {
    pose.nearFoot = { ...pose.nearFoot, stance: false };
    pose.farFoot = { ...pose.farFoot, stance: false };
  }
  if (name === "dog" && routine?.kind === "stroll-sip")
    pose.headAngle += .04 * Math.sin(Math.PI * clamp(routine!.progress / .26)) ** 2;
  return pose;
}

export function createRigPose(characters: Record<Species, Character>) {
  function footBase(name: Species, key: Leg) { const rig = characters[name], f = rig.frames.torso, w = f.suggestedWidth, near = (rig.joints.nearLeg.x - f.pivot.x) * w, far = (rig.joints.farLeg.x - f.pivot.x) * w; return (near + far) / 2 + (key === "nearLeg" ? -3.4 : 3.4); }
  function projectGait(pose: Pose, name: Species, tangent: Point, direction: number) {
    const data = characters[name], torso = data.frames.torso, depth = 1 - Math.abs(tangent.x);
    for (const key of ["nearFoot", "farFoot"] as const) {
      const foot = pose[key], leg = key === "nearFoot" ? "nearLeg" : "farLeg", anatomical = (data.joints[leg].x - torso.pivot.x) * torso.suggestedWidth, base = footBase(name, leg), along = foot.x;
      foot.x = along * tangent.x / direction + (anatomical - base) * depth / 110;
      foot.groundY = along * tangent.y;
    }
  }
  /**
   * Where a figure's body lies in its own frame (character units, `rotate` taking a torso point there)
   * and the whole figure's seat translation (`renderOffsetX/Y`, room units). `pose` is the pose it
   * is drawn in (`posed`). Both `draw` and `placement` place the body with this, so what is drawn and
   * where its name goes cannot differ.
   */
  function seated(name: Species, pose: Pose, turn: number, sit: number, support: Point | null, y: number, height: number, deskSeat: Station | null = null, originX = 0, direction = 1, shoulderDrop = 0) {
    const rig = characters[name];
    const unit = height / 110, turning = turn > 0 && turn < 1;
    const yaw = ease(Math.min(turn / .29, (1 - turn) / .29));
    const torso = rig.frames.torso, tw = torso.suggestedWidth, th = tw * torso.rect.height / torso.rect.width;
    // The compact bird sits higher on the desk chair; fade the rise with its
    // sit/stand transition. Cushions keep their own measured support height.
    const birdDeskRise = name === "bird" && !support ? 10 * clamp(sit / .55) : 0;
    const baseY = mix(name === "bird" ? -14 : -18, -22, yaw) + sit * 7 - birdDeskRise;
    let bodyY = baseY + (turning ? 0 : pose.bodyY * 110);
    // Rock the body over its rigid paws while leaving a cushion; the artwork never stretches.
    const seatReach = clamp(sit / 0.7), seatFootMix = 1 - (1 - seatReach) ** 2;
    let bodyX = support && name !== "cat" && name !== "bird" ? (name === "rabbit" || name === "fox" ? 16 : 12) * Math.min(seatFootMix, ease((1 - sit) / 0.3)) : 0;
    const bodyAngle = turning ? 0 : pose.bodyAngle - sit * (support ? .10 : .025);
    const rotate = (p: Point) => ({ x: bodyX + p.x * Math.cos(bodyAngle) - p.y * Math.sin(bodyAngle), y: bodyY + p.x * Math.sin(bodyAngle) + p.y * Math.cos(bodyAngle) });
    const seatPixel = rig.soles.torso;
    // Desks, the armchair and both stools all register the same haunch landmark.
    const contact = deskSeat || support ? torso.seatSupport : { x: seatPixel.x / torso.rect.width, y: seatPixel.y / torso.rect.height };
    if (!contact) throw new Error("Missing seat support for " + name);
    const seatLocal = { x: (contact.x - torso.pivot.x) * tw, y: (contact.y - torso.pivot.y) * th };
    const joint = (key: keyof Character["joints"]) => ({ x: (rig.joints[key].x - torso.pivot.x) * tw, y: (rig.joints[key].y - torso.pivot.y) * th + (key === "nearArm" || key === "farArm" ? shoulderDrop : 0) });
    const deskMix = deskSeat && !support && !turning ? ease(clamp(sit / .55)) : 0;
    const seatMix = support ? sit : deskMix;
    if (seatMix > 0 && !turning) {
      // Lean about the seat so the hit target and badges stay still once seated.
      const rotatedX = seatLocal.x * Math.cos(bodyAngle) - seatLocal.y * Math.sin(bodyAngle);
      const rotatedY = seatLocal.x * Math.sin(bodyAngle) + seatLocal.y * Math.cos(bodyAngle);
      bodyX += (seatLocal.x - rotatedX) * seatMix;
      bodyY += (seatLocal.y - rotatedY - pose.bodyY * 110) * seatMix;
    }
    const seat = support ?? deskSeat?.chair.seat;
    let renderOffsetX = 0, renderOffsetY = 0;
    if (seat && seatMix > 0) {
      // A settled cushion has the same fixed pivot as a desk. Use it directly to avoid round-off.
      const anchor = support && (sit !== 1 || turning) ? rotate(seatLocal) : { x: seatLocal.x, y: baseY + seatLocal.y };
      renderOffsetX = (seat.x - originX - anchor.x * unit * direction) * seatMix;
      renderOffsetY = (seat.y - y - anchor.y * unit) * seatMix;
    }
    return { unit, turning, yaw, torso, tw, th, bodyX, bodyY, bodyAngle, seatFootMix, rotate, seatLocal, deskMix, renderOffsetY, renderOffsetX, joint };
  }
  function placement(options: DrawOptions): Point {
    const { species, turn = 0, sit = 0, support = null, deskSeat = null, x, y, height, direction = 1, shoulderDrop = 0 } = options;
    const frame = seated(species, posed(options), turn, sit, support, y, height, deskSeat, x, direction, shoulderDrop);
    return { x: frame.renderOffsetX, y: frame.renderOffsetY };
  }

  function hipOffset(species: Species, leg: "nearLeg" | "farLeg"): number {
    const c = characters[species];
    return ((c.joints[leg].x - c.frames.torso.pivot.x) * c.frames.torso.suggestedWidth) / 110;
  }

  return { footBase, projectGait, seated, placement, hipOffset };
}

export type RigPose = ReturnType<typeof createRigPose>;
export type BodyFrame = ReturnType<RigPose["seated"]>;
