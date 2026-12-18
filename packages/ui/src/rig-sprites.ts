// Prepare the finite set of views, expressions, grips and wardrobe colours
// before exposing the rig. Poses, camera scale and session IDs never enter a key.
import { EYES, NECKS, prepareHead } from "./anatomy.ts";
import { createVolumeCache } from "./diorama-volume.ts";
import { identityPalettes } from "./identity.ts";
import { createMaterialPainter, type Painted } from "./material.ts";
import { SPECIES, type Species } from "./model.ts";
import type { RigAssets } from "./rig-assets.ts";
import type { RigShapes } from "./rig-shapes.ts";
import type { Arm, Face, Frame, Leg, Point, Rect } from "./rig-types.ts";
import type { PropKind } from "./routines.ts";
import { TOOL_CROPS, type Tool } from "./workstation.ts";

type SideHead = "head" | "blink" | Face;
type Part = Arm | Leg | "torso" | "front";
type Prop = PropKind | keyof RigAssets["propsV5"]["frames"] | Tool;

/** A signed crop origin registers the neck even when an ear extends outside the source head. */
export function registeredHead(f: Frame, face: { crop: Rect } | null) {
  const pivot: Point = face ? {
    x: (f.pivot.x * f.rect.width - face.crop.x) / face.crop.width,
    y: (f.pivot.y * f.rect.height - face.crop.y) / face.crop.height,
  } : f.pivot;
  const width = face ? f.suggestedWidth * face.crop.width / f.rect.width : f.suggestedWidth;
  return { pivot, width };
}

export async function prepareRigSprites(assets: RigAssets, shapes: RigShapes) {
  const volume = createVolumeCache();
  const { characters, faces, faceImage, props, propImage, propsV5, propImageV5 } = assets;
  function bake(key: string, raw: Painted, color = "", front = false) {
    volume.bake(key, 1, color, raw);
    if (!front) volume.bake(key, -1, color, raw);
  }
  function head(name: Species, view: SideHead) {
    const rig = characters[name], f = rig.frames.head;
    const face = view === "head" || view === "blink" ? null : faces.species[name][view];
    const r = face?.rect ?? (view === "blink" ? rig.blink : f.rect);
    const source = face ? faceImage : view === "blink" ? rig.expressionImage : rig.source;
    const image = prepareHead(source, r, NECKS[name].side, view === "head" ? EYES[name]?.side : undefined);
    const rect = { x: 0, y: 0, width: r.width, height: r.height };
    const { pivot, width } = registeredHead(f, face);
    const height = width * r.height / r.width;
    const shape = shapes.silhouette(image, rect, pivot, width, height);
    const key = name + ":" + view;
    bake(key, { source: image, rect });
    return { key, pivot, width, height, shape };
  }

  const heads = new Map<Species, Record<SideHead, ReturnType<typeof head>>>();
  // Let input and the plain-shape scene run between batches while the art loads.
  // A hidden page may receive no animation frames, so preparation uses tasks.
  const yieldToPage = () => new Promise<void>(resolve => setTimeout(resolve, 0));
  for (const name of SPECIES) {
    const rig = characters[name];
    heads.set(name, { head: head(name, "head"), blink: head(name, "blink"), blank: head(name, "blank"), puzzled: head(name, "puzzled") });
    const frontHead = prepareHead(rig.expressionImage, rig.frontHead, NECKS[name].front, EYES[name]?.front);
    bake(name + ":frontHead", { source: frontHead, rect: { x: 0, y: 0, width: frontHead.width, height: frontHead.height } }, "", true);
    await yieldToPage();
    for (const part of ["torso", "nearArm", "farArm", "nearLeg", "farLeg", "front"] as const) {
      const front = part === "front", key = name + ":" + part;
      const source = front ? rig.frontImage : rig.source;
      const rect = front ? rig.frontBody.rect : rig.frames[part].rect;
      bake(key, { source, rect }, "", front);
      if (!front && !rig.coloredParts.includes(part)) continue;
      const mask = front ? rig.frontMask : rig.sideMask;
      const edgeReach = front && name === "bird" ? 8 : 0;
      // Retain the selection across colours of this crop only. The volume
      // cache owns the final canvases, so the untinted intermediates can go.
      const material = createMaterialPainter();
      for (const { color } of identityPalettes)
        bake(key, material.paint(source, mask, rect, color, key, name, { edgeReach }), color, front);
      await yieldToPage();
    }
  }

  function prop(key: Prop, source: HTMLImageElement, rect: Rect) {
    bake("prop:" + key, { source, rect });
  }
  for (const key of ["cup", "newspaper", "notepad"] as const) prop(key, propImage, props.frames[key].rect);
  for (const key of ["pastry", "envelope", "satchel"] as const) prop(key, propImageV5, propsV5.frames[key].rect);
  prop("laptop", assets.laptop.image, assets.laptop.data.rect);
  for (const key of ["note", "sketch", "plans"] as const) prop(key, assets.paper, TOOL_CROPS[key]);

  return {
    heads,
    get: volume.get,
    part(name: Species, part: Part, facing: number, color?: string) {
      const colored = part === "front" || characters[name].coloredParts.includes(part);
      return volume.get(name + ":" + part, facing, colored ? color : "");
    },
    prop: (kind: Prop, facing: number) => volume.get("prop:" + kind, facing),
  };
}
