// The daemon's folder (`~/.agent-office`, or AGENT_OFFICE_HOME) and the private files in it.
// Folders are 0700 and files 0600; on POSIX the daemon refuses to start with unsafe storage or
// credentials. Windows has no such modes (its ACLs keep the profile
// private), so the check is skipped there.
import { isUtf8 } from "node:buffer";
import { randomBytes } from "node:crypto";
import { closeSync, constants, fchmodSync, fstatSync, fsyncSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, renameSync, rmSync, writeFileSync } from "node:fs";
import type { Stats } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";

export type Paths = {
  home: string;
  token: string;
  daemonJson: string;
  config: string;
  db: string;
  spool: string;
  logs: string;
  /** The hook launcher's folder; agents' hook settings name a program in it. */
  bin: string;
};

export function officeHome(env: NodeJS.ProcessEnv = process.env): string {
  return env["AGENT_OFFICE_HOME"] || join(homedir(), ".agent-office");
}

export function pathsFor(home: string): Paths {
  return {
    home,
    token: join(home, "token"),
    daemonJson: join(home, "daemon.json"),
    config: join(home, "config.json"),
    db: join(home, "agent-office.sqlite"),
    spool: join(home, "spool"),
    logs: join(home, "logs"),
    bin: join(home, "bin"),
  };
}

function privateProblem(path: string, stat: Stats, directory = false): string | null {
  if (stat.isSymbolicLink()) return `refusing symbolic link at ${path}`;
  if (directory ? !stat.isDirectory() : !stat.isFile()) return `expected a private ${directory ? "directory" : "regular file"} at ${path}`;
  if (process.getuid !== undefined && stat.uid !== process.getuid()) return `private path ${path} belongs to another user`;
  if ((stat.mode & 0o077) !== 0) return `${path} can be read by other users (mode ${(stat.mode & 0o777).toString(8)}); run: chmod ${directory ? "700" : "600"} "${path}"`;
  return null;
}

/** Stop at the home itself if it is unsafe. Even listing backups through a link would follow it. */
export function databasePrivacyProblems(file: string, platform: string = process.platform): string[] {
  if (platform === "win32") return [];
  const home = dirname(resolve(file));
  const stat = lstatSync(home, { throwIfNoEntry: false });
  if (!stat) return [];
  const problem = privateProblem(home, stat, true);
  if (problem) return [problem];
  const backups = readdirSync(home).filter((name) => name.startsWith(`${basename(file)}.bak-`));
  const files = [file, `${file}-wal`, `${file}-shm`, `${file}-journal`, ...backups.map((name) => join(home, name))];
  return files.flatMap((path) => {
    const entry = lstatSync(path, { throwIfNoEntry: false });
    const issue = entry && privateProblem(path, entry);
    return issue ? [issue] : [];
  });
}

/** Problems with the private files; empty when they are private (always empty on Windows). */
export function privacyProblems(paths: Paths, platform: string = process.platform): string[] {
  if (platform === "win32") return [];
  const home = resolve(paths.home);
  const stat = lstatSync(home, { throwIfNoEntry: false });
  if (!stat) return [];
  const problem = privateProblem(home, stat, true);
  if (problem) return [problem];
  const problems = databasePrivacyProblems(paths.db, platform);
  for (const path of [paths.token, paths.spool, paths.logs]) {
    const entry = lstatSync(path, { throwIfNoEntry: false });
    const issue = entry && privateProblem(path, entry, path !== paths.token);
    if (issue) problems.push(issue);
  }
  return problems;
}

export function prepareFolders(paths: Paths): void {
  const problems = privacyProblems(paths);
  if (problems.length > 0) throw new Error(`refusing to start: ${problems.join("; ")}`);
  for (const dir of [paths.home, paths.spool, paths.logs]) {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    if (process.platform !== "win32") {
      const problem = privateProblem(resolve(dir), lstatSync(resolve(dir)), true);
      if (problem) throw new Error(`refusing to start: ${problem}`);
    }
  }
}

const SAFE_OPEN = (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0);
export const TEXT_MAX = 64 * 1024;

export function readAt(fd: number, start: number, length: number): Buffer {
  const buffer = Buffer.alloc(length);
  let read = 0;
  while (read < length) {
    const n = readSync(fd, buffer, read, length - read, start + read);
    if (n === 0) break;
    read += n;
  }
  return buffer.subarray(0, read);
}

/** Match the hook's bounded UTF-8 reads (cli/src/transport.ts). A regular config may be 0644. */
export function readSmallText(file: string): string | { problem: string } {
  const path = resolve(file);
  try {
    if (!lstatSync(dirname(path)).isDirectory()) return { problem: "EUNSAFE" };
    const entry = lstatSync(path, { bigint: true });
    if (!entry.isFile()) return { problem: "EUNSAFE" };
    const fd = openSync(path, constants.O_RDONLY | SAFE_OPEN);
    try {
      const stat = fstatSync(fd, { bigint: true });
      if (!stat.isFile() || stat.dev !== entry.dev || stat.ino !== entry.ino || stat.uid !== entry.uid || stat.mode !== entry.mode) return { problem: "EUNSAFE" };
      if (stat.size > TEXT_MAX) return { problem: "EFBIG" };
      const bytes = readAt(fd, 0, TEXT_MAX + 1); // Detect growth after fstat without reading to EOF.
      if (bytes.length > TEXT_MAX) return { problem: "EFBIG" };
      return isUtf8(bytes) ? bytes.toString("utf8") : { problem: "EILSEQ" };
    } finally {
      closeSync(fd);
    }
  } catch (error) {
    const { code, errno } = error as NodeJS.ErrnoException;
    if (!code || typeof errno !== "number") throw error;
    return { problem: code };
  }
}

