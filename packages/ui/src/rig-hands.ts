import { articulateArm, cupAngleForReach, FAR_LIMBS } from "./anatomy.ts";
import type { Pose } from "./motion.ts";
import type { Species } from "./model.ts";
import type { PropKind } from "./routines.ts";
import type { PropAtlas, RigAssets } from "./rig-assets.ts";
import { clamp, ease, mix, raisedPawAngle, type BodyFrame } from "./rig-pose.ts";
import type { RigShapes } from "./rig-shapes.ts";
import { studioHands } from "./rig-studio.ts";
import type { Arm, DrawOptions, Point } from "./rig-types.ts";

export function restingHands(name: Species, pose: Pose, sit: number, { joint, deskMix }: BodyFrame, { armShapes, torsoShapes }: RigShapes) {
  // Every activity uses the same measured shoulder sockets. The tired posture
  // moves both shoulders together with the authored slump.
  const onKeys = name === "fox" || name === "cat";
  const far = joint("farArm"), near = joint("nearArm"), armBase = mix(-.04 * sit, onKeys ? -.07 : .03, deskMix);
  const nearShape=armShapes[name].nearArm, farShape=armShapes[name].farArm;
  const nearAngle=armBase+pose.nearArmAngle;
  const nearRest={x:near.x+nearShape.v.x*Math.cos(nearAngle)-nearShape.v.y*Math.sin(nearAngle),y:near.y+nearShape.v.x*Math.sin(nearAngle)+nearShape.v.y*Math.cos(nearAngle)};
  const reach=name==="bird"?Math.hypot(farShape.v.x,farShape.v.y):Math.hypot(farShape.e.x,farShape.e.y)+Math.hypot(farShape.v.x-farShape.e.x,farShape.v.y-farShape.e.y);
  const edgeReach=FAR_LIMBS[name]!.restEdge ?? .17;
  function outerGrip(desiredY:number){
    let y=desiredY,x=torsoShapes[name].rightAt(y)+farShape.w*edgeReach;
    for(let step=0;step<80&&Math.hypot(x-far.x,y-far.y)>reach*.97&&y>far.y+2;step++){
      y-=.25;x=torsoShapes[name].rightAt(y)+farShape.w*edgeReach;
    }
    return {x,y};
  }
  // Keep the approved basic silhouette outside a desk chair. The desk's
  // relaxed arm is a separate base pose, blended by physical seating rather
  // than the work flag so stopping work cannot switch it while still seated.
  const baseRest = outerGrip(nearRest.y - 4);
  const relaxed = Math.atan2(nearShape.v.y, nearShape.v.x) + armBase;
  const baseAngle = Math.atan2(baseRest.y - far.y, baseRest.x - far.x);
  const angle = baseAngle + Math.atan2(Math.sin(relaxed - baseAngle), Math.cos(relaxed - baseAngle)) * deskMix;
  const radius = mix(Math.hypot(baseRest.x - far.x, baseRest.y - far.y), Math.hypot(farShape.v.x, farShape.v.y), deskMix);
  const resting = !onKeys || deskMix === 0 ? baseRest : { x: far.x + radius * Math.cos(angle), y: far.y + radius * Math.sin(angle) };
  const restX=resting.x,restY=resting.y;
  const rx=restX-far.x,ry=restY-far.y,swing=pose.farArmAngle;
  const naturalHands={nearArm:nearRest,farArm:{x:far.x+rx*Math.cos(swing)-ry*Math.sin(swing),y:far.y+rx*Math.sin(swing)+ry*Math.cos(swing)}};
  // Preserve the accepted standing wing silhouette: its old rigid tip was
  // on the native socket-to-palm circle. Only interactions fold its two bones.
  if(name==="bird"){
    const angle=Math.atan2(naturalHands.farArm.y-far.y,naturalHands.farArm.x-far.x),radius=Math.hypot(farShape.v.x,farShape.v.y);
    naturalHands.farArm={x:far.x+radius*Math.cos(angle),y:far.y+radius*Math.sin(angle)};
  }
  return { far, near, armBase, farShape, nearShape, rx, ry, reach, outerGrip, naturalHands };
}

