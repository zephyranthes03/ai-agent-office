#!/usr/bin/env node
// agent-office-hook <agent>: run by Claude Code or Codex on every hook event, with the event as
// JSON on stdin. Whatever happens it exits 0 within 2 s and writes nothing to stdout or stderr, so
// it can never block, fail or talk to the agent. This file stays plain JavaScript: it installs the
// guards before the TypeScript part is loaded, so even a failed import ends quietly.
import { closeSync, constants, fstatSync, lstatSync, mkdirSync, openSync, writeSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

const HARD_LIMIT_MS = 2000;
const APPEND = constants.O_WRONLY | constants.O_APPEND | constants.O_CREAT | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0);

/**
 * Last-resort log line (error code only, never input). Returns false when even that fails (a
 * read-only home, a full disk): the hook has no other channel and must still exit 0.
 */
function note(code) {
  try {
    const home = resolve(process.env.AGENT_OFFICE_HOME || join(homedir(), ".agent-office"));
    const logs = join(home, "logs");
    const uid = process.getuid?.();
    const isPrivate = (stat) => uid === undefined || (stat.uid === uid && (stat.mode & 0o077) === 0);
    for (const dir of [home, logs]) {
      let stat = lstatSync(dir, { throwIfNoEntry: false });
      if (!stat) {
        mkdirSync(dir, { recursive: true, mode: 0o700 });
        stat = lstatSync(dir);
      }
      if (!stat.isDirectory() || !isPrivate(stat)) return false;
    }
    const file = join(logs, "hook.log");
    // Reject existing links and special files even where the open flags are unavailable.
    const entry = lstatSync(file, { throwIfNoEntry: false });
    if (entry && (!entry.isFile() || !isPrivate(entry))) return false;
    const fd = openSync(file, APPEND, 0o600);
    try {
      const stat = fstatSync(fd);
      if (!stat.isFile() || !isPrivate(stat)) return false;
      writeSync(fd, `${new Date().toISOString()} ${code}\n`);
      return true;
    } finally {
      closeSync(fd);
    }
  } catch {
    return false;
  }
}

process.removeAllListeners("warning");
process.on("uncaughtException", (error) => {
  note(`uncaught ${error?.name ?? "Error"} ${error?.code ?? ""}`.trim());
  process.exit(0);
});
process.on("unhandledRejection", (error) => {
  note(`unhandled ${error?.name ?? "Error"} ${error?.code ?? ""}`.trim());
  process.exit(0);
});
setTimeout(() => {
  note("watchdog");
  process.exit(0);
}, HARD_LIMIT_MS).unref();

try {
  const { runHook } = await import("../src/hook.ts");
  await runHook(process.argv[2]);
} catch (error) {
  note(`failed ${error?.name ?? "Error"} ${error?.code ?? ""}`.trim());
}
process.exit(0);
