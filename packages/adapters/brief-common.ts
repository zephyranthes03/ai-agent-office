import { cleanBriefText, cleanHeadline } from "@agent-office/core";
import { sha256 } from "./sha256.ts";

export type TranscriptBrief = { id: string; at: string | null; text: string; headline: string | null };

/** Keep only the first four non-empty lines. A stable id lets dismissal survive subsequent scans
 * of the same message, without exposing the source's raw message id on the wire. */
export function assistantBrief(body: string, timestamp: unknown, messageId: unknown, question = false): TranscriptBrief | null {
  const lines: string[] = [];
  for (const raw of body.split("\n")) {
    const line = cleanBriefText(raw.trim(), 280, 1).trim();
    if (line) lines.push(line);
    if (lines.length === 4) break;
  }
  const first = lines[0];
  if (!first) return null;
  const text = cleanBriefText(lines.join("\n"), 280, 4).trimEnd();
  const headline = question || (lines.length > 1 && Array.from(first).length <= 80) ? cleanHeadline(first) : null;
  const at = typeof timestamp === "string" && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(timestamp) && Number.isFinite(Date.parse(timestamp)) ? timestamp : null;
  const id = sha256(JSON.stringify([typeof messageId === "string" ? messageId : null, at, text]));
  return { id, at, headline, text };
}
