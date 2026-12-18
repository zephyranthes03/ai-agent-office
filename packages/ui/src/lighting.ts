// A device remembers the choice, including Auto, never the time of its last sunset.
export const LIGHTING_KEY = "agent-office.lighting";
export const LIGHTING_CYCLE = ["day", "sunset", "night", "auto"] as const;
export type LightingMode = typeof LIGHTING_CYCLE[number];
export type ResolvedLighting = Exclude<LightingMode, "auto">;
export const DEFAULT_LIGHTING = "day";

export function isLightingMode(value: unknown): value is LightingMode {
  return LIGHTING_CYCLE.some(mode => mode === value);
}

export function nextLightingMode(mode: LightingMode): LightingMode {
  return LIGHTING_CYCLE[(LIGHTING_CYCLE.indexOf(mode) + 1) % LIGHTING_CYCLE.length]!;
}

export function resolveLighting(mode: LightingMode, nowMs: number, prefersDark: boolean): ResolvedLighting {
  if (mode !== "auto") return mode;
  if (prefersDark) return "night";
  const hour = new Date(nowMs).getHours();
  if (hour < 6 || hour >= 20) return "night";
  return hour >= 17 ? "sunset" : "day";
}

export function lightingTarget(resolved: ResolvedLighting): number {
  return resolved === "day" ? 0 : resolved === "sunset" ? .45 : 1;
}
