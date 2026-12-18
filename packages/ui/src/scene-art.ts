// Decoded studio sheets are shared by scenes. Each scene owns its backdrop.
import { loadImage, loadJson, loadSheet } from "./art.ts";
import { createRigs } from "./rig.ts";
import type { Rigs } from "./rig.ts";
import type { Point, Rect } from "./rig-types.ts";
import { COZY_V5 } from "./space.ts";
import { createWorkstations } from "./workstation.ts";
import type { Workstations } from "./workstation.ts";

type Sheet = { image: string; width: number; height: number };
type Room = Sheet & {
  solidBounds: Rect; baseTrayBounds: Rect; horizontalStretchSlice: [number, number];
  rearWallRect: Rect; rearWallSafeRect: Rect; leftWallCorner: Point; leftWallTopCorner: Point;
  leftWallReturn: Point[]; rightWallPolygon: Point[];
  mainFloorRect: Rect; mainFloorSafeRect: Rect; mainFloorPolygon: Point[];
  vipDeckTopRect: Rect; vipDeckTopPolygon: Point[]; vipDeckStep1Rect: Rect; vipDeckStep2Rect: Rect; vipDeckTreadPolygon: Point[];
};
type Crop = { rect: Rect; solidBounds: Rect };
type Piece<K extends string> = Crop & { anchors: Record<K, Point>; normalizedAnchors: Record<K, Point> };
type Rug = Crop & { ninePatchInsets: Record<"left" | "right" | "top" | "bottom", number> };
type Rugs = Sheet & { frames: Record<"sage" | "warm-oat" | "soft-blue" | "sand" | "terracotta-check", Rug> };
type FurniturePiece<K extends string> = Piece<K> & { image: string; foregroundY?: number; surfacePolygon?: Point[] };
type Furniture = {
  images: string[];
  frames: {
    vipDesk: FurniturePiece<"surfaceCenter" | "deskLampMount" | "groundBottom"> & { deskTopY: number };
    vipVisitorChair: FurniturePiece<"seat" | "groundBottom">;
    armchair: FurniturePiece<"seat" | "groundBottom"> & { foregroundImage: string };
    deskLamp: FurniturePiece<"bulbAnchor" | "groundBottom">;
    vipShelf: FurniturePiece<"wallMountAnchor">;
    vipGlassRailing: FurniturePiece<"leftClamp" | "rightClamp" | "groundBottom"> & { layerImage: string; glassBounds: Rect; glassPolygon: Point[]; glassAlphaRange: [number, number] };
    pantryCounter: FurniturePiece<"espressoSpout" | "dripTray" | "surfaceCenter" | "groundBottom"> & { counterTopY: number };
    pantryShelves: FurniturePiece<"wallMountAnchor" | "lowerMountAnchor"> & { lowerSurfacePolygon: Point[] };
    bistroTable: FurniturePiece<"tableTopCenter" | "groundBottom">;
    stoolWood: FurniturePiece<"seat" | "groundBottom">;
    stoolCushion: FurniturePiece<"seat" | "groundBottom">;
  };
};
type Board = Piece<"mountAnchor"> & { innerRect: Rect; hitbox: Rect };
type WallBoards = Sheet & { frames: {
  vipSignboard: Piece<"mountAnchor"> & { displayRect: Rect };
  vipInbox: Piece<"mountAnchor" | "slot"> & { hitbox: Rect };
  monthlyFlowBoard: Board;
  mcpChannelsBoard: Board & { warningChipRect: Rect };
  scheduleBoard: Board & { noteExclusions: Rect[] };
  wallClock: Piece<"dialCenter"> & { dialRadius: number; hitbox: Rect };
  trophyCabinet: Piece<"groundBottom"> & { upperShowcaseHitbox: Rect; lowerDrawersHitbox: Rect };
  quotaConsole: Piece<"groundBottom"> & { screenRect: Rect; faceplateRect: Rect; hitbox: Rect };
  wallSconce: Piece<"mountAnchor" | "bulbAnchor">;
} };
type DecorRight = Sheet & { frames: {
  monsteraPlant: Piece<"potCenter" | "groundBottom">;
  rubberPlant: Piece<"potCenter" | "groundBottom">;
  floorLamp: Piece<"bulbAnchor" | "groundBottom">;
  botanicalFrames: Piece<"wallMountAnchor" | "rightMountAnchor">;
  coatRack: Piece<"hook" | "groundBottom">;
  doorClosed: Piece<"threshold" | "handle" | "matCenter" | "groundBottom">;
  doorOpen: Piece<"threshold" | "walkOutAnchor" | "handle" | "groundBottom"> & { thresholdLine: Point[] };
  doorLoungeFold: Piece<"threshold" | "hinge" | "groundBottom">;
} };

async function loadFurniture() {
  const data = await loadJson<Furniture>(`./${COZY_V5}/furniture-v5.json`);
  // The arm and glass overlays have crop-local origins, unlike the two full atlases.
  const names = new Set(data.images);
  for (const frame of Object.values(data.frames)) {
    names.add(frame.image);
    if ("foregroundImage" in frame) names.add(frame.foregroundImage);
    if ("layerImage" in frame) names.add(frame.layerImage);
  }
  const images = new Map<string, HTMLImageElement | HTMLCanvasElement>(
    await Promise.all([...names].map(async name => [name, await loadImage(`./${COZY_V5}/${name}`)] as const)));
  // The shelf, desk and lamp sample the same sheet at different scales.
  // Keep one native-resolution raster so returning from a wider room draws
  // the same VIP desk pixels regardless of Chromium's image decode cache.
  const core = data.frames.vipDesk.image;
  const sheet = images.get(core)!;
  const raster = document.createElement("canvas");
  raster.width = sheet.width;
  raster.height = sheet.height;
  const ctx = raster.getContext("2d");
  if (!ctx) throw new Error("Canvas 2D is not available");
  ctx.drawImage(sheet, 0, 0);
  images.set(core, raster);
  return { data, images };
}

export async function loadStudio() {
  const [room, rugs, furniture, wallBoards, decorRight] = await Promise.all([
    loadSheet<Room>(COZY_V5, "room-v5.json"),
    loadSheet<Rugs>(COZY_V5, "rugs-v5.json"),
    loadFurniture(),
    loadSheet<WallBoards>(COZY_V5, "wall-boards-v5.json"),
    loadSheet<DecorRight>(COZY_V5, "decor-right-v5.json"),
  ]);
  return { room, rugs, furniture, wallBoards, decorRight };
}

export type Studio = Awaited<ReturnType<typeof loadStudio>>;
export type OfficeArt = { studio: Studio; rigs: Rigs; workstations: Workstations };
export type SceneArt = OfficeArt;

export async function loadOfficeArt(): Promise<OfficeArt> {
  const [studio, rigs, workstations] = await Promise.all([loadStudio(), createRigs(), createWorkstations()]);
  return { studio, rigs, workstations };
}