function verifyPrivateFile(path: string, fd: number): Stats {
  const stat = fstatSync(fd);
  if (!stat.isFile()) throw new Error(`expected a regular file at ${path}`);
  if (process.platform === "win32") return stat;
  const problem = privateProblem(path, stat);
  if (problem) throw new Error(problem);
  return stat;
}

/** Create exclusively, or read the existing token through the same descriptor we checked. */
export function ensureToken(path: string): string {
  let fd: number;
  let created = false;
  try {
    fd = openSync(path, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | SAFE_OPEN, 0o600);
    created = true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    fd = openSync(path, constants.O_RDONLY | SAFE_OPEN);
  }
  try {
    verifyPrivateFile(path, fd);
    if (created) {
      const token = randomBytes(32).toString("hex");
      writeFileSync(fd, `${token}\n`);
      return token;
    }
    const token = readFileSync(fd, "utf8").trim();
    if (!/^[0-9a-f]{64}$/.test(token)) throw new Error(`the token file ${path} is not 64 hex characters; delete it to create a new one`);
    return token;
  } finally {
    closeSync(fd);
  }
}

/** Creates an empty file with mode 0600 if it does not exist (SQLite would create it with the umask's mode). */
export function touchPrivate(path: string): void {
  const fd = openSync(path, constants.O_WRONLY | constants.O_CREAT | SAFE_OPEN, 0o600);
  try {
    verifyPrivateFile(path, fd);
  } finally {
    closeSync(fd);
  }
}

/**
 * Writes through a temporary file in the same folder, flushed to disk before a rename, so readers
 * never see half a file and a crash leaves the old one. The file gets `mode` whatever the umask.
 * The temporary name is random and created exclusively, so a link planted there is never followed.
 */
export function writeAtomic(path: string, text: string, mode = 0o600): void {
  const tmp = `${path}.${randomBytes(6).toString("hex")}.tmp`;
  const fd = openSync(tmp, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | (constants.O_NOFOLLOW ?? 0), mode);
  try {
    try {
      writeFileSync(fd, text);
      fchmodSync(fd, mode);
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    renameSync(tmp, path);
  } catch (error) {
    rmSync(tmp, { force: true });
    throw error;
  }
}

const LOG_MAX = 1024 * 1024;

/** Check both names before rotation, including a dangling link at the destination. */
function logEntry(path: string): Stats | undefined {
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (!stat) return undefined;
  if (!stat.isFile() || stat.nlink !== 1) throw new Error(`expected an unshared regular file at ${path}`);
  if (process.platform !== "win32") {
    const problem = privateProblem(path, stat);
    if (problem) throw new Error(problem);
  }
  return stat;
}

/** A secondary log failure must not interrupt error recovery. Keep paths and messages off stderr. */
export function logFailure(log: (line: string) => void, operation: string, error: unknown): void {
  try {
    const name = error instanceof Error ? error.name : "Error";
    const code = (error as NodeJS.ErrnoException | null)?.code;
    log(`${operation}_failed ${name} ${code ?? ""}`.trim());
  } catch {
    console.warn(`agent-office: could not write daemon.log while reporting ${operation} failure`);
  }
}

/** Daemon diagnostics (never hook content), 1 MiB with one rotation. */
export function createLog(paths: Paths): (line: string) => void {
  const file = join(paths.logs, "daemon.log");
  const flags = constants.O_WRONLY | constants.O_APPEND | constants.O_CREAT | SAFE_OPEN;
  return (line) => {
    for (let rotated = false; ; rotated = true) {
      if (process.platform !== "win32") {
        for (const dir of [resolve(paths.home), paths.logs]) {
          const problem = privateProblem(dir, lstatSync(dir), true);
          if (problem) throw new Error(problem);
        }
      }
      logEntry(file);
      const fd = openSync(file, flags, 0o600);
      try {
        const stat = verifyPrivateFile(file, fd);
        if (stat.nlink !== 1) throw new Error(`expected an unshared regular file at ${file}`);
        if (rotated || stat.size < LOG_MAX) {
          writeFileSync(fd, `${new Date().toISOString()} ${line}\n`);
          return;
        }
        const previous = `${file}.1`;
        logEntry(previous);
        const source = logEntry(file);
        if (!source || source.dev !== stat.dev || source.ino !== stat.ino) throw new Error(`${file} changed during rotation`);
        renameSync(file, previous);
      } finally {
        closeSync(fd);
      }
    }
  };
}
