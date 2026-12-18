import { loadImage, loadJson, loadSheet } from "./art.ts";
import { SPECIES } from "./model.ts";
import type { Species } from "./model.ts";
import type { PropKind } from "./routines.ts";
import type { Character, Face, Frame, Limb, Point, Rect, RigSpecies } from "./rig-types.ts";
import { handPixel, solePixel } from "./rig-shapes.ts";
import { COZY, COZY_V5 } from "./space.ts";

type Atlas = { species: Record<"otter" | "cat" | "bird", RigSpecies> };
type ExpressionAtlas = { image: string; species: Record<"otter" | "cat" | "bird", Record<"blink" | "front", { rect: Rect }>> };
type FrontAtlas = { image: string; species: Record<"otter" | "cat" | "bird", { rect: Rect; solidBounds: Rect }> };
type Materials = { side: Record<"otter" | "cat" | "bird", { image: string }>; front: { image: string } };
type CastPack = { image: string; mask: string; frames: Record<Limb | "blink" | "front" | "frontBody", { rect: Rect; solidBounds: Rect }> };
type CastProfile = { frames: Record<Limb, { pivot: Point; suggestedWidth: number; mirrorX?: boolean; restRotation?: number; perspectiveScale?: number; seatSupport?: Point }>; joints: RigSpecies["joints"]; frontHeight: number; frontHeadWidth: number; coloredParts: Limb[] };
type PropFrame<K extends string> = {
  rect: Rect; solidBounds: Rect; suggestedWidth: number;
  anchors: Record<K, Point>; normalizedAnchors: Record<K, Point>;
};
export type PropAtlas = { image: string; frames: Record<PropKind, PropFrame<string>> };
type StudioProps = {
  image: string;
  frames: {
    pastry: PropFrame<"grip" | "biteEnd" | "center">;
    envelope: PropFrame<"leftGrip" | "rightGrip" | "center" | "seal">;
    satchel: PropFrame<"handleGrip" | "strapAttachLeft" | "strapAttachRight" | "center">;
  };
};
type FaceFrame = { rect: Rect; crop: Rect };
/** The crop is in the original head's coordinates. A turned ear can extend past its left edge. */
type FaceAtlas = { image: string; species: Record<Species, Record<Face, FaceFrame>> };

const FIRST: readonly ("otter" | "cat" | "bird")[] = ["otter", "cat", "bird"];
const CAST = SPECIES.filter((name): name is Exclude<Species, "otter" | "cat" | "bird"> => !(FIRST as readonly string[]).includes(name));

/** Keep each prop's measurements paired with the sheet that owns its pixels. */
export async function loadRigSheets() {
  const [interaction, studio, expressions] = await Promise.all([
    loadSheet<PropAtlas>("assets-interaction", "parts.json"),
    loadSheet<StudioProps>(COZY_V5, "props-v5.json"),
    loadSheet<FaceAtlas>(COZY_V5, "expression-v5.json"),
  ]);
  return {
    props: interaction.data, propImage: interaction.image,
    propsV5: studio.data, propImageV5: studio.image,
    faces: expressions.data, faceImage: expressions.image,
  };
}

export async function loadRigAssets() {
  const [atlas, expressions, frontBodies, materials, profiles, sheets, laptop, paper] = await Promise.all([
    loadJson<Atlas>("./assets-rig/atlas.json"),
    loadJson<ExpressionAtlas>("./assets-rig/expression-atlas.json"),
    loadJson<FrontAtlas>("./assets-rig/front-body-atlas.json"),
    loadJson<Materials>("./assets-identity/manifest.json"),
    loadJson<{ species: Record<(typeof CAST)[number], CastProfile> }>("./assets-cast/rig-profile.json"),
    loadRigSheets(),
    loadSheet<{ image: string; rect: Rect }>("assets-workstation", "back.json"),
    loadImage(`./${COZY}/tools-v4.png`),
  ]);
  const [expressionImage, frontImage, frontMask] = await Promise.all([loadImage(expressions.image), loadImage(frontBodies.image), loadImage(materials.front.image)]);
  if (frontMask.width !== frontImage.width || frontMask.height !== frontImage.height) throw new Error("Front clothing mask dimensions differ");
  const characters = {} as Record<Species, Character>;
  await Promise.all([
    ...FIRST.map(async (name) => {
      const rig = atlas.species[name];
      const [source, sideMask] = await Promise.all([loadImage(rig.image), loadImage(materials.side[name].image)]);
      characters[name] = { frames: rig.frames, joints: rig.joints, source, sideMask, blink: expressions.species[name].blink.rect, frontHead: expressions.species[name].front.rect, expressionImage, frontBody: frontBodies.species[name], frontImage, frontMask, frontGrounded: false, frontHeight: name === "bird" ? 66 : 73, frontHeadWidth: rig.frames.head.suggestedWidth * 0.96, coloredParts: ["torso"], hands: { nearArm: { x: 0, y: 0 }, farArm: { x: 0, y: 0 } }, frontSoles: [], soles: { torso: { x: 0, y: 0,left:0,right:0 }, nearLeg: { x: 0, y: 0,left:0,right:0 }, farLeg: { x: 0, y: 0,left:0,right:0 } } };
    }),
    ...CAST.map(async (name) => {
      const folder = `./assets-cast/${name}/`;
      const pack = await loadJson<CastPack>(`${folder}parts.json`);
      const profile = profiles.species[name];
      const [source, mask] = await Promise.all([loadImage(folder + pack.image), loadImage(folder + pack.mask)]);
      const frames = Object.fromEntries((Object.keys(profile.frames) as Limb[]).map((key) => [key, { ...pack.frames[key], ...profile.frames[key] }])) as Record<Limb, Frame>;
      characters[name] = { frames, joints: profile.joints, source, sideMask: mask, blink: pack.frames.blink.rect, frontHead: pack.frames.front.rect, expressionImage: source, frontBody: pack.frames.frontBody, frontImage: source, frontMask: mask, frontGrounded: true, frontHeight: profile.frontHeight, frontHeadWidth: profile.frontHeadWidth, coloredParts: profile.coloredParts, hands: { nearArm: { x: 0, y: 0 }, farArm: { x: 0, y: 0 } }, frontSoles: [], soles: { torso: { x: 0, y: 0,left:0,right:0 }, nearLeg: { x: 0, y: 0,left:0,right:0 }, farLeg: { x: 0, y: 0,left:0,right:0 } } };
    }),
  ]);
  for (const name of SPECIES) {
    const c = characters[name];
    if (c.sideMask.width !== c.source.width || c.sideMask.height !== c.source.height) throw new Error(`Clothing mask dimensions differ: ${name}`);
    c.hands = { nearArm: handPixel(c.source, c.frames.nearArm), farArm: handPixel(c.source, c.frames.farArm) };
    c.frontSoles=[solePixel(c.frontImage,c.frontBody.rect,0,Math.floor(c.frontBody.rect.width/2)),solePixel(c.frontImage,c.frontBody.rect,Math.floor(c.frontBody.rect.width/2))];
    c.soles = { torso: solePixel(c.source, c.frames.torso.rect), nearLeg: solePixel(c.source, c.frames.nearLeg.rect), farLeg: solePixel(c.source, c.frames.farLeg.rect) };
  }
  return { characters, laptop, paper, ...sheets };
}

export type RigAssets = Awaited<ReturnType<typeof loadRigAssets>>;
