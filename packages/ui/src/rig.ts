// Cut-out characters from the temporary preview art (packages/ui/art-preview): limbs, torso and head
// cropped from one image per species, joined at their pivots, with a short held front view during a
// turn. Rigid paws retain their authored shape; measured side soles approach the front soles
// before changing views, and scene-owned contacts keep planted paws still. Eight species: the first three from assets-rig, five cast packs from assets-cast with
// their joints in rig-profile.json (flow-life-v5). Rigid short arms rotate around calibrated
// shoulders, while held props follow the actual palms; props are drawn
// between the far and near arm. On a sofa or stool the single torso rests on the cushion;
// its original haunches and paws move continuously into a species-specific seated pose.
// The bird instead tucks its small feet behind its belly. The v5 atlas supplies
// blank and puzzled faces for each species. The sheet's tired
// faces are no longer drawn: a long turn shows in a bubble outside the character.
// Not a character-pack runtime. Positions are character units (height 110).
import { loadRigAssets } from "./rig-assets.ts";
import { createRigDraw } from "./rig-draw.ts";
import { createRigPose } from "./rig-pose.ts";
import { createRigShapes } from "./rig-shapes.ts";
import { brewSpot, handoffMark } from "./rig-studio.ts";
import type { Rigs } from "./rig-types.ts";
import type { Identity } from "./identity.ts";
import type { Pose } from "./motion.ts";
import type { Species } from "./model.ts";

export type { DrawOptions, Drawn, Face, Rigs } from "./rig-types.ts";

export async function createRigs(): Promise<Rigs> {
  const assets = await loadRigAssets();
  const shapes = createRigShapes(assets.characters);
  const kinematics = createRigPose(assets.characters);
  const { placement, footBase, projectGait, hipOffset } = kinematics;
  const draw = await createRigDraw(assets, shapes, kinematics);
  const portraits = new Map<string, string>();

  function portrait(species: Species, appearance: Identity, pose: Pose): string {
    const key = `${species}:${appearance.paletteId}`;
    const cached = portraits.get(key);
    if (cached) return cached;
    const canvas = document.createElement("canvas");
    canvas.width = 144;
    canvas.height = 144;
    const ctx = canvas.getContext("2d");
    if (ctx === null) throw new Error("Canvas 2D is not available");
    // Fit the front head including ears, leaving enough of the coloured jacket
    // to identify a session even in the small list avatar.
    const { neckY, headHeight } = shapes.frontShapes[species];
    const unit = Math.min(130 / assets.characters[species].frontHeadWidth, 114 / headHeight);
    const top = neckY - .9 * headHeight;
    draw(ctx, { species, appearance, pose, x: 72, y: 5 - top * unit, height: 110 * unit, turn: 0.5, shadow: false });
    const url = canvas.toDataURL("image/png");
    portraits.set(key, url);
    return url;
  }

  return {
    draw, placement, portrait, hipOffset, footBase, projectGait,
    brewSpot: (...args) => brewSpot(assets, shapes, kinematics, ...args),
    handoffMark: (...args) => handoffMark(assets, shapes, kinematics, ...args),
  };
}
