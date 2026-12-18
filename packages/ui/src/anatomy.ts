import type { Species } from "./model.ts";
type Point = { x: number; y: number };
type Rect = Point & { width: number; height: number };
// Elbow fractions use the opaque arm crop, with separate upper/forearm lengths.
// Wrist curves follow the original cuff; they restore only the grip over props.
// Moving shoulder sockets must not move these source-image landmarks.
export const FAR_LIMBS: Record<Species, {elbow:number; restEdge?:number; nearWrist:readonly[number,number]; farWrist:readonly[Point,Point,Point]; mouth:readonly[number,number]}> = {
  cat:{elbow:.47,nearWrist:[.74,-.60],farWrist:[{x:0.44,y:0.83},{x:0.47,y:0.56},{x:0.75,y:0.54}],mouth:[.70,.59]},
  otter:{elbow:.48,nearWrist:[.91,-.55],farWrist:[{x:0.53,y:0.83},{x:0.62,y:0.7},{x:0.89,y:0.67}],mouth:[.73,.49]},
  bird:{elbow:.43,restEdge:.075,nearWrist:[.72,-.12],farWrist:[{x:.30,y:.88},{x:.58,y:.73},{x:.90,y:.50}],mouth:[.80,.52]},
  dog:{elbow:.47,nearWrist:[.76,-.55],farWrist:[{x:0.22,y:0.65},{x:0.42,y:0.6},{x:0.67,y:0.8}],mouth:[.70,.51]},
  rabbit:{elbow:.48,nearWrist:[.76,-.55],farWrist:[{x:0.41,y:0.82},{x:0.42,y:0.54},{x:0.82,y:0.59}],mouth:[.67,.68]},
  fox:{elbow:.46,nearWrist:[.61,-.35],farWrist:[{x:0.23,y:0.52},{x:0.42,y:0.47},{x:0.73,y:0.65}],mouth:[.75,.60]},
  panda:{elbow:.46,nearWrist:[.57,-.35],farWrist:[{x:0.14,y:0.51},{x:0.4,y:0.45},{x:0.73,y:0.63}],mouth:[.76,.54]},
  hedgehog:{elbow:.46,restEdge:.14,nearWrist:[.68,-.55],farWrist:[{x:.12,y:.69},{x:.33,y:.50},{x:.74,y:.75}],mouth:[.786,.642]},
};
export function articulateArm(shoulder: Point, upper: Point, lower: Point, target: Point) {
  const dx=target.x-shoulder.x,dy=target.y-shoulder.y,aim=Math.atan2(dy,dx);
  const l1=Math.hypot(upper.x,upper.y),l2=Math.hypot(lower.x,lower.y),reach=l1+l2;
  const requested=Math.max(Math.abs(l1-l2)+1e-6,Math.min(reach,Math.hypot(dx,dy)));
  // The same anatomical bend is used across the whole right-facing pose space.
  // Source-part mirroring is already in upper/lower; screen-facing is applied
  // only after solving. No angle branch can turn the elbow inside out.
  const distance=requested;
  const ux=Math.cos(aim),uy=Math.sin(aim),along=(l1*l1-l2*l2+distance*distance)/(2*distance);
  const side=Math.sqrt(Math.max(0,l1*l1-along*along));
  const elbow={x:shoulder.x+ux*along-uy*side,y:shoulder.y+uy*along+ux*side};
  const hand={x:shoulder.x+ux*distance,y:shoulder.y+uy*distance};
  return {elbow,hand,upperRotation:Math.atan2(elbow.y-shoulder.y,elbow.x-shoulder.x)-Math.atan2(upper.y,upper.x),lowerRotation:Math.atan2(hand.y-elbow.y,hand.x-elbow.x)-Math.atan2(lower.y,lower.x)};
}
// The cup stays upright at rest and tips toward the mouth, never away from it.
// Reach can select a slight negative tilt inside the drinking range only.
export function cupAngleForReach(shoulder:Point,mouth:Point,lipToGrip:Point,minReach:number,maxReach:number,preferred=-.45) {
  const mx=mouth.x-shoulder.x,my=mouth.y-shoulder.y,dx=lipToGrip.x,dy=lipToGrip.y;
  const a=mx*dx+my*dy,b=my*dx-mx*dy,base=mx*mx+my*my+dx*dx+dy*dy;
  const amplitude=2*Math.hypot(a,b),phase=Math.atan2(b,a),low=-.55,high=-.35;
  const preferredAngle=Math.max(low,Math.min(high,preferred));
  const distance=(angle:number)=>Math.sqrt(Math.max(0,base+2*(a*Math.cos(angle)+b*Math.sin(angle))));
  const error=(angle:number)=>Math.max(0,minReach-distance(angle),distance(angle)-maxReach);
  const choices=[preferredAngle,low,high];
  if(amplitude>1e-8)for(const radius of [minReach,maxReach]){
    const cosine=(radius*radius-base)/amplitude;
    if(cosine<-1||cosine>1)continue;
    const offset=Math.acos(cosine);
    for(const sign of [-1,1])for(const turn of [-1,0,1]){
      const angle=phase+sign*offset+turn*Math.PI*2;
      if(angle>=low&&angle<=high)choices.push(angle);
    }
  }
  choices.sort((x,y)=>{const difference=error(x)-error(y);return Math.abs(difference)>1e-7?difference:Math.abs(x-preferredAngle)-Math.abs(y-preferredAngle);});
  return choices[0]!;
}
// Cushion poses use the same haunch and paw pieces as standing. Distances are
// from the single torso's support point; the farther foot is higher in depth.
export const CUSHION_FEET: Record<Species, Record<"nearLeg"|"farLeg",readonly[number,number,number]>> = {
  cat: {nearLeg:[16,7,-.70],farLeg:[24,5,-.60]},
  bird: {nearLeg:[-2,-12,0],farLeg:[2,-12,0]},
  otter: {nearLeg:[18,6,-.75],farLeg:[28,3,-.65]},
  dog: {nearLeg:[16,8,-.70],farLeg:[26,5,-.58]},
  rabbit: {nearLeg:[18,9,-.82],farLeg:[29,5,-.67]},
  fox: {nearLeg:[17,7,-.70],farLeg:[26,4,-.60]},
  panda: {nearLeg:[15,6,-.75],farLeg:[25,4,-.55]},
  hedgehog: {nearLeg:[14,6,-.68],farLeg:[25,4,-.55]},
};
// The one-piece front portraits already have both arms painted. Inner
// edge of either palm from the centre of the sole line, in rig units.
export const FRONT_GRIP: Record<Species, Point> = {
  otter: { x: 23, y: -36 }, cat: { x: 22, y: -33 }, bird: { x: 21, y: -29 },
  dog: { x: 27, y: -28 }, rabbit: { x: 29, y: -32 }, fox: { x: 24, y: -33 },
  panda: { x: 26, y: -34 }, hedgehog: { x: 27, y: -29 },
};

