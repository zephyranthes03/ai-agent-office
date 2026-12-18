import { FAR_LIMBS, NECKS } from "./anatomy.ts";
import { SPECIES } from "./model.ts";
import type { Species } from "./model.ts";
import type { Arm, Character, Frame, Leg, Point, Rect, Sole } from "./rig-types.ts";

/** The centre of the opaque pixels in the lower part of an arm crop: where the paw is. */
export function handPixel(source: HTMLImageElement, frame: Frame, from = .72, to = .90): Point & { halfWidth:number } {
  const r = frame.rect;
  const canvas = document.createElement("canvas");
  canvas.width = r.width;
  canvas.height = r.height;
  const cx = canvas.getContext("2d", { willReadFrequently: true });
  if (cx === null) throw new Error("Canvas 2D is not available");
  cx.drawImage(source, r.x, r.y, r.width, r.height, 0, 0, r.width, r.height);
  const pixels = cx.getImageData(0, 0, r.width, r.height).data;
  const b = frame.solidBounds;
  let sx = 0;
  let sy = 0;
  let count = 0;
  let left=r.width,right=0;
  const top = Math.floor(b.y - r.y + b.height * from);
  const bottom = Math.ceil(b.y - r.y + b.height * to);
  for (let py = top; py < bottom; py++)
    for (let px = 0; px < r.width; px++)
      if (pixels[(py * r.width + px) * 4 + 3]! >= 128) {
        sx += px + 0.5;
        sy += py + 0.5;
        count++;
        left=Math.min(left,px);right=Math.max(right,px+1);
      }
  if (count === 0) throw new Error("No opaque pixels in the requested arm section");
  return { x: sx / count / r.width, y: sy / count / r.height,halfWidth:Math.max(sx/count-left,right-sx/count)/r.width };
}

/** The lowest visible row in the lower 30 % of a crop and the mean x of its last three rows (crop pixels). */
export function solePixel(source: HTMLImageElement, r: Rect, left=0, right=r.width): Sole {
  const canvas = document.createElement("canvas");
  canvas.width = r.width;
  canvas.height = r.height;
  const cx = canvas.getContext("2d", { willReadFrequently: true });
  if (cx === null) throw new Error("Canvas 2D is not available");
  cx.drawImage(source, r.x, r.y, r.width, r.height, 0, 0, r.width, r.height);
  const pixels = cx.getImageData(0, 0, r.width, r.height).data;
  const visible = (px: number, py: number) => pixels[(py * r.width + px) * 4 + 3]! >= 16;
  let bottom = -1;
  for (let py = r.height - 1; py >= Math.floor(r.height * 0.7) && bottom < 0; py--)
    for (let px = left; px < right; px++)
      if (visible(px, py)) {
        bottom = py;
        break;
      }
  if (bottom < 0) throw new Error("No visible sole in a character crop");
  let minimum=Infinity,maximum=-Infinity;
  let sum = 0;
  let count = 0;
  for (let py = Math.max(0, bottom - 2); py <= bottom; py++)
    for (let px = left; px < right; px++)
      if (visible(px, py)) {
        sum += px + 0.5;
        minimum=Math.min(minimum,px);maximum=Math.max(maximum,px+1);
        count++;
      }
  return { x: sum / count, y: bottom + 1,left:minimum,right:maximum };
}

