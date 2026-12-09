import { articulateArm, cupAngleForReach, FAR_LIMBS } from "./anatomy.ts";
import type { Pose } from "./motion.ts";
import type { Species } from "./model.ts";
import type { PropKind } from "./routines.ts";
import type { PropAtlas, RigAssets } from "./rig-assets.ts";
import { clamp, ease, mix, type BodyFrame } from "./rig-pose.ts";
import type { RigShapes } from "./rig-shapes.ts";
import type { Arm, DrawOptions, Point } from "./rig-types.ts";

export function restingHands(name: Species, pose: Pose, sit: number, { joint, deskMix }: BodyFrame, { armShapes, torsoShapes }: RigShapes) {
  // Every activity uses the same measured shoulder sockets. The tired posture
  // moves both shoulders together with the authored slump.
  const far = joint("farArm"), near = joint("nearArm"), armBase = mix(-.04 * sit, -.28, deskMix);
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
  const resting = name === "bird" || deskMix === 0 ? baseRest : { x: far.x + radius * Math.cos(angle), y: far.y + radius * Math.sin(angle) };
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
  const { species: name, routine = null, heldProp = null, work = false, workstation = null,
    windowSill = null, reserveNearHand = false, raisedHand = 0 } = options;
  const { props, characters } = assets;
  const { armShapes, cupGrips } = shapes;
  const { joint, bodyAngle, unit } = frame;
  const { far, near, armBase, farShape, nearShape, rx, ry, reach, outerGrip, naturalHands } = rest;
  const rig = characters[name], headFrame = rig.frames.head, nearRest = naturalHands.nearArm;
  const goals: Partial<Record<Arm, Point>> = {}, mixes: Partial<Record<Arm, number>> = {};
  // Rotate around the shoulder while blending reach. A straight interpolation
  // through the shoulder crushed the sprite halfway through waves and yawns.
  function handArc(key: Arm, start: Point, end: Point, t: number, arcReference: number | null = null) {
    if (t <= 0)
      return start;
    if (t >= 1)
      return end;
    const s = joint(key), f = rig.frames[key], p = characters[name].hands[key];
    // Keep winding anchored to the authored resting arm. A moving start angle
    // must not choose a different semicircle when it crosses the target antipode.
    const reference = arcReference ?? (key==="farArm"?Math.atan2(ry,rx):Math.atan2((p.y-f.pivot.y)*f.rect.height/f.rect.width,(p.x-f.pivot.x)*(f.mirrorX?-1:1))+armBase);
    const angleAt = (point: Point) => { const a = Math.atan2(point.y - s.y, point.x - s.x) - reference; return reference + Math.atan2(Math.sin(a), Math.cos(a)); };
    const a = angleAt(start), b = angleAt(end), radius = mix(Math.hypot(start.x - s.x, start.y - s.y), Math.hypot(end.x - s.x, end.y - s.y), t), angle = mix(a, b, t);
    return { x: s.x + Math.cos(angle) * radius, y: s.y + Math.sin(angle) * radius };
  }
  const aim = (key: Arm, point: Point, weight = 1) => { if (!(reserveNearHand && key === "nearArm")) {
    if (goals[key])
      goals[key] = handArc(key, goals[key]!, point, clamp(weight), work ? -Math.PI / 2 : null);
    else {
      goals[key] = point;
      mixes[key] = clamp(weight);
    }
  } };
  const handMix = routine?.handMix || 0, mode = routine?.handMode;
  if (work && workstation && mode!=="note") {
    aim("nearArm", inverseWorld(workstation.nearHand), workstation.contactMix ?? 1);
    aim("farArm", inverseWorld(workstation.farHand), workstation.contactMix ?? 1);
  }
  if (mode === "keyboard" && workstation) {
    const tapping = (key: "nearHand" | "farHand", value: number) => { const point = inverseWorld(workstation[key]); return { ...point, y: point.y - Math.abs(value) * 4 }; };
    aim("nearArm", tapping("nearHand", routine!.poseDelta.nearArmAngle));
    aim("farArm", tapping("farHand", routine!.poseDelta.farArmAngle));
  }
  else if (mode === "chin") aim("farArm",besideCheek(10),handMix);
  else if (mode === "yawn")
    // Cover the mouth with the camera-side limb. Pulling the hidden far
    // forearm through the cheek required an impossible foreground fragment.
    aim("nearArm", {x:mouthLocal.x-headFrame.suggestedWidth*.18,y:mouthLocal.y+5}, handMix);
  else if (mode === "stretch" && routine?.kind === "stroll-stretch") {
    // On a stroll, each its own: the otter's arms wide, the cat's paws forward as its back lengthens,
    // the bird's wings out, the dog's shoulders up, the rabbit's paws high, the fox's lopsided, the
    // panda's big, the hedgehog's close to its body.
    const own: Record<Species, readonly [readonly [number, number], readonly [number, number]]> = { otter: [[-18, 4], [16, 2]], cat: [[16, 14], [20, 12]], bird: [[-26, 0], [22, -4]], dog: [[-12, -12], [10, -10]], rabbit: [[-6, -26], [6, -24]], fox: [[-10, -22], [14, 10]], panda: [[-21, -10], [21, -8]], hedgehog: [[-8, -4], [8, 4]] }, [a, b] = own[name];
    aim("nearArm", { x: near.x + a[0], y: near.y + a[1] }, handMix);
    aim("farArm", { x: far.x + b[0], y: far.y + b[1] }, handMix);
  }
  else if (mode === "prop" && name!=="hedgehog" && name!=="bird") aim("farArm",besideCheek(10),handMix);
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
    ]> = { cat: [[-15, -11], [12, -8]], otter: [[-16, 5], [14, 3]], bird: [[-24, 2], [20, -3]], dog: [[-14, -9], [12, 5]], rabbit: [[-12, -18], [10, -11]], fox: [[-16, -7], [11, 7]], panda: [[-15, 6], [15, 5]], hedgehog: [[-12, -5], [10, 7]] }, [a, b] = name === "bird" && work ? ([[-19, -24], [20, -22]] as const) : gestures[name], amount = work ? .78 : 1;
    aim("nearArm", { x: near.x + a[0] * amount, y: near.y + a[1] * amount }, handMix);
    aim("farArm", { x: far.x + b[0] * amount, y: far.y + b[1] * amount }, handMix);
  }
  else if (mode === "wave") {
    const { v } = armShapes[name].nearArm, radius = Math.hypot(v.x, v.y) * 1.05, angle = Math.PI + .45 + 1.2 * (routine!.poseDelta.nearArmAngle + .7 * handMix);
    aim("nearArm", { x: near.x + radius * Math.cos(angle), y: near.y + radius * Math.sin(angle) }, handMix);
  }
  else if (mode === "gesture")
    aim("nearArm", { x: near.x + 14, y: near.y + 2 + routine!.poseDelta.nearArmAngle * 15 }, handMix);
  else if (mode === "sill" && windowSill) {
    const target = inverseWorld(windowSill), reach = Math.hypot(target.x - far.x, target.y - far.y);
    if (!heldProp && reach <= 35)
      aim("farArm", target, handMix);
  }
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
  let tableNote = false;
  if (propKind === "cup") {
    const sniff = name === "dog" && routine?.kind === "stroll-sip" ? .85 * Math.sin(Math.PI * clamp(routine!.progress / .26)) ** 2 : 0;
    const f = props.frames.cup, w = 20, h = w * f.rect.height / f.rect.width, lift = Math.max(routine?.prop?.lift || 0, sniff);
    const turn=clamp(lift),nativeLip=f.normalizedAnchors["lip"]!,nativeHandle=f.normalizedAnchors["handle"]!,lowerHandle=f.normalizedAnchors["handleLower"]!,center=f.normalizedAnchors["teaCenter"]!;
    // The handle and the rim contact roll together around the cylinder.
    // Its body stays upright and never collapses or flips sideways.
    const cupYaw=Math.cos(Math.PI*turn);
    const lip={x:center.x+(nativeLip.x-center.x)*cupYaw,y:nativeLip.y};
    const handle={x:center.x+(mix(nativeHandle.x,lowerHandle.x,turn)-center.x)*cupYaw,y:mix(nativeHandle.y,lowerHandle.y,turn)};
    const finger=cupGrips.get(name)!,frame=farShape.f;
    farGripVector={x:mix(farShape.v.x,(finger.x-frame.pivot.x)*farShape.w*(frame.mirrorX?-1:1),turn),y:mix(farShape.v.y,(finger.y-frame.pivot.y)*farShape.h,turn)};
    const mouthGoal = { x: mouthLocal.x, y: mouthLocal.y };
    const delta = { x: (handle.x - lip.x) * w, y: (handle.y - lip.y) * h };
    const minimum=Math.abs(Math.hypot(farShape.e.x,farShape.e.y)-Math.hypot(farGripVector.x-farShape.e.x,farGripVector.y-farShape.e.y));
    const maximum=Math.hypot(farShape.e.x,farShape.e.y)+Math.hypot(farGripVector.x-farShape.e.x,farGripVector.y-farShape.e.y);
    // The mug has its own upright frame. Sitting or leaning the torso must
    // not tip a carried drink; only the sip changes its room-space angle.
    const inRoom=(p:Point)=>({x:p.x*Math.cos(bodyAngle)-p.y*Math.sin(bodyAngle),y:p.x*Math.sin(bodyAngle)+p.y*Math.cos(bodyAngle)});
    const sip= routine?.prop?.lift||0;
    const sipAngle=sip>0?cupAngleForReach(inRoom(far),inRoom(mouthGoal),delta,minimum,maximum,routine!.prop!.tilt/sip):0;
    const tilt=sip*sipAngle-bodyAngle;
    const raised = { x: mouthGoal.x + delta.x * Math.cos(tilt) - delta.y * Math.sin(tilt), y: mouthGoal.y + delta.x * Math.sin(tilt) + delta.y * Math.cos(tilt) };
    const low=naturalHands.farArm;
    object = { kind: "cup", frame: f, w, h, pivot: handle, origin: handArc("farArm", low, raised, lift), angle: tilt,cupYaw,frontGrip:ease(clamp((lift-.35)/.25)) };
  }
  else if (propKind === "notepad" && workstation?.note) {
    tableNote = true;
    const writing = inverseWorld(workstation.note.anchors["writingSurface"]!);
    writing.x += routine!.poseDelta.nearArmAngle * 22;
    writing.y += routine!.poseDelta.nearArmAngle * 6;
    aim("nearArm", { x: writing.x - 2, y: writing.y - 4 }, handMix);
    // On paper, steady the outer edge. On a laptop, steady the top of the
    // screen while the near paw writes in the separate note on the other side.
    const screenA=workstation.screen[0]!,screenB=workstation.screen[1]!;
    const support=workstation.tool==="laptop"
      ? {x:mix(screenA.x,screenB.x,.42),y:mix(screenA.y,screenB.y,.42)-unit}
      : workstation.note.anchors["rightGrip"]!;
    aim("farArm",inverseWorld(support),handMix);
  }
  else if (propKind === "newspaper" || propKind === "notepad") {
    const paper = propKind === "newspaper", openness = routine!.prop!.openness;
    const f = props.frames[propKind], w = paper ? mix(31, 48, openness) : 42, h = w * f.rect.height / f.rect.width * (paper ? .62 : .65);
    object = { kind: propKind, frame: f, w, h, pivot: { x: .5, y: .8 }, origin: { x: 5, y: mix(-8, -17, paper ? routine!.prop!.lift : handMix) + (paper && name === "bird" ? 9 : 0) }, angle: routine!.prop!.tilt + routine!.prop!.pageTurn * .065,shear:paper?-.38:0 };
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
        const nearReach=Math.hypot(nearShape.v.x,nearShape.v.y);
        aim("nearArm",{x:near.x+nearReach*.88,y:near.y+nearReach*.48},handMix);
        aim("farArm",{x:far.x+reach*.92,y:far.y+reach*.28},handMix);
      }else{
        aim("farArm",support,handMix);
        const a=object.frame.normalizedAnchors["rightGrip"]!;
        const dx=(a.x-object.pivot.x)*object.w,dy=(a.y-object.pivot.y)*object.h;
        object.origin={x:support.x-dx*Math.cos(object.angle)+dy*Math.sin(object.angle),y:support.y-dx*Math.sin(object.angle)-dy*Math.cos(object.angle)};
        const writing=objectPoint("writingSurface");
        aim("nearArm",{x:writing.x-2,y:writing.y-4},handMix);
      }
    }
  }
  // Raise the original short limb around its shoulder; its silhouette stays rigid.
  if (raisedHand > 0) {
    const { v } = armShapes[name].nearArm, radius = Math.hypot(v.x, v.y), angle = Math.PI + 1.36;
    goals.nearArm = { x: near.x + radius * Math.cos(angle), y: near.y + radius * Math.sin(angle) };
    mixes.nearArm = clamp(raisedHand);
  }
  const naturalDesk = work && workstation && name !== "bird" && !object && !reserveNearHand && raisedHand === 0 && (!mode || ["keyboard", "keyboard-rest"].includes(mode));
  function handTarget(key: Arm): Point {
    const {v}=armShapes[name][key],shoulder=joint(key),natural=naturalHands[key];
    const goal = goals[key], weight = mixes[key] || 0, target = naturalDesk ? natural : goal ? handArc(key, natural, goal, weight) : natural;
    if (key === "farArm") return target;
    const theta = Math.atan2(target.y - shoulder.y, target.x - shoulder.x), radius = Math.hypot(v.x, v.y);
    return { x: shoulder.x + radius * Math.cos(theta), y: shoulder.y + radius * Math.sin(theta) };
  }
  const fs = armShapes[name].farArm, farTarget=handTarget("farArm");
  const farPose = articulateArm(far,fs.e,{x:farGripVector.x-fs.e.x,y:farGripVector.y-fs.e.y},farTarget);
  const actualHands = { nearArm: handTarget("nearArm"), farArm: farPose.hand };
  // Props follow real palms, so a far-away grip cannot stretch an animal's arm.
  // A sheet is fitted to the two grips with one similarity transform.
  if (object?.kind === "cup") {
    object.origin = actualHands.farArm;

  }
  else if(object?.kind==="notepad"){
    const a=object.frame.normalizedAnchors["rightGrip"]!,dx=(a.x-object.pivot.x)*object.w,dy=(a.y-object.pivot.y)*object.h;
    object.origin={x:actualHands.farArm.x-dx*Math.cos(object.angle)+dy*Math.sin(object.angle),y:actualHands.farArm.y-dx*Math.sin(object.angle)-dy*Math.cos(object.angle)};
    if(!reserveNearHand&&raisedHand===0){
      const writing=objectPoint("writingSurface");
      goals.nearArm={x:writing.x-2+routine!.poseDelta.nearArmAngle*8,y:writing.y-4};mixes.nearArm=handMix;
      actualHands.nearArm=handTarget("nearArm");
    }
  }
  else if (object) {
    const left = object.frame.normalizedAnchors["leftGrip"]!;
    const right = object.frame.normalizedAnchors["rightGrip"]!;
    const dy = (right.y - left.y) * object.h, dx = (right.x - left.x) * object.w+(object.shear||0)*dy;
    const a = actualHands.nearArm, b = actualHands.farArm;
    const scale = Math.hypot(b.x-a.x,b.y-a.y) / Math.hypot(dx,dy);
    object.angle = Math.atan2(b.y-a.y,b.x-a.x) - Math.atan2(dy,dx);
    object.w *= scale; object.h *= scale;
    const oy = (left.y-object.pivot.y)*object.h,ox = (left.x-object.pivot.x)*object.w+(object.shear||0)*oy;
    object.origin = {x:a.x-ox*Math.cos(object.angle)+oy*Math.sin(object.angle),y:a.y-ox*Math.sin(object.angle)-oy*Math.cos(object.angle)};
  }
  return { farPose, actualHands, object, objectPoint, tableNote, handMix };
}
