// The hook program: stdin → envelope → POST to the local daemon, or the spool when that fails.
// Budget: 1000 ms to verify the daemon and POST (500 ms after SessionEnd/Interrupt, which are
// spooled first), and everything given up 1800 ms after the process started, before the 2 s hard
// limit of the bin shim, however long this module took to load.
// Only the envelope leaves this process, and only to a listener that proved it knows the token.
// Errors are logged by code, never with input.
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { DETAIL_LEVELS } from "@agent-office/core/detail";
import { buildEnvelope, FINAL_EVENTS } from "@agent-office/core/hook-envelope";
import type { DetailLevel, HookEnvelope } from "@agent-office/core/hook-envelope";
import { appendCapped, deliverFresh, findDaemon, officeHome, readPrivateOrRegularText, spoolLine } from "./transport.ts";

const STARTED_AT = new Date().toISOString();
const STDIN_MAX = 16 * 1024 * 1024;
const STDIN_IDLE_MS = 50;
const LOG_MAX = 1024 * 1024;
const POST_MS = 1000;
const FINAL_POST_MS = 500;
const GIVE_UP_MS = 1800;
const AGENT_ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
const LEVELS = new Set<string>(DETAIL_LEVELS);

type Failure = { problem: string };

function errorCode(error: unknown): string {
  const code = (error as NodeJS.ErrnoException | null)?.code;
  return typeof code === "string" && /^[A-Z0-9_]{1,64}$/.test(code) ? code : "ERROR";
}

/** A failed log has no other safe output channel. Never ask the shim to reopen that path. */
function log(home: string, code: string): Failure | undefined {
  try {
    appendCapped(join(home, "logs", "hook.log"), `${new Date().toISOString()} ${code}\n`, LOG_MAX);
  } catch (error) {
    return { problem: `log_failed ${errorCode(error)}` };
  }
}

/**
 * A missing file or absent privacy.detail_level uses the default, `target`.
 * An unreadable config, invalid JSON or an unknown level falls back to `tool`
 * (docs/data-access.md §1).
 */
export function readDetailLevel(home: string): DetailLevel {
  const text = readPrivateOrRegularText(join(home, "config.json"));
  if (typeof text !== "string") return text.problem === "ENOENT" ? "target" : "tool";
  let config: unknown;
  try {
    config = JSON.parse(text);
  } catch (error) {
    if (error instanceof SyntaxError) return "tool";
    throw error;
  }
  const level = (config as { privacy?: { detail_level?: unknown } } | null)?.privacy?.detail_level;
  if (level === undefined) return "target";
  return typeof level === "string" && LEVELS.has(level) ? (level as DetailLevel) : "tool";
}

/**
 * Reads stdin without blocking the event loop. Resolves with the parsed object at the end of
 * input, or, if the agent keeps the pipe open, once no data has come for a short while and the
 * bytes so far form JSON. Invalid JSON and input past the size cap resolve with a problem code.
 */
function readStdin(): Promise<{ value: unknown } | { problem: string }> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    let size = 0;
    let done = false;
    let idle: NodeJS.Timeout | null = null;
    const finish = (result: { value: unknown } | { problem: string }) => {
      if (done) return;
      done = true;
      if (idle) clearTimeout(idle);
      process.stdin.pause();
      resolve(result);
    };
    const tryParse = (final: boolean) => {
      const text = Buffer.concat(chunks).toString("utf8");
      if (!final && !text.trimEnd().endsWith("}")) return;
      try {
        finish({ value: JSON.parse(text) });
      } catch (error) {
        if (!(error instanceof SyntaxError)) throw error;
        // The parser's message quotes the input, so only the error type is kept.
        if (final) finish({ problem: "stdin_invalid_json" });
      }
    };
    process.stdin.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > STDIN_MAX) return finish({ problem: "stdin_too_large" });
      chunks.push(chunk);
      if (idle) clearTimeout(idle);
      idle = setTimeout(() => tryParse(false), STDIN_IDLE_MS);
      idle.unref();
    });
    process.stdin.on("end", () => tryParse(true));
    process.stdin.on("error", (error: NodeJS.ErrnoException) => finish({ problem: `stdin_${error.code ?? "error"}` }));
  });
}

function spool(home: string, envelope: HookEnvelope, first = false): Failure | undefined {
  try {
    spoolLine(home, envelope.agent, envelope);
  } catch (error) {
    const problem = `${first ? "prespool_failed" : "spool_failed"} ${errorCode(error)}`;
    return log(home, problem) ?? { problem };
  }
}

/** One hook call. Never throws for expected failures; the bin shim turns anything else into exit 0. */
export async function runHook(agent: string | undefined): Promise<void | Failure> {
  const home = officeHome();
  // `events` is the spool name of `agent-office emit`, never an agent's.
  if (agent === undefined || !AGENT_ID.test(agent) || agent === "events") return log(home, "agent_invalid");
  let envelope: HookEnvelope | null = null;
  let spooled = false;
  // Counted from the process's start (performance.now()), like the shim's watchdog, which spools nothing.
  const giveUp = setTimeout(() => {
    if (envelope && !spooled) spool(home, envelope);
    log(home, "gave_up");
    process.exit(0);
  }, Math.max(0, GIVE_UP_MS - performance.now()));
  giveUp.unref();

  const input = await readStdin();
  if ("problem" in input) return log(home, input.problem);
  envelope = buildEnvelope({
    stdin: input.value,
    agent,
    env: process.env,
    proc: { ppid: process.ppid, pid: process.pid, uid: typeof process.getuid === "function" ? process.getuid() : null, platform: process.platform },
    detailLevel: readDetailLevel(home),
    hookId: randomUUID(),
    observedAt: STARTED_AT,
  });
  if (envelope === null) return log(home, "event_unusable");

  const final = FINAL_EVENTS.has(envelope.event.hook_event_name);
  // Still try to deliver it: a full disk must not cost the event when the daemon is up.
  if (final) spooled = spool(home, envelope, true) === undefined;
  const daemon = findDaemon(home);
  if ("problem" in daemon) {
    const failure = spooled ? undefined : spool(home, envelope);
    if (daemon.problem !== "daemon_down") return log(home, daemon.problem) ?? failure;
    return failure;
  }
  const body = JSON.stringify(envelope);
  const deadline = Date.now() + (final ? FINAL_POST_MS : POST_MS);
  const result = await deliverFresh(home, daemon, `/v1/hook/${agent}`, body, deadline);
  if ("status" in result && result.status === 202) return;
  if ("status" in result && [400, 401, 413].includes(result.status)) return log(home, `rejected ${result.status}`);
  const failure = spooled ? undefined : spool(home, envelope);
  return log(home, "problem" in result ? result.problem : `status ${result.status}`) ?? failure;
}