export function createRigShapes(characters: Record<Species, Character>) {
  // The back limb owns one visibility rule in every render pass. These masks
  // include soft art edges, so replaying a hand above a desk never paints it
  // through the shirt or the head.
  const silhouetteCache = new WeakMap<CanvasImageSource, Map<string, { outside: Path2D; rightAt: (y:number)=>number }>>();
  function silhouette(image:CanvasImageSource, r:Rect, pivot:Point, w:number, h:number) {
    let entries=silhouetteCache.get(image);if(!entries)silhouetteCache.set(image,entries=new Map());
    const key=`${r.x}/${r.y}/${r.width}/${r.height}/${pivot.x}/${pivot.y}/${w}/${h}`;
    const cached=entries.get(key);if(cached)return cached;
    const canvas=document.createElement("canvas");canvas.width=r.width;canvas.height=r.height;
    const cx=canvas.getContext("2d",{willReadFrequently:true});if(!cx)throw Error("Canvas 2D is unavailable");
    cx.drawImage(image,r.x,r.y,r.width,r.height,0,0,r.width,r.height);
    const pixels=cx.getImageData(0,0,r.width,r.height).data,outside=new Path2D(),right:number[]=[],outline:Array<{y:number;left:number;right:number}>=[];
    outside.rect(-500,-500,1000,1000);
    for(let y=0;y<r.height;y++){
      let left=-1,last=-1,edge=-1;
      for(let x=0;x<=r.width;x++){
        const alpha=x<r.width?pixels[(y*r.width+x)*4+3]!:0;
        if(alpha>=128)edge=x+1;
        if(alpha>=16){if(left<0)left=x;last=x+1;}
      }
      right[y]=edge;
      if(left>=0)outline.push({y,left,right:last});
    }
    // One closed contour has no internal row edges that can leak antialiased
    // scanlines through the face. The back arm only approaches the right edge.
    if(!outline.length)throw Error("Empty body/head silhouette");
    const margin=.3,rows=Math.ceil(margin*r.height/h),expanded:Array<{y:number;left:number;right:number}>=[];
    // Keep the minimum left and maximum right edge in the moving band.
    // Each outline row enters each queue once, including across transparent gaps.
    const leftEdges: typeof outline = [], rightEdges: typeof outline = [];
    let firstLeft = 0, firstRight = 0, next = 0;
    const padding = margin * r.width / w;
    for (let y = outline[0]!.y - rows; y <= outline[outline.length - 1]!.y + rows; y++) {
      while (next < outline.length && outline[next]!.y <= y + rows) {
        const row = outline[next++]!;
        while (leftEdges.length > firstLeft && leftEdges[leftEdges.length - 1]!.left >= row.left) leftEdges.pop();
        while (rightEdges.length > firstRight && rightEdges[rightEdges.length - 1]!.right <= row.right) rightEdges.pop();
        leftEdges.push(row);
        rightEdges.push(row);
      }
      while (firstLeft < leftEdges.length && leftEdges[firstLeft]!.y < y - rows) firstLeft++;
      while (firstRight < rightEdges.length && rightEdges[firstRight]!.y < y - rows) firstRight++;
      if (firstLeft < leftEdges.length) expanded.push({ y, left: leftEdges[firstLeft]!.left - padding, right: rightEdges[firstRight]!.right + padding });
    }
    expanded.forEach((row,i)=>{const px=(row.right/r.width-pivot.x)*w,py=(row.y/r.height-pivot.y)*h;if(i)outside.lineTo(px,py);else outside.moveTo(px,py);outside.lineTo(px,py+h/r.height);});
    for(let i=expanded.length-1;i>=0;i--){const row=expanded[i]!,px=(row.left/r.width-pivot.x)*w,py=(row.y/r.height-pivot.y)*h;outside.lineTo(px,py+h/r.height);outside.lineTo(px,py);}
    outside.closePath();
    const value={outside,rightAt:(y:number)=>{
      let row=Math.max(0,Math.min(r.height-1,Math.round((y/h+pivot.y)*r.height)));
      if(right[row]!<0){let d=1;while(d<r.height&&right[Math.max(0,row-d)]!<0&&right[Math.min(r.height-1,row+d)]!<0)d++;row=right[Math.max(0,row-d)]!>=0?Math.max(0,row-d):Math.min(r.height-1,row+d);}
      return (right[row]!/r.width-pivot.x)*w;
    }};
    entries.set(key,value);return value;
  }
  const torsoShapes=Object.fromEntries(SPECIES.map(name=>{const c=characters[name],f=c.frames.torso,w=f.suggestedWidth;return [name,silhouette(c.source,f.rect,f.pivot,w,w*f.rect.height/f.rect.width)];})) as Record<Species,ReturnType<typeof silhouette>>;

  const armShapes = Object.fromEntries(SPECIES.map(name => [name, Object.fromEntries((["nearArm", "farArm"] as const).map(key => {
      const f = characters[name].frames[key], w = (key === "nearArm" && name === "bird" ? 31 : f.suggestedWidth) * (f.perspectiveScale ?? 1), h = w * f.rect.height / f.rect.width, a = characters[name].hands[key];
      const elbowY=FAR_LIMBS[name]!.elbow, elbow=handPixel(characters[name].source,f,elbowY-.025,elbowY+.025);
      return [key, { f, w, h, elbow, e:{x:(elbow.x-f.pivot.x)*w*(f.mirrorX?-1:1),y:(elbow.y-f.pivot.y)*h}, v: { x: (a.x - f.pivot.x) * w * (f.mirrorX ? -1 : 1), y: (a.y - f.pivot.y) * h } }];
    }))])) as Record<Species, Record<Arm, {
    f: Frame;
    w: number;
    h: number;
    v: Point;
    e: Point;
    elbow: Point & {halfWidth:number};
  }>>;
  // The studio cup turns all the way out, with the very end of the paw on the handle.
  const fingertips = new Map<Species, Point>(SPECIES.map(name => {
    const { f, w, h } = armShapes[name].farArm;
    const p = handPixel(characters[name].source, f, .94, 1);
    return [name, { x: (p.x - f.pivot.x) * w * (f.mirrorX ? -1 : 1), y: (p.y - f.pivot.y) * h }];
  }));
  const cupGrips = new Map<Species, Point>(SPECIES.map(name => {
    const rig = characters[name];
    return [name, handPixel(rig.source, rig.frames.farArm, .92, 1)];
  }));
  function frontGeometry(name: Species) {
    const rig = characters[name], frame = characters[name].frontBody, r = frame.rect, h = rig.frontHeight || (name === "bird" ? 66 : 73), w = h * r.width / r.height, sole = frame.solidBounds ? (frame.solidBounds.y + frame.solidBounds.height - r.y) / r.height : 1, groundOffset = rig.frontGrounded ? h * (1 - sole) : 0;
    const feet = Object.fromEntries((["nearLeg", "farLeg"] as const).map((key, i) => { const p = characters[name].frontSoles[i]!; return [key, { x: -w / 2 + p.x * w / r.width, y: -h + groundOffset + p.y * h / r.height }]; }));
    const torso = rig.frames.torso;
    const socket = (rig.joints.head.y - torso.pivot.y) * torso.suggestedWidth * torso.rect.height / torso.rect.width;
    const neckY = (rig.frontGrounded ? -22 + socket : -h + 7) + NECKS[name].frontDrop;
    const headHeight = rig.frontHeadWidth * rig.frontHead.height / rig.frontHead.width;
    return { frame, r, w, h, groundOffset, feet: feet as Record<Leg, Point>, neckY, headHeight };
  }
  const frontShapes = Object.fromEntries(SPECIES.map(name => [name, frontGeometry(name)])) as Record<Species, ReturnType<typeof frontGeometry>>;
  const cupBody = new Path2D();
  cupBody.moveTo(.30, -1); cupBody.lineTo(2, -1); cupBody.lineTo(2, 2); cupBody.lineTo(.50, 2); cupBody.lineTo(.50, 1);
  cupBody.bezierCurveTo(.36, .97, .30, .72, .275, .45); cupBody.bezierCurveTo(.24, .25, .25, .10, .30, 0); cupBody.closePath();
  const cupHandle = new Path2D();
  cupHandle.rect(-2, -2, 4, 4);
  cupHandle.addPath(cupBody);
  return { silhouette, torsoShapes, armShapes, cupGrips, fingertips, frontShapes, cupBody, cupHandle };
}

export type RigShapes = ReturnType<typeof createRigShapes>;
