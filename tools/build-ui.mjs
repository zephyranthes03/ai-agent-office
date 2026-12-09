#!/usr/bin/env node
// Builds the browser UI into packages/ui/dist (`npm run build:ui`): tsc emits the modules, then the
// page, the stylesheet and the art folder packages/ui/art-preview are copied next to them. The daemon
// serves that folder.
import { cpSync, existsSync, rmSync, writeFileSync } from "node:fs";
import { basename, join, relative, sep } from "node:path";
import { spawnSync } from "node:child_process";
import { packageBin } from "./bin.mjs";

const root = join(import.meta.dirname, "..");
const ui = join(root, "packages", "ui");
const dist = join(ui, "dist");
rmSync(dist, { recursive: true, force: true });
const result = spawnSync(process.execPath, [packageBin(root, "typescript", "tsc"), "-p", join(ui, "tsconfig.build.json"), "--pretty", "false"], { cwd: root, stdio: "inherit" });
if (result.error) throw result.error;
if (result.status !== 0) process.exit(result.status ?? 1);
const staticRoot = join(ui, "static");
cpSync(staticRoot, dist, {
  recursive: true,
  filter: (src) => !/\.(?:py|md)$/i.test(src) && relative(staticRoot, src) !== join("sounds", "sources.json"),
});
// Register at the root so the worker's default scope includes the viewer page.
writeFileSync(join(dist, "sw.js"), 'import "./ui/src/sw.js";\n');
const art = join(ui, "art-preview");
// art-preview holds the bundled office and character art. The UI draws plain shapes if it is absent.
const unusedSheets = new Set([
  "assets-space/room-shell-v1.png",
  "assets-waiting/reception-v2.png",
  "assets-seated/seated-v1.png",
  "assets-seated/seated-v3.png",
  "assets-windows/oak-v1.png",
  "assets-workstation/office-v2.png",
  "assets-workstation/workstation-v2.png",
  "assets-cozy-v4/oak-v4.png",
]);
function bundledArt(src) {
  const name = basename(src);
  if (name === "prompts" || name === "material-source-samples.json") return false;
  if (/\.(?:md|txt)$|^sources-.*\.json$|(?:provenance|prompts)\.json$/i.test(name)) return false;
  return !unusedSheets.has(relative(art, src).split(sep).join("/"));
}
if (existsSync(art)) cpSync(art, join(dist, "art"), { recursive: true, filter: bundledArt });
console.log(`build:ui ok (${dist})`);