// Everything below the cheeks is overlap for the collar. Use a cross-section
// of the entire crop so that the jaw never acquires a cut at the side of a mask.
// Each profile specifies where taper starts, the neck centre and the two scales.
type Neck = readonly [start: number, centre: number, width: number, length: number];
export const NECKS: Record<Species, { side: Neck; front: Neck; frontDrop: number }> = {
  panda:    { side: [.755,.55,.81,.53], front: [.74,.5,.78,.52], frontDrop: 4 },
  dog:      { side: [.784,.53,.94,.43], front: [.79,.5,.94,.45], frontDrop: 6 },
  otter:    { side: [.695,.47,.64,.55], front: [.70,.5,.67,.49], frontDrop: 8 },
  cat:      { side: [.79,.52,.85,.63],  front: [.75,.5,.80,.57], frontDrop: 4 },
  rabbit:   { side: [.85,.47,1,.57],    front: [.84,.5,1,.58],   frontDrop: 5.5 },
  fox:      { side: [.795,.52,.89,.65], front: [.79,.5,.9,.62],  frontDrop: 7 },
  bird:     { side: [.84,.52,.94,.84],  front: [.84,.5,.94,.78], frontDrop: 2 },
  hedgehog: { side: [.90,.55,1,.70],    front: [.90,.5,1,.68],   frontDrop: 7 },
};

// Eye centres on the two open-eyed crops. The chinchilla painting already
// has the warm window reflections. Closed and signal-lost eyes use their art.
type Eyes = readonly [leftX: number, leftY: number, rightX: number, rightY: number];
export const EYES: Partial<Record<Species, { side: Eyes; front: Eyes }>> = {
  panda:  { side: [.577,.427,.823,.393], front: [.354,.438,.664,.436] },
  rabbit: { side: [.520,.610,.731,.573], front: [.349,.600,.614,.598] },
  cat:    { side: [.552,.478,.752,.439], front: [.366,.459,.662,.458] },
  otter:  { side: [.499,.374,.769,.298], front: [.354,.398,.670,.393] },
  dog:    { side: [.547,.388,.753,.340], front: [.383,.413,.619,.413] },
  fox:    { side: [.569,.518,.772,.483], front: [.372,.520,.642,.520] },
  bird:   { side: [.604,.506,.863,.455], front: [.341,.547,.669,.547] },
};

// Cache in source pixels. Blink and blank share the normalised jaw line,
// while the front view has its own proportions and neckline.
const neckCache = new WeakMap<CanvasImageSource, Map<string, HTMLCanvasElement>>();
export function prepareHead(source: CanvasImageSource, rect: Rect, profile: Neck, eyes?: Eyes) {
  let frames = neckCache.get(source);
  if (!frames) neckCache.set(source, frames = new Map());
  const key = [rect.x, rect.y, rect.width, rect.height].join('/');
  const cached = frames.get(key);
  if (cached) return cached;
  const out = document.createElement('canvas');
  const w = out.width = rect.width, h = out.height = rect.height;
  const ctx = out.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D is unavailable');
  const [start, centre, width, length] = profile;
  const jaw = Math.round(start * h);
  ctx.drawImage(source, rect.x, rect.y, w, jaw, 0, 0, w, jaw);
  // Compress progressively from the jaw to the collar. Sample full source
  // strips so thin fur and antialiased edges survive at portrait sizes.
  const rows = Math.round((h - jaw) * length);
  const sourceY = (t: number) => jaw + (h - jaw) * t * (length + (1 - length) * t);
  for (let i = 0; i < rows; i++) {
    const t = i / rows, y = sourceY(t);
    const inset = w * (1 - width) * t * t;
    ctx.drawImage(source, rect.x, rect.y + y, w, sourceY((i + 1) / rows) - y, centre * inset, jaw + i, w - inset, 1);
  }
  if (eyes) {
    const [lx, ly, rx, ry] = eyes;
    ctx.fillStyle = "rgba(255,249,224,.90)";
    ctx.beginPath();
    const radius = .009 * w;
    ctx.arc(lx * w - radius, ly * h - radius * 1.5, radius, 0, Math.PI * 2);
    ctx.moveTo(rx * w, ry * h - radius * 1.5);
    ctx.arc(rx * w - radius * .65, ry * h - radius * 1.5, radius * .8, 0, Math.PI * 2);
    ctx.fill();
  }
  frames.set(key, out);
  return out;
}
