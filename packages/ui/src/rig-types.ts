import type { Identity } from "./identity.ts";
import type { Pose } from "./motion.ts";
import type { Species } from "./model.ts";
import type { HandMode, PropKind, RoutineFrame } from "./routines.ts";
import type { Station } from "./workstation.ts";

export type Rect = { x: number; y: number; width: number; height: number };
export type Leg = "nearLeg" | "farLeg";
export type Arm = "nearArm" | "farArm";
export type Sole = Point & {left:number;right:number};
export type Point = { x: number; y: number };
export type Limb = "head" | "torso" | "nearArm" | "farArm" | "nearLeg" | "farLeg";
export type Frame = { rect: Rect; pivot: Point; suggestedWidth: number; solidBounds: Rect; mirrorX?: boolean; restRotation?: number; perspectiveScale?: number; seatSupport?: Point };
export type RigSpecies = { image: string; frames: Record<Limb, Frame>; joints: Record<Exclude<Limb, "torso">, Point> };
/** Explicit side expressions. The normal head, blink and front view use the original rig. */
export type Face = "blank" | "puzzled";

/** Everything the rig needs of one species, whichever folder it came from. */
export type Character = {
  frames: Record<Limb, Frame>;
  joints: RigSpecies["joints"];
  source: HTMLImageElement;
  sideMask: HTMLImageElement;
  blink: Rect;
  frontHead: Rect;
  expressionImage: HTMLImageElement;
  frontBody: { rect: Rect; solidBounds: Rect };
  frontImage: HTMLImageElement;
  frontMask: HTMLImageElement;
  /** A cast pack's front body stands on its own soles; the first three hang from the neck. */
  frontGrounded: boolean;
  frontHeight: number;
  frontHeadWidth: number;
  coloredParts: readonly Limb[];
  /** A visible paw point inside each arm crop, as fractions of the crop. */
  hands: Record<"nearArm" | "farArm", Point>;
  /** The lowest visible pixels of the torso crop (what sits on a cushion) and of each leg crop (its sole), in crop pixels. */
  soles: Record<"torso" | "nearLeg" | "farLeg", Sole>;
  frontSoles: Sole[];
};

export type DrawOptions = {
  species: Species;
  appearance: Identity | null;
  x: number;
  y: number;
  height: number;
  pose: Pose;
  direction?: number;
  turn?: number;
  sit?: number;
  work?: boolean;
  alpha?: number;
  shadow?: boolean;
  /** A routine in progress: its pose changes are added, its paws and prop placed. */
  routine?: RoutineFrame | null;
  /** A cup carried between routines (in the far paw). */
  heldProp?: PropKind | null;
  /** The near paw is kept for the help gesture: routines leave it alone. */
  reserveNearHand?: boolean;
  /** A registered face instead of the usual one. */
  face?: Face | null;
  /** How far the shoulders sit lower (character units; negative raises them): a tired colleague's slump. */
  shoulderDrop?: number;
  /** How far the near paw is held up beside the head (0 down, 1 up): a colleague waiting for the owner. */
  raisedHand?: number;
  /** Gesture the near paw left when it started rising. */
  raiseFrom?: HandMode | null;
  /** The laptop of a seated working colleague: its paws go to the keys, a writing paw to its note. */
  workstation?: (Station & { contactMix: number }) | null;
  /** Physical desk support, retained while sitting down or getting up even when work has stopped. */
  deskSeat?: Station | null;
  /** The cushion a resting body sits on (room units): the body is lifted onto it as it sits down. */
  support?: Point | null;
  /** Split desk arms at the painted tabletop edge; props and upper arms go above the laptop. */
  layer?: "all" | "body" | "hands";
};

/** The rendered origin after translating the whole figure onto its seat. */
export type Drawn = { visualX: number; visualY: number; renderOffsetX: number; renderOffsetY: number };

export type Rigs = {
  draw: (ctx: CanvasRenderingContext2D, options: DrawOptions) => Drawn;
  /** Rigid translation used by draw, for the name and hit area as well as the visible figure. */
  placement: (options: DrawOptions) => Point;
  /** Floor mark from which this species can reach the fixed espresso machine. */
  brewSpot?: (species: Species, spout: Point, tray: Point, height: number, direction: number) => Point;
  /** Reach and grip separation at this standing height, before mirroring. */
  handoffMark?: (species: Species, height: number) => Point & { gap: number; envWidth: number; theta: number };
  portrait: (species: Species, appearance: Identity, pose: Pose) => string;
  /** Where a leg hangs from the body, in character heights from the centre (planted paws are placed from it). */
  footBase: (species: Species, leg: Leg) => number;
  projectGait: (pose:Pose,species:Species,tangent:Point,direction:number) => void;
  hipOffset: (species: Species, leg: "nearLeg" | "farLeg") => number;
};