/** Resolve shoulder arcs, hand goals and prop anchors together in torso coordinates. */
export function solveHandTargets(
  options: DrawOptions, assets: RigAssets, shapes: RigShapes, frame: BodyFrame, rest: ReturnType<typeof restingHands>,
  mouthLocal: Point, besideCheek: (down: number) => Point, inverseWorld: (point: Point) => Point,
) {
  const { species: name, routine = null, heldProp = null, workstation = null, raisedHand = 0 } = options;
  if (routine?.studio) return {
    ...studioHands(options, assets, shapes, frame, rest, mouthLocal),
    object: null, objectPoint: null, tableNote: null, handMix: 0,
  };
  const { props, characters } = assets;
  const { armShapes, cupGrips } = shapes;
  const { joint, bodyAngle } = frame;
  const { far, near, armBase, farShape, nearShape, rx, ry, reach, outerGrip, naturalHands } = rest;
  const rig = characters[name], headFrame = rig.frames.head, nearRest = naturalHands.nearArm;
  const goals: Partial<Record<Arm, Point>> = {}, mixes: Partial<Record<Arm, number>> = {};
  // Work can finish halfway through a gesture. Keep its physical desk and
  // use the routine's own envelope both while working and during release.
  const desk = workstation ?? (routine?.kind.startsWith("work-") ? options.deskSeat : null);
  const handMix = routine?.handMix || 0, mode = routine?.handMode;
  // Raise the near arm backwards in a stretch, and reach forwards to the chin.
  // Keep each arc's cut away from the downward resting pose.
  const arcFor = (key: Arm) => {
    if (key === "nearArm" && (mode === "stretch" || mode === "wave")) return Math.PI;
    return desk || mode === "yawn" ? 0 : null;
  };
  // Rotate around the shoulder while blending reach. A straight interpolation
  // through the shoulder crushed the sprite halfway through waves and yawns.
  function arcAngle(key: Arm, start: Point, end: Point, t: number, arcReference: number | null) {
    const s = joint(key), { v } = armShapes[name][key];
    // Keep winding anchored to the authored resting arm. A moving start angle
    // must not choose a different semicircle when it crosses the target antipode.
    const reference = arcReference ?? (key === "farArm" ? Math.atan2(ry, rx) : Math.atan2(v.y, v.x) + armBase);
    const angleAt = (point: Point) => { const a = Math.atan2(point.y - s.y, point.x - s.x) - reference; return reference + Math.atan2(Math.sin(a), Math.cos(a)); };
    return mix(angleAt(start), angleAt(end), t);
  }
  function handArc(key: Arm, start: Point, end: Point, t: number, arcReference: number | null = null) {
    if (t <= 0) return start;
    if (t >= 1) return end;
    const s = joint(key), angle = arcAngle(key, start, end, t, arcReference);
    const radius = mix(Math.hypot(start.x - s.x, start.y - s.y), Math.hypot(end.x - s.x, end.y - s.y), t);
    return { x: s.x + Math.cos(angle) * radius, y: s.y + Math.sin(angle) * radius };
  }
  const aim = (key: Arm, point: Point, weight = 1) => {
    if (goals[key])
      goals[key] = handArc(key, goals[key]!, point, clamp(weight), arcFor(key));
    else {
      goals[key] = point;
      mixes[key] = clamp(weight);
    }
  };
  if (desk && mode !== "note") {
    // The front paw meets the closest key row along its native shoulder arc.
    // A paper tool has a second exposed edge on which to rest the back paw.
    const tap = mode === "keyboard" ? routine!.poseDelta : null;
    const contact = (key: "nearHand" | "farHand", amount: number) => {
      const point = inverseWorld(desk[key]);
      point.y -= Math.abs(amount) * 12;
      return point;
    };
    const a = contact("nearHand", tap?.nearArmAngle ?? 0);
    const b = contact("farHand", tap?.farArmAngle ?? 0);
    if (desk.tool === "laptop") a.x -= 6;
    const contactMix = routine ? handMix : workstation?.contactMix ?? 0;
    aim("nearArm", a, contactMix);
    aim("farArm", desk.tool === "laptop" ? b : outerGrip(b.y), contactMix);
  }
  if (mode === "chin" || (mode === "prop" && name !== "bird")) {
    // The lid, the dog's ear and the rabbit's cheek hide a raised back paw.
    if (desk?.tool === "laptop" || name === "dog" || name === "rabbit") {
      const cheekTarget = name === "cat" ? { x: near.x + nearShape.w * .78, y: near.y - 9 }
        : name === "rabbit" ? { x: near.x + nearShape.w * .72, y: near.y - 12 }
        : { x: near.x + nearShape.w * .55, y: near.y - 10 };
      aim("nearArm", cheekTarget, handMix);
    } else aim("farArm", besideCheek(10), handMix);
  }
  else if (mode === "yawn")
    // Cover the mouth with the camera-side limb. Pulling the hidden far
    // forearm through the cheek required an impossible foreground fragment.
    aim("nearArm", {x:mouthLocal.x-headFrame.suggestedWidth*.18,y:mouthLocal.y+5}, handMix);
  else if (mode === "stretch" && routine?.kind === "stroll-stretch") {
    // On a stroll, each its own: the otter's arms wide, the cat's paws forward as its back lengthens,
    // the bird's wings out, the dog's shoulders up, the rabbit's paws high, the fox's lopsided, the
    // panda's big, the chinchilla's reaching out to either side.
    const own: Record<Species, readonly [readonly [number, number], readonly [number, number]]> = { otter: [[-18, 4], [16, 2]], cat: [[16, 14], [20, 12]], bird: [[-26, 0], [22, -4]], dog: [[-12, -12], [10, -10]], rabbit: [[-6, -26], [6, -24]], fox: [[-10, -22], [14, 10]], panda: [[-21, -10], [21, -8]], hedgehog: [[-14, -8], [15, -4]] }, [a, b] = own[name];
    aim("nearArm", { x: near.x + a[0], y: near.y + a[1] }, handMix);
    aim("farArm", { x: far.x + b[0], y: far.y + b[1] }, handMix);
  }
  else if (mode === "loosen") {
    // Loosen each wrist beside the body. A far target inside the chest
    // disappears behind the required torso occlusion.
    const circle = routine!.poseDelta.nearArmAngle * 40;
    aim("farArm", outerGrip(naturalHands.farArm.y-3+circle*.2), handMix);
    aim("nearArm", { x: nearRest.x+circle*.2, y: nearRest.y-3 }, handMix);
  }
  else if (mode === "habit" && name !== "dog") {
    // The otter fidgets with its paws at the body edges; both remain visible.
    const rub = routine!.poseDelta.nearArmAngle * 40;
    aim("farArm", outerGrip(naturalHands.farArm.y-1+rub*.12), handMix);
    aim("nearArm", { x: nearRest.x+rub*.15, y: nearRest.y-2 }, handMix);
  }
  else if (mode === "stretch") {
    const gestures: Record<Species, readonly [
      readonly [
        number,
        number
      ],
      readonly [
        number,
        number
      ]
    ]> = { cat: [[-15, -11], [12, -8]], otter: [[-16, 5], [14, 3]], bird: [[-24, 2], [20, -3]], dog: [[-14, -9], [12, 5]], rabbit: [[-12, -18], [10, -11]], fox: [[-16, -7], [11, 7]], panda: [[-15, 6], [15, 5]], hedgehog: [[-12, -5], [10, 7]] }, [a, b] = name === "bird" && desk ? ([[-19, -24], [20, -22]] as const) : gestures[name], amount = desk ? .78 : 1;
    aim("nearArm", { x: near.x + a[0] * amount, y: near.y + a[1] * amount }, handMix);
    aim("farArm", { x: far.x + b[0] * amount, y: far.y + b[1] * amount }, handMix);
  }
  else if (mode === "wave") {
    const { v } = armShapes[name].nearArm, radius = Math.hypot(v.x, v.y) * 1.05, angle = Math.PI + .45 + 1.2 * (routine!.poseDelta.nearArmAngle + .7 * handMix);
    aim("nearArm", { x: near.x + radius * Math.cos(angle), y: near.y + radius * Math.sin(angle) }, handMix);
  }
  else if (mode === "gesture")
    aim("nearArm", { x: near.x + 14, y: near.y + 2 + routine!.poseDelta.nearArmAngle * 15 }, handMix);
  // Prop coordinates are in the same torso frame as the visible hand pixels.
  // Cup goes in the far hand, leaving the near hand free for help signals.
  const propKind = routine?.prop?.kind || heldProp;
  let farGripVector=farShape.v;
  let object: {
    kind: PropKind;
    frame: PropAtlas["frames"][PropKind];
    w: number;
    h: number;
    pivot: Point;
    origin: Point;
    angle: number;
    cupYaw?: number;
    frontGrip?: number;
    shear?: number;
  } | null = null;
  let tableNote = null;
  if (propKind === "cup") {
    const sniff = name === "dog" && routine?.kind === "stroll-sip" ? .85 * Math.sin(Math.PI * clamp(routine!.progress / .26)) ** 2 : 0;
    const f = props.frames.cup, w = 20, h = w * f.rect.height / f.rect.width, lift = Math.max(routine?.prop?.lift || 0, sniff);
    const turn=clamp(lift),nativeLip=f.normalizedAnchors["lip"]!,nativeHandle=f.normalizedAnchors["handle"]!,lowerHandle=f.normalizedAnchors["handleLower"]!,center=f.normalizedAnchors["teaCenter"]!;
    // Only the handle turns around the mug. The mouth stays on the face-side
    // rim, sliding toward the front lip for a shorter reach.
    const cupYaw=Math.cos(Math.PI*turn);
    const handle={x:center.x+(mix(nativeHandle.x,lowerHandle.x,turn)-center.x)*cupYaw,y:mix(nativeHandle.y,lowerHandle.y,turn)};
    const finger=cupGrips.get(name)!,frame=farShape.f;
    farGripVector={x:mix(farShape.v.x,(finger.x-frame.pivot.x)*farShape.w*(frame.mirrorX?-1:1),turn),y:mix(farShape.v.y,(finger.y-frame.pivot.y)*farShape.h,turn)};
    const mouthGoal = { x: mouthLocal.x, y: mouthLocal.y };
    const minimum=Math.abs(Math.hypot(farShape.e.x,farShape.e.y)-Math.hypot(farGripVector.x-farShape.e.x,farGripVector.y-farShape.e.y));
    const maximum=Math.hypot(farShape.e.x,farShape.e.y)+Math.hypot(farGripVector.x-farShape.e.x,farGripVector.y-farShape.e.y);
    // The mug has its own upright frame. Sitting or leaning the torso must
    // not tip a carried drink; only the sip changes its room-space angle.
    const inRoom=(p:Point)=>({x:p.x*Math.cos(bodyAngle)-p.y*Math.sin(bodyAngle),y:p.x*Math.sin(bodyAngle)+p.y*Math.cos(bodyAngle)});
    const sip= routine?.prop?.lift||0;
    const front = f.normalizedAnchors["frontLip"]!;
    const anchor = (t: number) => ({
      x: (handle.x - mix(nativeLip.x, front.x, t)) * w,
      y: (handle.y - mix(nativeLip.y, front.y, t * (2 - t))) * h,
    });
    const preferred = sip ? routine!.prop!.tilt / sip : 0;
    // Solve for the first reachable point on the curved rim. Keep the same
    // grip and the same arm length through the whole lift.
    let start = 0, end = 1.45;
    const distance = (t: number) => {
      const d = anchor(t), a = preferred - bodyAngle;
      return Math.hypot(mouthGoal.x - far.x + d.x * Math.cos(a) - d.y * Math.sin(a),
        mouthGoal.y - far.y + d.x * Math.sin(a) + d.y * Math.cos(a));
    };
    if (sip && distance(0) > maximum) {
      for (let i = 0; i < 10; i++) {
        const mid = (start + end) / 2;
        if (distance(mid) > maximum) start = mid;
        else end = mid;
      }
    } else end = 0;
    const delta = anchor(end);
    const sipAngle=sip>0?cupAngleForReach(inRoom(far),inRoom(mouthGoal),delta,minimum,maximum,preferred):0;
    const tilt=sip*sipAngle-bodyAngle;
    const raised = { x: mouthGoal.x + delta.x * Math.cos(tilt) - delta.y * Math.sin(tilt), y: mouthGoal.y + delta.x * Math.sin(tilt) + delta.y * Math.cos(tilt) };
    const low=naturalHands.farArm;
    object = { kind: "cup", frame: f, w, h, pivot: handle, origin: handArc("farArm", low, raised, lift), angle: tilt,cupYaw,frontGrip:ease(clamp((lift-.35)/.25)) };
  }
  else if (propKind === "notepad" && desk) {
    tableNote = desk.note;
    const writing = inverseWorld(desk.note.anchors["writingSurface"]!);
    writing.x += routine!.poseDelta.nearArmAngle * 22;
    writing.y += routine!.poseDelta.nearArmAngle * 6;
    aim("nearArm", { x: writing.x - (desk.tool === "laptop" ? 6 : 2), y: writing.y - 4 }, handMix);
    // Keep the far paw behind the lid on the keys, or beside a paper tool.
    const point = inverseWorld(desk.tool === "laptop" ? desk.farHand : desk.note.anchors["rightGrip"]!);
    aim("farArm", desk.tool === "laptop" ? point : outerGrip(point.y), handMix);
  }
  else if (propKind === "newspaper" || propKind === "notepad") {
    const paper = propKind === "newspaper", openness = routine!.prop!.openness;
    const f = props.frames[propKind], w = paper ? mix(31, 48, openness) : 42, h = w * f.rect.height / f.rect.width * (paper ? .52 : .65);
    object = { kind: propKind, frame: f, w, h, pivot: { x: .5, y: .8 }, origin: { x: 5, y: mix(-8, -17, paper ? routine!.prop!.lift : handMix) + (paper && name === "bird" ? 9 : 0) }, angle: routine!.prop!.tilt + routine!.prop!.pageTurn * .065,shear:paper ? -.56 - .08 * routine!.prop!.pageTurn : 0 };
  }
  function objectPoint(anchor: string): Point {
    const current = object!;
    const a = current.kind==="cup"&&anchor==="handle"?current.pivot:current.frame.normalizedAnchors[anchor]!,dy = (a.y - current.pivot.y) * current.h,dx = (a.x - current.pivot.x) * current.w+(current.shear||0)*dy;
    return { x: current.origin.x + dx * Math.cos(current.angle) - dy * Math.sin(current.angle), y: current.origin.y + dx * Math.sin(current.angle) + dy * Math.cos(current.angle) };
  }
  if (object) {
    if (object.kind === "cup") {
      goals.farArm = objectPoint("handle");
      mixes.farArm = 1;

    }
    else {
      const support=outerGrip(naturalHands.farArm.y-(object.kind==="notepad"?6:2)*(routine?.prop?.lift||handMix));
      if(object.kind==="newspaper"){
        // Read at arm's length instead of displaying the paper on the chest.
        // Both grips move forward in the character's frame; the nearer arm
        // retains its authored radius and the far elbow retains its bend.
        const nearReach = Math.hypot(nearShape.v.x, nearShape.v.y);
        const lower = 1 - routine!.prop!.lift;
        const turn = routine!.prop!.pageTurn;
        const a = .49 + .48 * lower;
        const b = .45 + .52 * lower - .09 * turn;
        aim("nearArm", { x: near.x + nearReach * Math.cos(a), y: near.y + nearReach * Math.sin(a) }, handMix);
        aim("farArm", { x: far.x + reach * .97 * Math.cos(b), y: far.y + reach * .97 * Math.sin(b) }, handMix);
      }else{
        aim("farArm",support,handMix);
      }
    }
  }
  function handTarget(key: Arm, raise = raisedHand): Point {
    const {v}=armShapes[name][key],shoulder=joint(key),natural=naturalHands[key];
    const goal = goals[key], weight = mixes[key] || 0;
    if (key === "farArm") return goal ? handArc(key, natural, goal, weight, arcFor(key)) : natural;
    // Keep the gesture's unwrapped angle through both blends. Projecting it
    // to a point and wrapping it again at +x flips a releasing chin or yawn.
    const gesture = goal ? arcAngle(key, natural, goal, weight, arcFor(key)) : Math.atan2(natural.y - shoulder.y, natural.x - shoulder.x);
    const theta = mix(gesture, raisedPawAngle(options.raiseFrom), raise), radius = Math.hypot(v.x, v.y);
    return { x: shoulder.x + radius * Math.cos(theta), y: shoulder.y + radius * Math.sin(theta) };
  }
  const fs = armShapes[name].farArm, farTarget=handTarget("farArm");
  const farPose = articulateArm(far,fs.e,{x:farGripVector.x-fs.e.x,y:farGripVector.y-fs.e.y},farTarget);
  // Props follow real palms, so a far-away grip cannot stretch an animal's arm.
  if (object?.kind === "cup") {
    object.origin = farPose.hand;
  }
  else if(object?.kind==="notepad"){
    const a=object.frame.normalizedAnchors["rightGrip"]!,dx=(a.x-object.pivot.x)*object.w,dy=(a.y-object.pivot.y)*object.h;
    object.origin={x:farPose.hand.x-dx*Math.cos(object.angle)+dy*Math.sin(object.angle),y:farPose.hand.y-dx*Math.sin(object.angle)-dy*Math.cos(object.angle)};
    const writing = objectPoint("writingSurface");
    goals.nearArm = { x: writing.x - 2 + routine!.poseDelta.nearArmAngle * 8, y: writing.y - 4 };
    mixes.nearArm = handMix;
  }
  const actualHands = { nearArm: handTarget("nearArm"), farArm: farPose.hand };
  // A sheet is fitted to the two grips with one similarity transform.
  if (object?.kind === "newspaper") {
    const left = object.frame.normalizedAnchors["leftGrip"]!;
    const right = object.frame.normalizedAnchors["rightGrip"]!;
    const dy = (right.y - left.y) * object.h, dx = (right.x - left.x) * object.w+(object.shear||0)*dy;
    // Once the near paw lets go, the fading sheet follows its ordinary
    // release arc. Pulling that grip up with the help paw doubles its width.
    const a = raisedHand > 0 ? handTarget("nearArm", 0) : actualHands.nearArm, b = actualHands.farArm;
    const scale = Math.hypot(b.x-a.x,b.y-a.y) / Math.hypot(dx,dy);
    object.angle = Math.atan2(b.y-a.y,b.x-a.x) - Math.atan2(dy,dx);
    object.w *= scale; object.h *= scale;
    const oy = (left.y-object.pivot.y)*object.h,ox = (left.x-object.pivot.x)*object.w+(object.shear||0)*oy;
    object.origin = {x:a.x-ox*Math.cos(object.angle)+oy*Math.sin(object.angle),y:a.y-ox*Math.sin(object.angle)-oy*Math.cos(object.angle)};
  }
  return { farPose, actualHands, object, objectPoint, tableNote, handMix, items: [] };
}
