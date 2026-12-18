import { NECKS, CUSHION_FEET, FAR_LIMBS, articulateArm } from "./anatomy.ts";
import { groundingShadow } from "./diorama-volume.ts";
import type { Painted } from "./material.ts";
import type { RigAssets } from "./rig-assets.ts";
import { restingHands, solveHandTargets } from "./rig-hands.ts";
import { clamp, ease, mix, posed, type RigPose } from "./rig-pose.ts";
import type { RigShapes } from "./rig-shapes.ts";
import { prepareRigSprites } from "./rig-sprites.ts";
import { frontCarry, type StudioItem } from "./rig-studio.ts";
import type { Arm, Drawn, DrawOptions, Point } from "./rig-types.ts";
import { LAPTOP_LID } from "./workstation.ts";

const BACK_TO_FRONT_LEGS = ["farLeg", "nearLeg"] as const;
const turnFootEase=(value:number)=>{const t=clamp(value),ramp=.05;if(t<ramp)return t*t/(2*ramp*(1-ramp));if(t>1-ramp)return 1-(1-t)**2/(2*ramp*(1-ramp));return(t-ramp/2)/(1-ramp);};

function paint(ctx: CanvasRenderingContext2D, { source, rect: r }: Painted, x: number, y: number, width: number, height: number) {
  ctx.drawImage(source, r.x, r.y, r.width, r.height, x, y, width, height);
}

