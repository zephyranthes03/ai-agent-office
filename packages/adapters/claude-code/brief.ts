import { assistantBrief } from "../brief-common.ts";
import type { TranscriptBrief } from "../brief-common.ts";
import { isObject, newestJsonlObjects } from "../jsonl.ts";

/** The newest Claude response, never a previous answer if another prompt or tool result followed. */
export function claudeTranscriptBrief(content: string): TranscriptBrief | null {
  for (const row of newestJsonlObjects(content, '"type"')) {
    if (row.type === "user") return null;
    if (row.type !== "assistant") continue;
    if (!isObject(row.message)) return null;
    const id = row.uuid ?? row.message.id;
    const blocks = row.message.content;
    if (typeof blocks === "string") return assistantBrief(blocks, row.timestamp, id);
    if (!Array.isArray(blocks)) return null;

    const text: string[] = [];
    const questions: string[] = [];
    for (const block of blocks) {
      if (!isObject(block)) continue;
      if (block.type === "text" && typeof block.text === "string") text.push(block.text);
      if (block.type !== "tool_use" || block.name !== "AskUserQuestion" || !isObject(block.input) || !Array.isArray(block.input.questions)) continue;
      for (const item of block.input.questions) {
        if (isObject(item) && typeof item.question === "string") questions.push(item.question);
      }
    }
    return assistantBrief(questions.join("\n"), row.timestamp, id, true) ?? assistantBrief(text.join("\n"), row.timestamp, id);
  }
  return null;
}
