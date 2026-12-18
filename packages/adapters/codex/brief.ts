import { assistantBrief } from "../brief-common.ts";
import type { TranscriptBrief } from "../brief-common.ts";
import { isObject, newestJsonlObjects } from "../jsonl.ts";

/** Codex can record an assistant answer as an event or an output message. Do not combine copies. */
export function codexRolloutBrief(content: string): TranscriptBrief | null {
  for (const row of newestJsonlObjects(content, '"type"')) {
    const payload = row.payload;
    if (!isObject(payload)) continue;
    if (row.type === "event_msg") {
      if (payload.type === "user_message" || payload.type === "task_started") return null;
      if (payload.type === "agent_message" && typeof payload.message === "string") return assistantBrief(payload.message, row.timestamp, payload.id);
    }
    if (row.type !== "response_item") continue;
    if (payload.role === "user") return null;
    if (payload.role !== "assistant" || !Array.isArray(payload.content)) continue;
    const text: string[] = [];
    for (const block of payload.content) {
      if (isObject(block) && (block.type === "output_text" || block.type === "text") && typeof block.text === "string") text.push(block.text);
    }
    return assistantBrief(text.join("\n"), row.timestamp, payload.id);
  }
  return null;
}