export async function createRigDraw(assets: RigAssets, shapes: RigShapes, kinematics: RigPose) {
  const { characters, props } = assets;
  const { torsoShapes, armShapes, frontShapes, cupBody, cupHandle } = shapes;
  const { seated, footBase } = kinematics;
  const sprites = await prepareRigSprites(assets, shapes);
  // Rectify the matte lid, using the very same corners as the desk mask.
  // From straight ahead the keyboard is behind it, hidden from view.
  const [a, b, , d] = LAPTOP_LID, r = assets.laptop.data.rect;
  const lid = new DOMMatrix([
    (b!.x - a!.x) / r.width, (b!.y - a!.y) / r.height,
    (d!.x - a!.x) / r.width, (d!.y - a!.y) / r.height,
    (a!.x - r.x) / r.width, (a!.y - r.y) / r.height,
  ]).inverse();

  function cup(ctx: CanvasRenderingContext2D, facing: number, yaw: number, brewing = 0) {
    // The handle turns around the drink independently of the cup body.
    const tea = props.frames.cup.normalizedAnchors["teaCenter"]!;
    const handle = () => {
      ctx.save();
      ctx.translate(tea.x, 0);
      ctx.scale(yaw, 1);
      ctx.translate(-tea.x, 0);
      ctx.clip(cupHandle, "evenodd");
      paint(ctx, sprites.prop("cup", facing * yaw), 0, 0, 1, 1);
      ctx.restore();
    };
    if (yaw === 1) paint(ctx, sprites.prop("cup", facing), 0, 0, 1, 1);
    else {
      if (yaw > 0) handle();
      ctx.save();
      ctx.clip(cupBody);
      paint(ctx, sprites.prop("cup", facing), 0, 0, 1, 1);
      ctx.restore();
      if (yaw < 0) handle();
    }
    if (brewing > 0) {
      ctx.globalAlpha *= brewing;
      ctx.fillStyle = "#82431f";
      ctx.beginPath();
      ctx.ellipse(tea.x, tea.y, .273, .067, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillRect(tea.x - .04, tea.y - .14, .08, .14);
    }
  }

  function paintItem(ctx: CanvasRenderingContext2D, object: StudioItem, facing: number, frontal = false) {
    ctx.save();
    ctx.globalAlpha *= object.opacity;
    ctx.translate(object.origin.x, object.origin.y);
    ctx.rotate(object.angle);
    const flip = object.flip ?? 1;
    ctx.scale(object.w * flip, object.h);
    ctx.translate(-object.pivot.x, -object.pivot.y);
    if (frontal && object.kind === "laptop") {
      ctx.beginPath();
      ctx.roundRect(0, 0, 1, 1, .06);
      ctx.clip();
      // The desk mask includes the soft edge. Sample inside the bezel.
      ctx.translate(-.075, -.075);
      ctx.scale(1.15, 1.15);
      ctx.transform(lid.a, lid.b, lid.c, lid.d, lid.e, lid.f);
    }
    if (object.kind === "cup") cup(ctx, facing, object.yaw ?? 1, object.brewing);
    else paint(ctx, sprites.prop(object.kind, facing * flip), 0, 0, 1, 1);
    ctx.restore();
  }

  return function draw(ctx: CanvasRenderingContext2D, options: DrawOptions): Drawn {
    const { species: name, appearance, x: originX, y, height, direction = 1, turn = 0, sit = 0, alpha = 1, shadow = true, routine = null, heldProp = null, raisedHand = 0, workstation = null, deskSeat = null, support = null, layer = "all", face = null, shoulderDrop = 0 } = options;
    const drawBody = layer !== "hands", drawHands = layer !== "body";
    const pose = posed(options);
    const rig = characters[name];
    if (!rig)
      throw new Error("Unknown cutout species: " + name);
    // Looking and nodding rotate around the measured neck section. Translating
    // the whole head moved its neck out of the collar during routine/survey sums.
    const faceReach = routine?.handMode === "yawn" ? .45* routine.handMix : 0;
    const headAngle = pose.headAngle + Math.atan(pose.lookX * 110 / (rig.frames.head.suggestedWidth * .9)) + pose.headY * 2 + faceReach;
    const frame = seated(name, pose, turn, sit, support, y, height, deskSeat, originX, direction, shoulderDrop);
    const { unit, turning, bodyX, bodyY, bodyAngle, rotate, seatLocal, deskMix, renderOffsetY, renderOffsetX, joint } = frame;
    const x = originX + renderOffsetX;
    const facing = turn >= .5 ? -direction : direction;
    // Head and body change view together, with a shared neck socket and whole-figure turn.
    const front = turn >= .29 && turn <= .71;
    const footYaw = turnFootEase(Math.min(turn / .29, (1 - turn) / .29));
    const turnWidth = 1 - .055 * Math.sin(Math.PI * turn) ** 2;
    const rest = restingHands(name, pose, sit, frame, shapes);
    const { far, farShape, naturalHands } = rest;
    const visualY = y + renderOffsetY;
    const frontShape = frontShapes[name];
    // Match the crops at the crown. A taller front crop needs extra room
    // below the side socket. For a shorter one, ease the side head down
    // into the collar before the switch, keeping the front overlap intact.
    const sideHead = rig.frames.head;
    const sideRise = sideHead.pivot.y * sideHead.suggestedWidth * sideHead.rect.height / sideHead.rect.width;
    const extraRise = frontShape.headHeight * .9 - sideRise;
    const boundaryDrop = Math.max(NECKS[name].frontDrop * .2, extraRise);
    const seatedMix = deskMix || (support ? (name === "bird" ? Math.sin(Math.PI * .5 * clamp(sit)) : ease(sit)) : 0), birdSeat = name === "bird" && Boolean(support || deskSeat), tucked = birdSeat && (deskSeat ? deskMix : sit) >= .92;
    const world = (p: Point, face = 1) => ({ x: x + p.x * unit * turnWidth * face, y: visualY + p.y * unit });
    const paintHead = (image: Painted, pivot: Point, width: number, height: number, px: number, py: number) => {
      if (!drawBody) return;
      ctx.save();
      ctx.translate(px, py);
      ctx.rotate(headAngle);
      paint(ctx, image, -pivot.x * width, -pivot.y * height, width, height);
      ctx.restore();
    };
    ctx.save();
    ctx.globalAlpha = alpha;
    const cushion = support ?? deskSeat?.chair.seat;
    if (drawBody && cushion && sit > 0) {
      ctx.globalAlpha = alpha * seatedMix;
      groundingShadow(ctx, cushion, height, true);
      ctx.globalAlpha = alpha;
    } else if (drawBody && shadow) {
      groundingShadow(ctx, { x, y }, height);
    }
    ctx.translate(x, visualY);
    ctx.scale(unit * turnWidth, unit);
    if (!front) {
      ctx.save();
      ctx.scale(facing, 1);
      // One torso and the same two haunch/paw sprites remain throughout sitting.
      // No alternate pelvis or foot artwork is swapped in at a progress threshold.
      const seatedPelvis = support || deskMix > 0 || birdSeat ? rotate(seatLocal) : null;
      if (drawBody && !tucked) for (const key of BACK_TO_FRONT_LEGS) {
        const foot = key === "farLeg" ? pose.farFoot : pose.nearFoot;
        const f = rig.frames[key], w = f.suggestedWidth * (name === "rabbit" ? 1.06 : 1.02), h = w * f.rect.height / f.rect.width * (name === "rabbit" ? 1.4 : name === "bird" ? 1.3 : 1.25), pixels = characters[name].soles[key];
        let footX = footBase(name, key) + foot.x * 110, footY = ((foot.groundY || 0) - foot.lift) * 110;
        let angle = foot.lift > 0 ? foot.angle : 0;
        // Spread and pivot the real side soles into the authored front soles
        // before changing art. No foot changes location at the view boundary.
        if (turning && !support) {
          const target = frontShape.feet[key];
          footX = mix(footX, target.x / facing, footYaw);
          footY = mix(footY, target.y, footYaw);
        }
        // The little bird folds its rigid feet behind the round belly. No
        // claw-bearing seated cutout is used; hidden feet have no visible landmarks.
        if (seatedPelvis) {
          const [ahead, down, seatAngle] = CUSHION_FEET[name]![key];
          footX = mix(footX, seatedPelvis.x + ahead, seatedMix);
          footY = mix(footY, seatedPelvis.y + down, seatedMix);
          if (!birdSeat) angle = mix(angle, seatAngle, seatedMix);
        }
        // Keep the authored rounded paw silhouette rigid. Its upper haunch is
        // hidden under the belly rather than stretched from the hip to the floor.
        ctx.save();
        ctx.translate(footX, footY);
        ctx.rotate(angle);
        paint(ctx, sprites.part(name, key, facing), -pixels.x * w / f.rect.width, -pixels.y * h / f.rect.height, w, h);
        ctx.restore();
      }
      ctx.save();
      ctx.translate(bodyX, bodyY);
      ctx.rotate(bodyAngle);
      const hp = joint("head");
      const neckX = hp.x, neckY = hp.y + (boundaryDrop - extraRise) * frame.yaw;
      // Keep the mouth registered to source art when the neck pivot is measured
      // off-centre. Prop targets must move with the face, not the old crop centre.
      const headFrame = rig.frames.head, [mouthSourceX,mouthSourceY] = FAR_LIMBS[name]!.mouth;
      const mouthOffset = { x: headFrame.suggestedWidth * (mouthSourceX-headFrame.pivot.x), y: headFrame.suggestedWidth * headFrame.rect.height / headFrame.rect.width * (mouthSourceY-headFrame.pivot.y) };
      const mouthLocal = { x: neckX + mouthOffset.x * Math.cos(headAngle) - mouthOffset.y * Math.sin(headAngle), y: neckY + mouthOffset.x * Math.sin(headAngle) + mouthOffset.y * Math.cos(headAngle) };
      const head = sprites.heads.get(name)![face ?? (pose.blink > .36 ? "blink" : "head")];
      const headShape = head.shape;
      const headOutside=new Path2D();headOutside.addPath(headShape.outside,new DOMMatrix().translate(neckX,neckY).rotate(headAngle*180/Math.PI));
      function clipBackLayer(behindHead=true){ctx.clip(torsoShapes[name].outside,"evenodd");if(behindHead)ctx.clip(headOutside,"evenodd");}
      function besideCheek(down=7){
        const local={x:headShape.rightAt(mouthOffset.y+down)+armShapes[name].farArm.w*.12,y:mouthOffset.y+down};
        return {x:neckX+local.x*Math.cos(headAngle)-local.y*Math.sin(headAngle),y:neckY+local.x*Math.sin(headAngle)+local.y*Math.cos(headAngle)};
      }

      const inverseWorld = (point: Point) => {
        const px = (point.x - x) / (unit * turnWidth * facing) - bodyX, py = (point.y - visualY) / unit - bodyY;
        return { x: px * Math.cos(bodyAngle) + py * Math.sin(bodyAngle), y: -px * Math.sin(bodyAngle) + py * Math.cos(bodyAngle) };
      };
      const { farPose, actualHands, object, objectPoint, tableNote, handMix, items } =
        solveHandTargets(options, assets, shapes, frame, rest, mouthLocal, besideCheek, inverseWorld);
      const surface = workstation ?? deskSeat;
      const cutY = surface ? mix(surface.rearY, surface.foregroundY, deskMix) : 0;
      function arm(key: Arm, stage: "upper"|"forearm"|"paw"|"whole" = "whole") {
        const isFar=key==="farArm";
        if (isFar && stage==="upper" && !drawBody) return;
        if (isFar && stage === "forearm" && !drawBody && !(surface && layer === "hands")) return;
        if (stage === "paw" && !drawHands && !(surface && layer === "body")) return;
        if (surface && layer === "hands" && stage === "forearm" && cutY <= surface.rearY + 1e-4) return;
        const { f,w,h,v,elbow }=armShapes[name][key], shoulder=joint(key), target=actualHands[key];
        const isUpper=stage==="upper",lower=isFar&&!isUpper;
        const pivot=lower?elbow:f.pivot, origin=lower?farPose.elbow:shoulder;
        const rotation=isFar?(isUpper?farPose.upperRotation:farPose.lowerRotation):Math.atan2(target.y-shoulder.y,target.x-shoulder.x)-Math.atan2(v.y,v.x);
        const sprite = sprites.part(name, key, f.mirrorX ? -facing : facing, appearance?.color);
        ctx.save();
        // This is the back layer, including desk restoration and prop grips.
        // The torso always occludes the far arm. The face also hides its sleeve;
        // only the grip wraps in front of a cup held in front of the face.
        if(isFar)clipBackLayer(stage !== "paw" || (object?.kind !== "cup" && !items.length));
        if (surface && layer !== "all" && !(isFar && (stage === "upper" || (stage === "forearm" && layer === "body")))) {
          // As the sitter rises, shrink the strip restored above the desk to
          // its rear edge. Keep the far sleeve behind the face in both passes.
          const top = layer === "hands" ? (stage === "forearm" ? surface.rearY : y - height * 4) : cutY;
          const bottom = layer === "hands" ? cutY : y + height * 4;
          const polygon=[{x:x-height*4,y:top},{x:x+height*4,y:top},{x:x+height*4,y:bottom},{x:x-height*4,y:bottom}].map(inverseWorld);
          ctx.beginPath();polygon.forEach((p,i)=>i?ctx.lineTo(p.x,p.y):ctx.moveTo(p.x,p.y));ctx.closePath();ctx.clip();
        }
        ctx.translate(origin.x,origin.y);ctx.rotate(rotation);ctx.scale(f.mirrorX?-1:1,1);
        if(isFar&&name==="otter"&&(isUpper||stage==="forearm")){
          const hand=characters[name].hands.farArm,dx=(isUpper?f.pivot.x-elbow.x:hand.x-elbow.x)*w,dy=(isUpper?f.pivot.y-elbow.y:hand.y-elbow.y)*h,length=Math.hypot(dx,dy),ux=dx/length,uy=dy/length,nx=-uy,ny=ux;
          const ex=(elbow.x-pivot.x)*w,ey=(elbow.y-pivot.y)*h,m=500,rx=elbow.halfWidth*w*1.03,ry=Math.min(rx*.55,Math.hypot(farShape.e.x,farShape.e.y)*.65);
          // Cut normal to the measured limb, with a wide shallow rounded joint.
          // A horizontal crop left pointed fur corners when this arm bent.
          ctx.beginPath();ctx.moveTo(ex+nx*m,ey+ny*m);ctx.lineTo(ex-nx*m,ey-ny*m);ctx.lineTo(ex-nx*m+ux*m,ey-ny*m+uy*m);ctx.lineTo(ex+nx*m+ux*m,ey+ny*m+uy*m);ctx.closePath();
          const a=Math.atan2(uy,ux)-Math.PI/2;ctx.moveTo(ex+rx*Math.cos(a),ey+rx*Math.sin(a));ctx.ellipse(ex,ey,rx,ry,a,0,Math.PI*2);ctx.clip();
        }
        else if(isFar&&isUpper){
          const radius=Math.min(w*.28,Math.hypot(farShape.e.x,farShape.e.y)*.70);
          const rx=radius,ry=radius;
          ctx.beginPath();ctx.rect(-pivot.x*w,-pivot.y*h,w,elbow.y*h);
          const ex=(elbow.x-pivot.x)*w,ey=(elbow.y-pivot.y)*h;
          ctx.moveTo(ex+rx,ey);ctx.ellipse(ex,ey,rx,ry,0,0,Math.PI*2);ctx.clip();
        }
        if(isFar&&stage==="forearm"&&name!=="otter"){
          const top=elbow.y;ctx.beginPath();ctx.rect(-pivot.x*w,(top-pivot.y)*h,w,(1-top)*h);
          {const radius=Math.min(w*.28,Math.hypot(farShape.e.x,farShape.e.y)*.70),ex=(elbow.x-pivot.x)*w,ey=(elbow.y-pivot.y)*h,rx=radius,ry=radius;ctx.moveTo(ex+rx,ey);ctx.ellipse(ex,ey,rx,ry,0,0,Math.PI*2);}
          ctx.clip();
        }
        if(stage==="paw"){
          {
            ctx.beginPath();
            if(isFar){
              const [a,b,c]=FAR_LIMBS[name]!.farWrist!;
              ctx.moveTo(-pivot.x*w,(a.y-pivot.y)*h);ctx.lineTo((a.x-pivot.x)*w,(a.y-pivot.y)*h);
              ctx.quadraticCurveTo((b.x-pivot.x)*w,(b.y-pivot.y)*h,(c.x-pivot.x)*w,(c.y-pivot.y)*h);
              ctx.lineTo((1-pivot.x)*w,(c.y-pivot.y)*h);
            }else{
              const [base,slope]=FAR_LIMBS[name]!.nearWrist;
              ctx.moveTo(-pivot.x*w,(base-slope*.5-pivot.y)*h);ctx.lineTo((1-pivot.x)*w,(base+slope*.5-pivot.y)*h);
            }
            ctx.lineTo((1-pivot.x)*w,(1-pivot.y)*h);ctx.lineTo(-pivot.x*w,(1-pivot.y)*h);ctx.closePath();ctx.clip();
          }
        }
        paint(ctx, sprite, -pivot.x * w, -pivot.y * h, w, h);
        ctx.restore();
      }
      // The arm passes behind the face. The cup, followed by its visible grip,
      // can cover the face without painting a sleeve over the cheek.
      arm("farArm","upper");
      if(object?.kind!=="cup"){
        arm("farArm","forearm");
      }
      if (drawBody) {
        const f = rig.frames.torso, w = f.suggestedWidth, h = w * f.rect.height / f.rect.width;
        paint(ctx, sprites.part(name, "torso", facing, appearance?.color), -f.pivot.x * w, -f.pivot.y * h, w, h);
        paintHead(sprites.get(head.key, facing), head.pivot, head.width, head.height, neckX, neckY);
      }
      // Near arm is continuous in front of the torso. Props cover forearms;
      // only the visible palms are painted over their grips afterwards.
      if(object?.kind==="cup"){
        arm("farArm","forearm");
      }
      arm("nearArm");
      if (drawHands) for (const prop of items) {
        // Both solvers own the contact frame. Composite the shared paper only once.
        if (routine?.kind !== "handoff-take" || routine.progress !== .5) paintItem(ctx, prop, facing);
        if (!prop.held) continue;
        // Only fingertips overlap the grip. Even this tiny patch of the
        // back paw is masked by the torso, also on a split desk layer.
        const tip = (key: Arm, radius: number) => {
          const point = actualHands[key];
          ctx.save();
          ctx.globalAlpha *= prop.opacity;
          ctx.beginPath();
          ctx.arc(point.x, point.y, radius, 0, Math.PI * 2);
          ctx.clip();
          arm(key, "paw");
          ctx.restore();
        };
        if (prop.held !== "near") tip("farArm", routine?.kind === "pantry-brew" ? 2.25 : 4.1);
        if (prop.held !== "far") tip("nearArm", 5.3);
      }
      const penAlpha = handMix * (1 - clamp(raisedHand / .35));
      if (object && drawHands) {
        const sprite = sprites.prop(object.kind, facing);
        ctx.save();
        if (object.kind !== "cup")
          ctx.globalAlpha *= ease(Math.min(routine!.progress / .1, (1 - routine!.progress) / .12));
        ctx.translate(object.origin.x, object.origin.y);
        ctx.rotate(object.angle);
        ctx.transform(1,0,object.shear||0,1,0,0);
        if(object.kind==="cup"&&object.cupYaw!==1){
          ctx.translate(-object.pivot.x*object.w,-object.pivot.y*object.h);ctx.scale(object.w,object.h);
          cup(ctx, facing, object.cupYaw!);
        }else paint(ctx, sprite, -object.pivot.x * object.w, -object.pivot.y * object.h, object.w, object.h);
        ctx.restore();
        if (object.kind === "notepad" && penAlpha > .01) {
          const pen = actualHands.nearArm,ink=objectPoint("writingSurface");
          ctx.save();
          ctx.globalAlpha *= penAlpha;
          ctx.strokeStyle = "#435a4b";
          ctx.lineWidth = 1.5;
          ctx.lineCap = "round";
          ctx.beginPath();
          ctx.moveTo(pen.x - 3, pen.y - 5);
          ctx.lineTo(ink.x,ink.y);
          ctx.stroke();
          ctx.fillStyle = "#473b32";
          ctx.beginPath();
          ctx.arc(ink.x, ink.y, .7, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        }
      }
      if(object){
        ctx.save();
        if(object.kind==="cup"){
          ctx.globalAlpha*=object.frontGrip!;
          // The cup hides the wing or palm. Only the tips wrapping the handle
          // can cross the front of the cup, never the whole wrist or the tea.
          const contact = new Path2D();
          contact.ellipse(object.origin.x, object.origin.y, object.w*.26, object.h*.32, object.angle, 0, Math.PI*2);
          ctx.clip(contact);
        }
        arm("farArm","paw");
        if(object.kind!=="cup")arm("nearArm","paw");
        ctx.restore();
      }
      const pencilAlpha = penAlpha * ease((handMix - .25) / .45);
      if (tableNote && drawHands && pencilAlpha > .01) {
        // The paw grips above the paper; the nib, not the paw centre, writes on it.
        // Paint the narrow shaft after the hand so the held instrument stays legible.
        const palm = world(rotate(actualHands.nearArm), facing), page = tableNote;
        const inset = Math.min(page.height * .35, unit * 3);
        const tipWorld = {
          x: Math.max(page.x-page.width/2+inset,Math.min(page.x+page.width/2-inset,palm.x+facing*3*unit)),
          y: Math.max(page.y-page.height/2+inset,Math.min(page.y+page.height/2-inset,palm.y+4*unit)),
        };
        const pen = inverseWorld(palm), tip = inverseWorld(tipWorld);
        const length = Math.hypot(tip.x - pen.x, tip.y - pen.y);
        ctx.save();
        ctx.globalAlpha *= pencilAlpha;
        ctx.translate(pen.x, pen.y);
        ctx.rotate(Math.atan2(tip.y - pen.y, tip.x - pen.x));
        ctx.lineCap = "round";
        const stroke = (a: number, b: number, width: number, color: string) => {
          ctx.strokeStyle = color;
          ctx.lineWidth = width;
          ctx.beginPath();
          ctx.moveTo(a, 0);
          ctx.lineTo(b, 0);
          ctx.stroke();
        };
        // A short lacquered pencil emerges on both sides of the gripping paw.
        const grip = Math.min(3.2, Math.max(0, length - 8.5));
        const eraser = grip > 0 ? grip - 7.5 : -8;
        stroke(eraser, eraser + 1.5, 2, "#d89070");
        stroke(eraser + 1.5, eraser + 3, 2, "#d7b377");
        stroke(eraser + 3, grip > 0 ? grip - .8 : -1, 1.8, "#486253");
        stroke(grip + 1.2, length - 1.7, 1.8, "#486253");
        stroke(length - 1.7, length - .6, 1.3, "#d2a062");
        stroke(length - .6, length, .9, "#4b3e33");
        ctx.restore();
      }
      ctx.restore();
      ctx.restore();
    }
    else {
      if (heldProp === "cup") {
        // During the front-facing part of a turn the carrying arm travels behind
        // the torso. Draw the continuous cup path before the torso so its temporary
        // occlusion follows the body, rather than deleting/recreating the prop.
        const f = props.frames.cup, r = f.rect, w = 20, h = w * r.height / r.width, grip = f.normalizedAnchors["handle"]!;
        const target=naturalHands.farArm;
        const gripPoint=articulateArm(far,farShape.e,{x:farShape.v.x-farShape.e.x,y:farShape.v.y-farShape.e.y},target).hand;
        const t = ease((turn - .29) / .42), cx = direction * gripPoint.x * (1 - 2 * t), cy = bodyY + gripPoint.y;
        const face = turn < .5 ? direction : -direction;
        if (drawBody) {
          ctx.save();
          ctx.translate(cx, cy);
          ctx.scale(face, 1);
          paint(ctx, sprites.prop("cup", face), -grip.x * w, -grip.y * h, w, h);
          ctx.restore();
        }
      }
      const { h, w, groundOffset } = frontShape;
      const frontBody = () => paint(ctx, sprites.part(name, "front", 1, appearance?.color), -w / 2, -h + groundOffset, w, h);
      if (drawBody) frontBody();
      if (drawHands && routine?.studio && (routine.kind === "tidy-walk-carry" || routine.kind === "depart-satchel")) {
        const t = ease((turn - .29) / .42);
        const { object, palm, front } = frontCarry(options, assets, rest, bodyY, t);
        const cx = direction * object.origin.x;
        object.origin.x = 0;
        // Keep one view opaque until its replacement covers it.
        for (const frontal of [false, true]) {
          const side = frontal ? direction : facing;
          object.opacity = routine.studio.mix * ease((frontal ? front : 1 - front) * 1.7);
          if (!object.opacity) continue;
          ctx.save();
          ctx.translate(cx, 0);
          ctx.scale(side, 1);
          paintItem(ctx, object, side, frontal);
          ctx.restore();
        }
        // The front body is a single painting. Restore just its fingertips.
        for (const side of object.kind === "satchel" ? [-direction] : [-1, 1]) {
          ctx.save();
          ctx.beginPath();
          ctx.arc(side * palm.x, palm.y, 4, 0, Math.PI * 2);
          ctx.clip();
          frontBody();
          ctx.restore();
        }
      }
      // Front art has its own real aspect ratio. It is attached to the neck, never
      // squeezed to the side head's height or independently switched ahead of the body.
      const sideNeck = rotate(joint("head"));
      const neckY = mix(sideNeck.y + boundaryDrop, frontShape.neckY, ease(Math.sin(Math.PI * (turn - .29) / .42)));
      // Facing the viewer, a head angle tips the head sideways (a turn's own pose keeps it level; a glance on a stroll may tilt it).
      const frontHead = sprites.get(name + ":frontHead", 1);
      paintHead(frontHead, { x: .5, y: .9 }, rig.frontHeadWidth, frontShape.headHeight, 0, neckY);
    }
    ctx.restore();
    return { visualX: x, visualY, renderOffsetX, renderOffsetY };
  };
}
