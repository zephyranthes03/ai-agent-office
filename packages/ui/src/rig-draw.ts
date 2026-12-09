import { compactNeck, NECKS, CUSHION_FEET, FAR_LIMBS, articulateArm } from "./anatomy.ts";
import { createMaterialPainter } from "./material.ts";
import type { RigAssets } from "./rig-assets.ts";
import { restingHands, solveHandTargets } from "./rig-hands.ts";
import { clamp, ease, mix, posed, type RigPose } from "./rig-pose.ts";
import type { RigShapes } from "./rig-shapes.ts";
import type { Arm, Drawn, DrawOptions, Limb, Point, Rect } from "./rig-types.ts";

const BACK_TO_FRONT_LEGS = ["farLeg", "nearLeg"] as const;
const turnFootEase=(value:number)=>{const t=clamp(value),ramp=.05;if(t<ramp)return t*t/(2*ramp*(1-ramp));if(t>1-ramp)return 1-(1-t)**2/(2*ramp*(1-ramp));return(t-ramp/2)/(1-ramp);};

export function createRigDraw(assets: RigAssets, shapes: RigShapes, kinematics: RigPose) {
  const { characters, props, propImage, faces, faceImage } = assets;
  const { silhouette, torsoShapes, armShapes, frontShapes, cupBody, cupHandle } = shapes;
  const { seated, footBase } = kinematics;
  const material = createMaterialPainter();

  return function draw(ctx: CanvasRenderingContext2D, options: DrawOptions): Drawn {
    const { species: name, appearance, x: originX, y, height, direction = 1, turn = 0, sit = 0, work = false, alpha = 1, shadow = true, routine = null, heldProp = null, reserveNearHand = false, raisedHand = 0, workstation = null, deskSeat = null, support = null, layer = "all", face = null, shoulderDrop = 0 } = options;
    const drawBody = layer !== "hands", drawHands = layer !== "body";
    const pose = posed(options);
    const rig = characters[name], source = rig.source;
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
    const seatedMix = deskMix || (support ? (name === "bird" ? Math.sin(Math.PI * .5 * clamp(sit)) : ease(sit)) : 0), birdSeat = name === "bird" && Boolean(support || deskSeat), tucked = birdSeat && (deskSeat ? deskMix : sit) >= .92;
    const world = (p: Point, face = 1) => ({ x: x + p.x * unit * turnWidth * face, y: visualY + p.y * unit });
    function part(key: Limb, px: number, py: number, angle = 0, { width, sourceImage = source, rect, pivot, scaleX = 1, scaleY = 1, shear = 0 }: {
      width?: number;
      sourceImage?: CanvasImageSource;
      rect?: Rect;
      pivot?: Point;
      scaleX?: number;
      scaleY?: number;
      shear?: number;
    } = {}) {
      const f = rig.frames[key], r = rect || f.rect, w = width || f.suggestedWidth, h = w * r.height / r.width, p = pivot || f.pivot;
      const neck = key === "head" && !front ? NECKS[name] : undefined;
      const headSource = neck ? compactNeck(sourceImage, r, rig.frames.head, p, w, h, neck) : null;
      const colored = headSource ? { source: headSource, rect: { x: 0, y: 0, width: r.width, height: r.height } } : (rig.coloredParts || ["torso"]).includes(key) ? (appearance ? material.paint(sourceImage, characters[name].sideMask, r, appearance.color, name + ":" + key, name) : { source: sourceImage, rect: r }) : { source: sourceImage, rect: r }, c = colored.rect;
      ctx.save();
      ctx.translate(px, py);
      ctx.rotate(angle);
      ctx.transform(scaleX, 0, shear, scaleY, 0, 0);
      if (drawBody)
        ctx.drawImage(colored.source, c.x, c.y, c.width, c.height, -p.x * w, -p.y * h, w, h);
      ctx.restore();
    }
    ctx.save();
    ctx.globalAlpha = alpha;
    if (shadow && drawBody && !(support && sit > 0)) {
      ctx.fillStyle = "#51432c19";
      ctx.beginPath();
      ctx.ellipse(x, y + unit, 27 * unit, 4.5 * unit, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    if (support && sit > 0 && drawBody) {
      ctx.save();
      ctx.globalAlpha = alpha * sit * .16;
      ctx.fillStyle = "#463d29";
      ctx.beginPath();
      ctx.ellipse(support.x, support.y + unit, 18 * unit, 3 * unit, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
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
        ctx.drawImage(source, f.rect.x, f.rect.y, f.rect.width, f.rect.height, -pixels.x * w / f.rect.width, -pixels.y * h / f.rect.height, w, h);
        ctx.restore();
      }
      ctx.save();
      ctx.translate(bodyX, bodyY);
      ctx.rotate(bodyAngle);
      const hp = joint("head");
      const neckX = hp.x, neckY = hp.y;
      // Keep the mouth registered to source art when the neck pivot is measured
      // off-centre. Prop targets must move with the face, not the old crop centre.
      const headFrame = rig.frames.head, [mouthSourceX,mouthSourceY] = FAR_LIMBS[name]!.mouth;
      const mouthOffset = { x: headFrame.suggestedWidth * (mouthSourceX-headFrame.pivot.x), y: headFrame.suggestedWidth * headFrame.rect.height / headFrame.rect.width * (mouthSourceY-headFrame.pivot.y) };
      const mouthLocal = { x: neckX + mouthOffset.x * Math.cos(headAngle) - mouthOffset.y * Math.sin(headAngle), y: neckY + mouthOffset.x * Math.sin(headAngle) + mouthOffset.y * Math.cos(headAngle) };
      const faceFrame=face!==null?faces.species[name][face]:null;
      const headRect=faceFrame?.rect ?? (pose.blink>.36?characters[name].blink:headFrame.rect);
      const headSource=faceFrame?faceImage:pose.blink>.36?characters[name].expressionImage:source;
      const headWidth=faceFrame?headFrame.suggestedWidth*faceFrame.crop.width/headFrame.rect.width:headFrame.suggestedWidth;
      const headPivot=faceFrame?{x:(headFrame.pivot.x*headFrame.rect.width-faceFrame.crop.x)/faceFrame.crop.width,y:(headFrame.pivot.y*headFrame.rect.height-faceFrame.crop.y)/faceFrame.crop.height}:headFrame.pivot;
      const headHeight=headWidth*headRect.height/headRect.width;
      const compact=NECKS[name]?compactNeck(headSource,headRect,headFrame,headPivot,headWidth,headHeight,NECKS[name]!):null;
      const headShape=silhouette(compact??headSource,compact?{x:0,y:0,width:headRect.width,height:headRect.height}:headRect,headPivot,headWidth,headHeight);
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
      const { farPose, actualHands, object, objectPoint, tableNote, handMix } =
        solveHandTargets(options, assets, shapes, frame, rest, mouthLocal, besideCheek, inverseWorld);
      function arm(key: Arm, stage: "upper"|"forearm"|"paw"|"whole" = "whole") {
        const isFar=key==="farArm";
        if (isFar && stage==="upper" && !drawBody) return;
        if (isFar && stage==="forearm" && !drawBody && !(workstation&&layer==="hands")) return;
        if (stage==="paw" && !drawHands && !(workstation&&layer==="body")) return;
        const { f,w,h,v,elbow }=armShapes[name][key], shoulder=joint(key), target=actualHands[key];
        const isUpper=stage==="upper",lower=isFar&&!isUpper;
        const pivot=lower?elbow:f.pivot, origin=lower?farPose.elbow:shoulder;
        const rotation=isFar?(isUpper?farPose.upperRotation:farPose.lowerRotation):Math.atan2(target.y-shoulder.y,target.x-shoulder.x)-Math.atan2(v.y,v.x);
        const colored = (rig.coloredParts || ["torso"]).includes(key) ? (appearance ? material.paint(source, characters[name].sideMask, f.rect, appearance.color, name + ":" + key, name) : { source, rect: f.rect }) : { source, rect: f.rect }, c = colored.rect;
        ctx.save();
        // This is the back layer, including desk restoration and prop grips.
        // The torso always occludes the far arm. The face also hides its sleeve;
        // only the grip wraps in front of a cup held in front of the face.
        if(isFar)clipBackLayer(object?.kind!=="cup"||stage!=="paw");
        if(work&&workstation&&layer!=="all"&&!(isFar&&(stage==="upper"||stage==="forearm"&&layer==="body"))){
          // Restore only the forearm area covered by the desktop. The face already
          // occludes the forearm in the body pass; never repaint a sleeve over it.
          const edge=workstation.foregroundY;
          const top=layer==="hands"?(stage==="forearm"?workstation.rearY:y-height*4):edge;
          const bottom=layer==="hands"?edge:y+height*4;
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
        if(drawBody||drawHands)ctx.drawImage(colored.source,c.x,c.y,c.width,c.height,-pivot.x*w,-pivot.y*h,w,h);
        ctx.restore();
      }
      // The arm passes behind the face. The cup, followed by its visible grip,
      // can cover the face without painting a sleeve over the cheek.
      arm("farArm","upper");
      if(object?.kind!=="cup"){
        arm("farArm","forearm");
      }
      part("torso",0,0);
      if (face !== null) {
        // A face from expression-v2 has the side head's pivot and scale, measured on a larger crop where ears were turned.
        const f = faces.species[name][face], head = rig.frames.head, w0 = head.rect.width, h0 = head.rect.height;
        part("head", neckX, neckY, headAngle, { rect: f.rect, sourceImage: faceImage, width: head.suggestedWidth * f.crop.width / w0, pivot: { x: (head.pivot.x * w0 - f.crop.x) / f.crop.width, y: (head.pivot.y * h0 - f.crop.y) / f.crop.height } });
      }
      else {
        const expression = pose.blink > .36 ? "blink" : null;
        part("head", neckX, neckY, headAngle, { rect: expression ? characters[name].blink : rig.frames.head.rect, sourceImage: expression ? characters[name].expressionImage : source });
      }
      // Near arm is continuous in front of the torso. Props cover forearms;
      // only the visible palms are painted over their grips afterwards.
      if(object?.kind==="cup"){
        arm("farArm","forearm");
      }
      arm("nearArm");
      if (object && drawHands) {
        const r = object.frame.rect;
        ctx.save();
        if (object.kind !== "cup")
          ctx.globalAlpha *= ease(Math.min(routine!.progress / .1, (1 - routine!.progress) / .12));
        ctx.translate(object.origin.x, object.origin.y);
        ctx.rotate(object.angle);
        ctx.transform(1,0,object.shear||0,1,0,0);
        if(object.kind==="cup"&&object.cupYaw!==1){
          // The original cup's left contour separates its handle from its body.
          // Their union is the unchanged source at yaw=1; only the handle turns.
          const center=object.frame.normalizedAnchors["teaCenter"]!.x;
          ctx.translate(-object.pivot.x*object.w,-object.pivot.y*object.h);ctx.scale(object.w,object.h);
          const paintHandle=()=>{ctx.save();ctx.translate(center,0);ctx.scale(object.cupYaw!,1);ctx.translate(-center,0);ctx.clip(cupHandle,"evenodd");ctx.drawImage(propImage,r.x,r.y,r.width,r.height,0,0,1,1);ctx.restore();};
          if(object.cupYaw!>=0)paintHandle();
          ctx.save();ctx.clip(cupBody);ctx.drawImage(propImage,r.x,r.y,r.width,r.height,0,0,1,1);ctx.restore();
          if(object.cupYaw!<0)paintHandle();
        }else ctx.drawImage(propImage, r.x, r.y, r.width, r.height, -object.pivot.x * object.w, -object.pivot.y * object.h, object.w, object.h);
        ctx.restore();
        if (object.kind === "notepad" && !reserveNearHand && raisedHand===0) {
          const pen = actualHands.nearArm,ink=objectPoint("writingSurface");
          ctx.save();
          ctx.globalAlpha *= handMix;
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
        ctx.save();if(object.kind==="cup")ctx.globalAlpha*=object.frontGrip!;
        arm("farArm","paw");if(object.kind!=="cup")arm("nearArm","paw");ctx.restore();
      }
      if (tableNote && drawHands) {
        // The paw grips above the paper; the nib, not the paw centre, writes on it.
        // Paint the narrow shaft after the hand so the held instrument stays legible.
        const palm = world(rotate(actualHands.nearArm), facing), page = workstation!.note;
        const inset = unit;
        const tipWorld = {
          x: Math.max(page.x-page.width/2+inset,Math.min(page.x+page.width/2-inset,palm.x+facing*2*unit)),
          y: Math.max(page.y-page.height/2+inset,Math.min(page.y+page.height/2-inset,palm.y+4*unit)),
        };
        const pen = inverseWorld(palm), tip = inverseWorld(tipWorld);
        const angle = Math.atan2(tip.y-pen.y,tip.x-pen.x);
        ctx.save();
        ctx.globalAlpha *= handMix;
        ctx.strokeStyle = "#435a4b";
        ctx.lineWidth = 1.3;
        ctx.lineCap = "round";
        ctx.beginPath();
        ctx.moveTo(pen.x - 7*Math.cos(angle), pen.y - 7*Math.sin(angle));
        ctx.lineTo(tip.x, tip.y);
        ctx.stroke();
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
          ctx.drawImage(propImage, r.x, r.y, r.width, r.height, -grip.x * w, -grip.y * h, w, h);
          ctx.restore();
        }
      }
      const { r, h, w, groundOffset } = frontShape;
      const colored = appearance ? material.paint(characters[name].frontImage, characters[name].frontMask, r, appearance.color, name + ":front", name, { edgeReach: name === "bird" ? 8 : 0 }) : { source: characters[name].frontImage, rect: r }, c = colored.rect;
      if (drawBody)
        ctx.drawImage(colored.source, c.x, c.y, c.width, c.height, -w / 2, -h + groundOffset, w, h);
      // Front art has its own real aspect ratio. It is attached to the neck, never
      // squeezed to the side head's height or independently switched ahead of the body.
      const sideNeck = rotate(joint("head"));
      const neckY = (rig.frontGrounded ? sideNeck.y : mix(sideNeck.y, -h + 7, ease(Math.sin(Math.PI * (turn - .29) / .42)))) + (name === "fox" ? 5 : name === "rabbit" || name === "dog" ? 2 : 0);
      const frontRect = characters[name].frontHead;
      // Facing the viewer, a head angle tips the head sideways (a turn's own pose keeps it level; a glance on a stroll may tilt it).
      part("head", 0, neckY, headAngle, { rect: frontRect, sourceImage: characters[name].expressionImage, width: rig.frontHeadWidth || rig.frames.head.suggestedWidth * .96, pivot: { x: .5, y: .9 } });
    }
    ctx.restore();
    return { visualX: x, visualY, renderOffsetX, renderOffsetY };
  };
}
