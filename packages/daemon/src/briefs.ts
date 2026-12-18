// Explicit reports live in SQLite. A transcript excerpt and its dismissal live only
// in this process and never enter a reducer input, snapshot, history row or spool.
import { basename } from "node:path";
import { claudeTranscriptBrief, codexRolloutBrief } from "@agent-office/adapters";
import type { TranscriptBrief } from "@agent-office/adapters";
import type { SessionBrief, Snapshot } from "@agent-office/core";
import { ExplicitBriefs } from "./brief-store.ts";
import { claudeTranscripts, codexRollouts, readTail, SESSION_FILE_ID, TAIL_BYTES } from "./log-files.ts";
import type { AgentHomes, FoundFile } from "./log-files.ts";
import type { Store } from "./store.ts";

export type BriefReader = (claude: string[], codex: string[]) => Map<string, TranscriptBrief>;

/** Select the top-level file by exact id before opening it. In particular, a short
 * thread id must never match the last component of another thread's UUID. */
export function localBriefReader(homes: AgentHomes, log: (line: string) => void): BriefReader {
  return (claude, codex) => {
    const found = new Map<string, { src: FoundFile; parse: typeof claudeTranscriptBrief }>();
    const unlisted = (code: string) => log('brief_folder_unreadable ' + code);
    const pick = (id: string, src: FoundFile, parse: typeof claudeTranscriptBrief) => {
      const prior = found.get(id);
      if (!prior || src.mtimeMs > prior.src.mtimeMs) found.set(id, { src, parse });
    };
    const wanted = new Set(claude.filter((id) => SESSION_FILE_ID.test(id)));
    if (wanted.size) {
      for (const src of claudeTranscripts(homes.claude, wanted, unlisted, { includeSubagents: false })) {
        pick(basename(src.file, ".jsonl"), src, claudeTranscriptBrief);
      }
    }
    const threads = new Set(codex.filter((id) => SESSION_FILE_ID.test(id)));
    if (threads.size) {
      for (const src of codexRollouts(homes.codex, unlisted)) {
        const id = basename(src.file, ".jsonl").replace(/^rollout-(?:\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d-)?/, "");
        if (threads.has(id)) pick(id, src, codexRolloutBrief);
      }
    }
    const out = new Map<string, TranscriptBrief>();
    for (const [id, { src, parse }] of found) {
      try {
        const brief = parse(readTail(src.file, TAIL_BYTES).text);
        if (brief) out.set(id, brief);
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code;
        if (!code) throw error;
        log("brief_read_failed " + code);
      }
    }
    return out;
  };
}

export function eligible(snapshot: Snapshot): boolean {
  return snapshot.lifecycle === "active" && snapshot.parent === null && ["waiting_user", "done", "idle"].includes(snapshot.state);
}

export class SessionBriefs {
  readonly explicit: ExplicitBriefs;
  private readonly local = new Map<string, SessionBrief>();
  private readonly dismissed = new Map<string, string>();

  constructor(store: Store) {
    this.explicit = new ExplicitBriefs(store.db);
  }

  list(snapshot: Snapshot, enabled: boolean): SessionBrief[] {
    const explicit = this.explicit.list(snapshot.session);
    const local = enabled && eligible(snapshot) ? this.local.get(snapshot.session) : undefined;
    if (!local || explicit.length >= 8 || explicit.some((b) => b.id === local.id || b.text === local.text)) return explicit;
    return [...explicit, local];
  }

  replace(found: Map<string, TranscriptBrief>, now: number): Set<string> {
    const changed = new Set<string>();
    for (const [session, previous] of this.local) {
      if (found.get(session)?.id === previous.id) continue;
      this.local.delete(session);
      changed.add(session);
    }
    for (const [session, brief] of found) {
      if (this.dismissed.get(session) === brief.id || this.local.has(session)) continue;
      this.dismissed.delete(session);
      const { id, headline, text, at } = brief;
      this.local.set(session, { id, headline, text, at: new Date(at ?? now).toISOString(), source: "transcript" });
      changed.add(session);
    }
    return changed;
  }

  dismiss(session: string, id?: string): void {
    this.explicit.dismiss(session, id);
    const current = this.local.get(session);
    if (current && (id === undefined || current.id === id)) {
      this.dismissed.set(session, current.id);
      this.local.delete(session);
    }
  }

  forget(session: string): void {
    this.explicit.invalidate(session);
    this.local.delete(session);
    this.dismissed.delete(session);
  }
}
