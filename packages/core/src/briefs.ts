// Shared by the event boundary and the desktop opener. The portable WHATWG URL parser
// needs neither I/O nor the Node or DOM ambient declarations in the pure core project.
import type { BriefChoice, BriefInput, SuggestedTask } from "./types.ts";

declare const URL: {
  canParse(value: string): boolean;
  new(value: string): { protocol: string; username: string; password: string; hostname: string };
};

export const AGENT_SLUG = /^[a-z0-9][a-z0-9-]{0,63}$/;
export const CHOICE_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$/;
export const DEFAULT_APP_SCHEMES = ["claude", "codex", "aibo", "hatch", "endo-window", "vscode", "cursor", "zed", "obsidian", "raycast"] as const;
const LOOPBACK = ["localhost", "127.0.0.1", "[::1]"];
export const DEFAULT_TRUSTED_OPEN_HOSTS = [
  "claude.ai", "chatgpt.com", "openai.com", "muse.ai", "meta.ai", "github.com", "gitlab.com", "linear.app",
  "notion.so", "mail.google.com", "calendar.google.com", "app.slack.com", ...LOOPBACK,
] as const;
const RESERVED = new Set([
  "javascript", "data", "file", "vbscript", "blob", "http", "https", "about", "ws", "wss", "ftp", "ftps", "sftp",
  "ssh", "tel", "telnet", "mailto", "shell", "cmd", "osascript", "powershell", "applescript", "smb", "nfs",
  "chrome", "chrome-extension", "resource", "view-source", "intent", "jar", "filesystem", "x-apple.systempreferences",
]);
const APP_SUFFIX = "://[A-Za-z0-9/?=._&%:-]{1,240}$";
export const APP_LINK = new RegExp("^(" + DEFAULT_APP_SCHEMES.join("|") + ")" + APP_SUFFIX);
const CUSTOM_LINK = new RegExp("^([a-z][a-z0-9+.-]{0,31})" + APP_SUFFIX);
const HIDDEN = /[\p{Cc}\p{Bidi_Control}\u2028\u2029]/u;
const DNS_LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

export function normalizeTrustedHost(value: unknown): string | null {
  return typeof value === "string" && value.length <= 253 && value.split(".").every((label) => DNS_LABEL.test(label)) ? value : null;
}

type BriefUrlTarget =
  | { kind: "app"; scheme: string; host: null; trusted: true; url: string }
  | { kind: "web"; protocol: "https:" | "http:"; host: string; trusted: boolean; url: string };

export function briefUrlTarget(value: unknown, trustedHosts: readonly string[] = [], allowedSchemes: readonly string[] = []): BriefUrlTarget | null {
  if (typeof value !== "string" || value.length > 512 || /\s/u.test(value) || HIDDEN.test(value) || value.includes("\\")) return null;
  const authority = /^https?:\/\/([^/?#]+)/i.exec(value)?.[1];
  if (!authority) {
    const scheme = CUSTOM_LINK.exec(value)?.[1];
    if (!scheme || RESERVED.has(scheme) || !(APP_LINK.test(value) || allowedSchemes.includes(scheme))) return null;
    return { kind: "app", scheme, host: null, trusted: true, url: value };
  }
  // Check the literal authority too. URL drops empty userinfo, decodes hosts and normalizes IPs.
  if (authority.includes("@") || authority.includes("%") || !URL.canParse(value)) return null;
  const { protocol, hostname: host, username, password } = new URL(value);
  if (!host || username || password || (protocol !== "https:" && protocol !== "http:")) return null;
  const literalHost = authority.toLowerCase().replace(/:\d+$/, "");
  if ((/^\d+\.\d+\.\d+\.\d+$/.test(host) || host.startsWith("[")) && literalHost !== host) return null;
  if (protocol === "http:" && (!LOOPBACK.includes(host) || !/^(localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/.test(authority))) return null;
  const matches = (h: string) => host === h || (h.includes(".") && host.endsWith("." + h));
  const trusted = DEFAULT_TRUSTED_OPEN_HOSTS.some(matches) || trustedHosts.some((h) => normalizeTrustedHost(h) !== null && matches(h));
  return { kind: "web", protocol, host, trusted, url: value };
}

export function validateBriefUrl(value: unknown, allowedSchemes?: readonly string[]): string | null {
  return briefUrlTarget(value, [], allowedSchemes)?.url ?? null;
}

const singleLine = (value: string, max: number) => Array.from(value).filter((c) => !HIDDEN.test(c)).slice(0, max).join("");
export const cleanHeadline = (value: string): string => singleLine(value, 80);

export function cleanBriefText(value: string, maxChars = 320, maxLines = 6): string {
  const lines = value.replace(/\r\n/g, "\n").split("\n", maxLines);
  return Array.from(lines.map((line) => singleLine(line, maxChars)).join("\n")).slice(0, maxChars).join("");
}

export function validBriefId(id: unknown): id is string {
  return typeof id === "string" && id.length > 0 && Array.from(id).length <= 64 && !HIDDEN.test(id);
}

export function validChoiceId(id: unknown): id is string {
  return typeof id === "string" && CHOICE_ID.test(id);
}

/** Reject attempts to configure another reply channel. Other unknown event fields
 * remain forward-compatible and are dropped by projection. */
export function forbiddenReplyFields(value: object): boolean {
  return ["answer", "free_text", "freeText", "allow_free_text", "allowFreeText", "callback", "callback_url", "callbackUrl"]
    .some(field => Object.hasOwn(value, field));
}

function sanitizeChoices(input: unknown): BriefChoice[] | null {
  if (!Array.isArray(input) || input.length < 1 || input.length > 4) return null;
  const choices: BriefChoice[] = [];
  for (const item of input) {
    if (!item || typeof item !== "object" || Array.isArray(item) || Object.keys(item).some(key => key !== "id" && key !== "label")) return null;
    const { id, label: raw } = item as Record<string, unknown>;
    if (!validChoiceId(id) || choices.some(choice => choice.id === id) || typeof raw !== "string") return null;
    const label = singleLine(raw, raw.length).trim();
    if (!label || Array.from(label).length > 48) return null;
    choices.push({ id, label });
  }
  return choices;
}

/** Project a schema-checked input onto the safe fields only. Unknown fields never reach storage. */
export function sanitizeBrief(input: BriefInput, allowedSchemes?: readonly string[]): BriefInput | null {
  if (forbiddenReplyFields(input)) return null;
  if (input.id !== undefined && !validBriefId(input.id)) return null;
  const choices = input.choices === undefined ? undefined : sanitizeChoices(input.choices);
  if (choices === null) return null;
  const text = cleanBriefText(input.text);
  if (!text.trim()) return null;
  let task: SuggestedTask | null = null;
  if (input.task) {
    const { agent, cwd, prompt } = input.task;
    if (agent != null && (typeof agent !== "string" || !AGENT_SLUG.test(agent))) return null;
    if (cwd != null && (HIDDEN.test(cwd) || Array.from(cwd).length > 1024)) return null;
    const cleaned = cleanBriefText(prompt, 600, 601);
    if (!cleaned.trim()) return null;
    task = { agent: agent ?? null, cwd: cwd ?? null, prompt: cleaned };
  }
  return {
    ...(input.id === undefined ? {} : { id: input.id }),
    ...(choices && { choices }),
    headline: input.headline ? cleanHeadline(input.headline) || null : null,
    text, open_url: validateBriefUrl(input.open_url, allowedSchemes), task,
  };
}
