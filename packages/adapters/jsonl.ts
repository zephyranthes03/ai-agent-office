export const isObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);

/** Scan a transcript tail newest first, parsing only candidate lines and skipping incomplete JSON. */
export function* newestJsonlObjects(content: string, needle: string): Generator<Record<string, unknown>> {
  const lines = content.split("\n");
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i]!;
    if (!line.includes(needle)) continue;
    let value: unknown;
    try {
      value = JSON.parse(line);
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
      continue;
    }
    if (isObject(value)) yield value;
  }
}
