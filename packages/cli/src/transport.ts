// How the hook program and `agent-office emit` reach the local daemon: find it through daemon.json,
// make the listener prove it holds the token before anything is sent, POST, and fall back to the
// spool folder, which the daemon drains on start and every 30 s. Node built-ins and core's
// hook-envelope only, because the hook loads this on every agent event.
import { isUtf8 } from "node:buffer";
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { closeSync, constants, fstatSync, lstatSync, mkdirSync, openSync, readSync, renameSync, writeFileSync } from "node:fs";
import type { BigIntStats } from "node:fs";
import { Agent, request } from "node:http";
import type { Socket } from "node:net";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { DAEMON_PROOF_PREFIX } from "@agent-office/core/hook-envelope";

const SPOOL_MAX = 5 * 1024 * 1024;

export function officeHome(env: NodeJS.ProcessEnv = process.env): string {
  return env["AGENT_OFFICE_HOME"] || join(homedir(), ".agent-office");
}

function requirePrivate(stat: BigIntStats, kind: "file" | "directory"): void {
  const uid = process.getuid?.();
  const expectedType = kind === "file" ? stat.isFile() : stat.isDirectory();
  const shared = process.platform !== "win32" && (stat.mode & 0o077n) !== 0n;
  if (!expectedType || shared || (uid !== undefined && stat.uid !== BigInt(uid))) {
    throw Object.assign(new Error(`unsafe hook ${kind}`), { code: "EUNSAFE" });
  }
}

export function ensureDir(dir: string): void {
  const path = resolve(dir);
  const stat = lstatSync(path, { bigint: true, throwIfNoEntry: false });
  if (!stat) mkdirSync(path, { recursive: true, mode: 0o700 });
  requirePrivate(stat ?? lstatSync(path, { bigint: true }), "directory");
}

const SAFE_OPEN = (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0);
const APPEND = constants.O_WRONLY | constants.O_APPEND | constants.O_CREAT | SAFE_OPEN;
const TEXT_MAX = 64 * 1024;

export function sameFile(a: BigIntStats | undefined, b: BigIntStats | undefined): boolean {
  if (a === undefined || b === undefined) return a === b;
  return a.dev === b.dev && a.ino === b.ino && a.uid === b.uid && a.mode === b.mode;
}

type ReadChecks = { requirePrivateDir?: boolean; requirePrivateFile?: boolean; expected?: BigIntStats; maxBytes?: number };

/** Small local files only. Keep absence distinct from unsafe or unreadable input, and never
 * let a FIFO block the hook's watchdog. Read one extra byte to catch growth after fstat. */
export function readPrivateOrRegularText(file: string, checks: ReadChecks = {}): string | { problem: string } {
  const path = resolve(file);
  const max = checks.maxBytes ?? TEXT_MAX;
  try {
    const dir = lstatSync(dirname(path), { bigint: true });
    if (!dir.isDirectory()) return { problem: "EUNSAFE" };
    if (checks.requirePrivateDir) requirePrivate(dir, "directory");
    const entry = lstatSync(path, { bigint: true });
    if (!entry.isFile() || (checks.expected && !sameFile(checks.expected, entry))) return { problem: "EUNSAFE" };
    const fd = openSync(path, constants.O_RDONLY | SAFE_OPEN);
    try {
      const stat = fstatSync(fd, { bigint: true });
      if (!stat.isFile() || !sameFile(entry, stat)) return { problem: "EUNSAFE" };
      if (checks.requirePrivateFile) requirePrivate(stat, "file");
      if (stat.size > max) return { problem: "EFBIG" };
      const bytes = Buffer.alloc(max + 1);
      let length = 0;
      while (length < bytes.length) {
        const count = readSync(fd, bytes, length, bytes.length - length, length);
        if (count === 0) break;
        length += count;
      }
      if (length > max) return { problem: "EFBIG" };
      const data = bytes.subarray(0, length);
      return isUtf8(data) ? data.toString("utf8") : { problem: "EILSEQ" };
    } finally {
      closeSync(fd);
    }
  } catch (error) {
    const { code, errno } = error as NodeJS.ErrnoException;
    if (!code || (code !== "EUNSAFE" && typeof errno !== "number")) throw error;
    return { problem: code };
  }
}

