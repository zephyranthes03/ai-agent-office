// Stdio proxy for the loopback MCP endpoint. Re-prove the daemon on each request,
// so the client survives a restart and no token or tool input goes to a stale port.
import { isUtf8 } from "node:buffer";
import { once } from "node:events";
import { handleMcp, MCP_PARSE_ERROR } from "@agent-office/daemon";
import { deliverFresh, findDaemon, officeHome } from "./transport.ts";

const FRAME_MAX = 16 * 1024; // HTTP body limit, excluding the line terminator.
const POST_MS = 5000;
const record = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === "object" && !Array.isArray(value);

function unavailable(input: unknown, reason: string): object | null {
  if (!record(input) || input.jsonrpc !== "2.0" || typeof input.method !== "string") return handleMcp(input);
  const { id } = input;
  if (id === undefined) return null;
  if (typeof id !== "string" && !(typeof id === "number" && Number.isSafeInteger(id))) return handleMcp(input);
  if (input.method === "tools/call") {
    const text = JSON.stringify({ ok: false, error: reason });
    return { jsonrpc: "2.0", id, result: { isError: true, content: [{ type: "text", text }] } };
  }
  return { jsonrpc: "2.0", id, error: { code: -32000, message: reason } };
}

async function forward(home: string, line: string): Promise<object | null> {
  if (!line.trim()) return null;
  let input: unknown;
  try {
    input = JSON.parse(line);
  } catch (error) {
    if (error instanceof SyntaxError) return MCP_PARSE_ERROR;
    throw error;
  }
  const daemon = findDaemon(home);
  if ("problem" in daemon) {
    if (daemon.problem === "daemon_down" || daemon.problem.startsWith("daemon_gone ")) return handleMcp(input);
    return unavailable(input, "daemon_unreadable");
  }
  const reply = await deliverFresh(home, daemon, "/v1/mcp", line, Date.now() + POST_MS);
  if ("problem" in reply) return unavailable(input, reply.problem);
  if (reply.status === 202 || reply.status === 204) return null;
  if (reply.status !== 200) return unavailable(input, "daemon_http_" + reply.status);
  try {
    const value: unknown = JSON.parse(reply.body);
    if (record(value) && value.jsonrpc === "2.0" && ("result" in value || "error" in value)) return value;
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    // Avoid printing JSON.parse diagnostics: they may quote the body.
  }
  return unavailable(input, "invalid_daemon_reply");
}

/** Process one frame at a time, preserving split UTF-8 sequences. Discard an
 * oversized frame through its newline without retaining an unbounded string. */
export async function runMcp(): Promise<number> {
  const home = officeHome();
  const frame = Buffer.alloc(FRAME_MAX + 1);
  let size = 0;
  async function finish() {
    const length = frame[size - 1] === 13 ? size - 1 : size;
    if (length === 0) {
      size = 0;
      return;
    }
    const bytes = frame.subarray(0, length);
    const result = length > FRAME_MAX || !isUtf8(bytes) ? MCP_PARSE_ERROR : await forward(home, bytes.toString("utf8"));
    size = 0;
    if (result !== null && !process.stdout.write(JSON.stringify(result) + "\n")) await once(process.stdout, "drain");
  }
  for await (const chunk of process.stdin) {
    let start = 0;
    while (start < chunk.length) {
      const end = chunk.indexOf(10, start);
      const stop = end === -1 ? chunk.length : end;
      if (size < frame.length) chunk.copy(frame, size, start, stop);
      size += stop - start;
      if (end === -1) break;
      await finish();
      start = end + 1;
    }
  }
  if (size) await finish();
  return 0;
}