/** Do not replace an unsafe .1 or rotate a different writer's newly created file. */
function rotate(file: string, opened: BigIntStats): void {
  const previous = `${file}.1`;
  const dest = lstatSync(previous, { bigint: true, throwIfNoEntry: false });
  if (dest) requirePrivate(dest, "file");
  const source = lstatSync(file, { bigint: true, throwIfNoEntry: false });
  if (!source || source.dev !== opened.dev || source.ino !== opened.ino) return;
  requirePrivate(source, "file");
  try {
    renameSync(file, previous);
  } catch (error) {
    // Another hook or the daemon can move the same file between lstat and rename.
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
}

/** Appends one line, moving the file to `<file>.1` first once it has reached `max` bytes. */
export function appendCapped(path: string, line: string, max: number): void {
  const file = resolve(path);
  const dir = dirname(file);
  for (let rotated = false; ; rotated = true) {
    ensureDir(dirname(dir));
    ensureDir(dir);
    // Also reject existing links on platforms without O_NOFOLLOW.
    const entry = lstatSync(file, { bigint: true, throwIfNoEntry: false });
    if (entry) requirePrivate(entry, "file");
    const fd = openSync(file, APPEND, 0o600);
    try {
      const stat = fstatSync(fd, { bigint: true });
      requirePrivate(stat, "file");
      if (rotated || stat.size < max) {
        writeFileSync(fd, line);
        return;
      }
      rotate(file, stat);
    } finally {
      closeSync(fd);
    }
  }
}

/** One JSON line in `spool/<name>.jsonl`: hook envelopes under their agent's name, emitted events under `events`. */
export function spoolLine(home: string, name: string, value: unknown): void {
  appendCapped(join(home, "spool", `${name}.jsonl`), `${JSON.stringify(value)}\n`, SPOOL_MAX);
}

export type Daemon = { port: number; token: string };

const isObject = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === "object" && !Array.isArray(value);

/** The daemon named by `daemon.json`, if that process is alive and the token file exists. */
export function findDaemon(home: string): Daemon | { problem: string } {
  const unreadable = (code: string) => ({ problem: code === "ENOENT" ? "daemon_down" : `daemon_unreadable ${code}` });
  const json = readPrivateOrRegularText(join(home, "daemon.json"), { requirePrivateDir: true });
  if (typeof json !== "string") return unreadable(json.problem);
  let info: unknown;
  try {
    info = JSON.parse(json);
  } catch (error) {
    if (error instanceof SyntaxError) return unreadable("SyntaxError");
    throw error;
  }
  if (!isObject(info)) return { problem: "daemon_info_invalid" };
  const { port, pid } = info;
  if (typeof port !== "number" || !Number.isInteger(port) || port < 1 || port > 65535 ||
      typeof pid !== "number" || !Number.isSafeInteger(pid) || pid <= 0 || pid > 0x7fffffff) return { problem: "daemon_info_invalid" };
  const text = readPrivateOrRegularText(join(home, "token"), { requirePrivateDir: true, requirePrivateFile: true });
  if (typeof text !== "string") return unreadable(text.problem);
  const token = text.trim();
  if (!/^[!-~]+$/.test(token)) return { problem: "daemon_info_invalid" };
  try {
    // Signal 0 only checks that the process exists; the proof below checks that it is the daemon.
    process.kill(pid, 0);
  } catch (error) {
    return { problem: `daemon_gone ${(error as NodeJS.ErrnoException).code ?? "Error"}` };
  }
  return { port, token };
}

export type Reply = { status: number; body: string } | { problem: string };

/** The hook's replies are a few bytes; a diagnostic read (the sessions list) can be larger. */
const REPLY_MAX = 4096;
const QUERY_REPLY_MAX = 1024 * 1024;

type WireReply = { status: number; body: string; socket: Socket } | { problem: string };

function send(agent: Agent, daemon: Daemon, path: string, body: string | null, deadline: number, verified?: Socket): Promise<WireReply> {
  const maxReply = verified && (body === null || path === "/v1/mcp") ? QUERY_REPLY_MAX : REPLY_MAX;
  return new Promise((resolve) => {
    const req = request({ host: "127.0.0.1", port: daemon.port, method: body === null ? "GET" : "POST", path, agent });
    const fail = (problem: string) => {
      clearTimeout(timer);
      req.destroy();
      resolve({ problem });
    };
    const timer = setTimeout(() => fail("post_timeout"), Math.max(0, deadline - Date.now()));
    const failed = (error: NodeJS.ErrnoException) => fail(`post_${error.code ?? "error"}`);
    req.on("error", failed);
    req.once("socket", (socket: Socket) => {
      // A keep-alive agent can reconnect. Do not queue headers or body before assignment.
      if (req.destroyed || Date.now() >= deadline) return fail("post_timeout");
      if (verified) {
        if (socket !== verified || socket.destroyed || !socket.readable || !socket.writable) return fail("daemon_unverified");
        req.setHeader("authorization", `Bearer ${daemon.token}`);
        if (body !== null) {
          req.setHeader("content-type", "application/json");
          req.setHeader("content-length", Buffer.byteLength(body));
        }
      }
      req.end(body ?? undefined);
    });
    req.on("response", (res) => {
      // A response's socket can be cleared as it returns to the agent at end.
      const socket = res.socket;
      res.on("error", failed);
      const parts: Buffer[] = [];
      let size = 0;
      res.on("data", (chunk: Buffer) => {
        size += chunk.length;
        if (size <= maxReply) {
          parts.push(chunk);
          return;
        }
        // Never a cut reply: a caller would read half a JSON document as the whole answer.
        fail("reply_too_large");
      });
      res.on("end", () => {
        clearTimeout(timer);
        resolve({ status: res.statusCode ?? 0, body: Buffer.concat(parts).toString("utf8"), socket });
      });
    });
  });
}

function validProof(daemon: Daemon, challenge: string, body: string): boolean {
  let health: unknown;
  try {
    health = JSON.parse(body);
  } catch (error) {
    if (error instanceof SyntaxError) return false;
    throw error;
  }
  if (!isObject(health)) return false;
  const proof = health["proof"];
  const expected = createHmac("sha256", daemon.token).update(`${DAEMON_PROOF_PREFIX}${daemon.port}\n${challenge}`).digest();
  const given = typeof proof === "string" && /^[0-9a-f]{64}$/.test(proof) ? Buffer.from(proof, "hex") : null;
  return given !== null && timingSafeEqual(given, expected);
}

/** Each proof authorises exactly one request on the same connection, including on a 401 retry. */
async function authenticated(daemon: Daemon, path: string, body: string | null, deadline: number): Promise<Reply> {
  const agent = new Agent({ keepAlive: true, maxSockets: 1 });
  let socket: Socket | undefined;
  try {
    const challenge = randomBytes(16).toString("hex");
    const health = await send(agent, daemon, `/v1/health?challenge=${challenge}`, null, deadline);
    if ("problem" in health) return health;
    socket = health.socket;
    if (health.status !== 200 || !validProof(daemon, challenge, health.body) || !socket || socket.destroyed) return { problem: "daemon_unverified" };
    const result = await send(agent, daemon, path, body, deadline, socket);
    return "problem" in result ? result : { status: result.status, body: result.body };
  } finally {
    socket?.destroy();
    agent.destroy();
  }
}

/** POSTs `body` to `path` (under /v1) after the daemon proved itself, within `deadline`. */
export async function deliver(daemon: Daemon, path: string, body: string, deadline: number): Promise<Reply> {
  return authenticated(daemon, path, body, deadline);
}

/**
 * `deliver`, and once more with the token read again when the daemon answers 401: it may have
 * written a new token since `daemon` was read.
 */
export async function deliverFresh(home: string, daemon: Daemon, path: string, body: string, deadline: number): Promise<Reply> {
  const result = await deliver(daemon, path, body, deadline);
  if (!("status" in result) || result.status !== 401) return result;
  const again = findDaemon(home);
  return "problem" in again ? result : deliver(again, path, body, deadline);
}

/** GETs `path` with the token after the daemon proved itself (diagnostics; the hook never reads). */
export async function query(daemon: Daemon, path: string, deadline: number): Promise<Reply> {
  return authenticated(daemon, path, null, deadline);
}
