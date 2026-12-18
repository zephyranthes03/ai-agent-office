---
summary: Privacy boundaries for local excerpts, explicit briefs and replies, desktop links, remote MCP and webhook connectors, viewers and process controls.
read_when: You touch anything that reads agent files or databases, sends data anywhere, runs an external command, or displays text that came from an agent.
---

# Privacy and security

Session logs can contain code and private conversations. The [data access guide](data-access.md) lists the fields the office uses.

## Principles

- **Agent logs** supply metadata by default. `privacy.show_briefs` defaults to `false`. Turning on **Show local response summaries** lets the daemon extract a short assistant reply or question for an eligible Claude Code or Codex session. Turning it off or enabling `privacy.screen_share_mode` immediately evicts these excerpts from memory. They never enter SQLite, the spool, remote viewers, push notifications or MCP status.
- **Explicit briefs** come from a sender using the [local API](events.md) or a [remote connector](events.md#remote-mcp-and-json-webhooks), even with local summaries off. The daemon stores up to eight per session. Screen sharing hides them on local and viewer screens without deleting them. A paired viewer at `status` or `targets` receives no briefs. At `full` it can see the headline, text and suggested task prompt. The daemon sets `open_url` and any `task.cwd` to `null`. Avoid putting sensitive links or paths in the text itself.
- **Limited reads**: session files are read within a fixed size and time budget. The environment variables of other processes are never read (no `ps eww`, no `/proc/<pid>/environ`). Displayed titles have control characters stripped and are cut to 64 characters. The default display is the project name because titles may contain sensitive text.
- **Sharing is opt-in.** There is no telemetry. Features that send anything out or let another device look in, such as phone push and the remote viewer, run only when the user turns them on. Push carries state text only; the viewer is read-only (a device can write only its own pairing and its own web push subscription), paired per device with its own revocable token, and shows the text level the user chooses (name tag, state and waiting reason by default). Web push, turned on by each device for itself, sends that same text encrypted to the device through its browser's push service (Apple, Google, Mozilla or Microsoft, and no other address): the service sees when a message goes and its size, not what it says.
- **Content-based classification uses local models only**: classifying a room from content is optional and runs only against a local LLM ([spaces.md](spaces.md)).
- **Read-only access**: the agents' internal databases and logs are opened read-only. When a schema differs from what we expect, only that feature turns itself off and the app keeps running.
- **The installer only adds**: existing hook and `notify` settings are never overwritten, a plugin file of ours is placed only where no file of someone else's has that name, and a remove command is provided.
- **No approval in the game screen**: approving shell commands by tapping a cute UI leads to security incidents. Approval happens in the original terminal.
- **Separate listeners.** Only the owner token can post standard events to the main loopback API. Optional [connectors](#connector-security) accept scoped reports on a dedicated port. The office displays received text and never executes it. The optional viewer listener for phones and tablets ([events.md](events.md)) is a separate, read-only listener: off by default, bound only to an address given on the command line, never accepting events, opens or settings. Pairing a device needs a code the owner shows on the computer; each device has its own token, only its digest is stored, and revoking it disconnects it at once. On a plain Wi-Fi address the traffic is not encrypted: others on that network could read what a paired device receives (names, states, waiting reasons at the default `remote_view.detail: status`; never folders), so the daemon warns when it starts.
- **Platform permissions are explicit**: window focus on macOS needs the accessibility permission; the app asks for it only when the user enables window focus, and works without it.

## Brief content and links

The daemon keeps only recognized brief fields. It normalizes CRLF line endings, strips control characters and bidi formatting controls from display text, and limits the headline to one line of 80 characters, the body to six lines and 320 characters, and a task draft to 600 characters. It rejects a body or draft that is blank after cleaning. Senders must keep secrets out of these fields.

The daemon and the desktop both validate `open_url`. The limit is 512 UTF-16 code units. Whitespace, control and bidirectional formatting characters, backslashes and credentials are rejected. HTTP and HTTPS authorities cannot contain `@` or `%`, even with an empty username. IP literals must match the parsed address after lowercasing and removing the port. Reserved schemes such as `javascript:`, `data:`, `file:`, `vbscript:` and `blob:` stay blocked even if listed in the configuration.

| Destination | When a brief can open it |
| --- | --- |
| HTTPS | Any valid `https://` host that passes the checks above. Trusted hosts open immediately. Other hosts require confirmation on the local card. |
| HTTP | Only `http://127.0.0.1`, `http://localhost` and `http://[::1]`, optionally with a port, for a local dashboard. These open immediately. External plain HTTP is blocked even for trusted domains. |
| App link | Restricted links using `claude://`, `codex://`, `aibo://`, `hatch://`, `endo-window://`, `vscode://`, `cursor://`, `zed://`, `obsidian://`, `raycast://` or a permitted scheme added in `privacy.allowed_url_schemes` open immediately. Only add handlers you trust. |

**Domain confirmation (Option B).** The default trusted hosts are `claude.ai`, `chatgpt.com`, `openai.com`, `muse.ai`, `meta.ai`, `github.com`, `gitlab.com`, `linear.app`, `notion.so`, `mail.google.com`, `calendar.google.com`, `app.slack.com` and the three loopback hosts above. For both built-in hosts and [`privacy.trusted_open_hosts`](customizing.md#agent-names-and-brief-links), single-label names such as `localhost` match exactly and only multi-label domains include subdomains. It applies across ports. For another HTTPS host, the [local panel](click-panel-and-controls.md#detail-panel) shows the domain and full URL inline. You can cancel, open once or save trust and open.

The UI handles confirmation before sending `brief_id`. The daemon resolves that ID against the stored stack. Without an ID, including on a notification click, only a trusted link on the newest explicit brief is eligible. With `privacy.screen_share_mode` on, **no brief link opens**, even for a selected ID or a trusted host. Ordinary session opening remains available, including the agent's own conversation link or window focus.

**Staged Dispatch** treats the prompt as untrusted text. The user reviews a read-only draft and clicks to copy `task.prompt` to the clipboard. Only a successful copy on the local UI with a folder and an available target that declares `start` can trigger a blank terminal session. The request to `POST /v1/controls/start` carries only `agent` and `cwd`. The office never pastes, executes or approves the draft. See [panel actions](click-panel-and-controls.md#staged-dispatch).

### Multiple-choice replies

Only a sender's explicit brief can offer [fixed choices](events.md#multiple-choice-replies), up to four. The local card or owner submits only `brief_id` and `choice_id` to `POST /v1/sessions/:id/briefs/decide`. The daemon checks the stored options and supplies the label. It accepts no free-text reply or callback destination. Recording a choice never opens a link, sends an outbound request or answers a tool's permission prompt.

The schema forbids choices on approval reports. The daemon also checks for a pending `PermissionRequest` even if the visible wait reason has changed. It withholds the choices and refuses submissions while approval is pending. A paired viewer at `full` detail can see the options and chosen label read-only. The viewer rejects submissions and consuming polls with `405` and exposes no queue read route.

The owner can use `GET /v1/decisions` to peek or `POST /v1/decisions/poll` to collect replies. A UI token cannot do either. The originating connector has its own [scoped routes](#connector-security). Both collectors can use `office_poll_decisions` under the same access rules. A consuming poll marks the returned replies as collected atomically across HTTP and MCP.

Only the sender's original options persist with the brief. Selections, including those already collected, stay in memory for up to 15 minutes, with limits of 16 per session and 256 overall. The daemon never writes selections to SQLite or disk. Dismissal, session end and connector revocation clear the corresponding entries. Screen sharing hides briefs, aborts in-flight submissions, blocks new replies and clears all selections. A daemon restart also clears them.

## Local MCP access

`agent-office mcp` verifies the daemon's challenge response on the same socket used for each authenticated request. The stdio frame and the loopback `POST /v1/mcp` body each have a 16 KiB limit. Only the owner bearer token may call the endpoint. The UI token gets `403` and the viewer listener returns `405`. To guard against DNS rebinding, the daemon checks `Host` and any supplied `Origin` against `127.0.0.1` or `localhost` at its own port. It sends no CORS headers. [MCP tools](events.md#local-mcp) can report status, post or dismiss briefs and poll replies. They cannot open a link or start a session.

## Connector security

[Remote MCP and JSON webhooks](events.md#remote-mcp-and-json-webhooks) share a listener that is off by default. `--mcp-port` binds it only to `127.0.0.1`. For remote access, put an HTTPS proxy in front of that port and set `--mcp-host` to its DNS name. Keep the owner API and viewer ports out of this proxy.

- **Request boundary.** Exactly one `Host` must name `127.0.0.1`, `localhost`, `[::1]` or `host.docker.internal` with the bound port, or the configured proxy name with an optional valid port. A supplied `Origin` must be a single HTTPS origin for that proxy name, optionally with a port. Invalid headers get an empty `403`. The listener serves `POST /mcp`, `POST /events`, `GET /decisions` and `POST /decisions/poll`, each with an optional token segment. Wrong methods on those routes get an empty `405`. Other paths, including the UI, `/pair` and `/v1` routes, get an empty `404`.
- **Credentials.** Each connector has a random 256-bit token encoded as base64url. Only its SHA-256 digest is stored in `mcp_connectors`. Verification compares the supplied digest against every stored digest using a constant-time comparison for each, even after a match. Missing, wrong or revoked tokens get an empty `404`, as do duplicate `Authorization` headers even with a token in the path. There is no failed-token IP lockout, since clients behind a local proxy can share an address. The listener rechecks revocation after reading the body.
- **Logs.** The listener omits request paths, headers and bodies from diagnostics. The path redactor masks token segments on all four routes. Configure any proxy to suppress or redact its own access logs. Prefer a bearer header where possible and protect both URLs printed at creation.
- **Scope and limits.** The registered agent and `mcp:<id>:<session>` namespace isolate each connector from local hooks and other connectors. A connector can report, read its own activity, dismiss its own briefs and poll replies. Polls require both the recorded connector ID and current session ownership. Revocation immediately clears that connector’s replies. It cannot open links, start agents or manage connectors. MCP and webhooks share a limit of 30 writes or decision polls per rolling minute per connector. Other reads do not consume it. At eight active sessions, updates to those sessions remain possible but creating or reactivating another is blocked.
- **[Channel status](events.md#channels).** Activity comes from hook tool names matching `mcp__<server>__<tool>`. The tracker keeps only the normalized server slug, reporting agents, timestamps and failure count. Current sessions supply the live counts. The channel response includes no tool names, arguments, outputs, connection settings or credentials. A paired viewer can see registration names and server slugs only at `targets` or `full` with screen sharing off.
- **Local management.** Only the owner can create a connector. The owner and local UI can list or revoke connectors. The read-only viewer rejects management routes and never receives `trusted_open_hosts`, `allowed_url_schemes` or `agent_names`, even at full detail.

## External execution contract

Any feature that runs a user-supplied command (notification hooks, quota hooks) follows the CodexBar hook contract.

| Rule | Value |
| --- | --- |
| Enablement | Explicit, both globally and per rule |
| Executable | Absolute path only |
| Shell | None; the executable is spawned directly with an argument vector |
| Environment | Allowlist only, plus our own prefixed variables |
| Payload | JSON on stdin |
| Timeout | 0.1–300 s per invocation (configurable); noisy events (`usage_updated`, `provider_unavailable`, `refresh_failed`) are throttled to one per 600 s per provider |
| Caps | 32 rules, 32 arguments, 4 KiB per string, 32 KiB command path, 4 KiB payload; fail closed when exceeded |
| Payload shape | Sorted-key JSON, fractions in 0..1, optional fields omitted rather than null |
| Unknown fields | Ignored (compatibility rule) |
| Sync | Hook configuration is never synced off the machine (CodexBar excludes it from iCloud); ours lives in `config.json` only |

Emitted event names match CodexBar so scripts can be shared: `quota_low`, `quota_reached`, `quota_reset`, `usage_updated`, `provider_unavailable`, `provider_recovered`, `refresh_failed`. Session events (`waiting_user`, `error`, and the attention signals `session_silent`, `session_lost`, `turn_ready`) are added by us and documented in [notifications.md](notifications.md).

## Process control

The daemon applies the following rules to [process controls](click-panel-and-controls.md).

- **Local actions only.** The loopback listener requires the owner or UI token. The viewer rejects control requests (`405`). Staged Dispatch requires a click on **Copy prompt & open local session**. Nothing is retried, and after a daemon restart no signal is sent again.
- **One process, one signal.** The process the session's own hooks named and the liveness check verified, looked up again right before with the same start time and the agent's own executable, and listed by the agent's own session list at that id. One signal (`SIGTERM` for Claude Code), never to a process group, never `SIGKILL`; the daemon itself, its parent and init are never targets.
- **What is read to identify it:** process id, parent id, start time and executable name, the path of the executable (macOS: `lsof`'s text-file entry; Linux: `/proc/<pid>/exe`), and whether it has a controlling terminal (macOS: `ps -o tty=`; Linux: `/proc/<pid>/stat`) — never arguments or environment. The agent's session list (`claude agents --json`) is run with that absolute executable, no shell, the environment limited to `HOME`, `USER`, `LOGNAME`, `TMPDIR`, `LANG`, `CLAUDE_CONFIG_DIR` and a fixed `PATH`, within 5 s and 1 MiB; only `pid`, `sessionId` and `kind` are read and nothing is kept. To choose how to restart, the daemon checks whether a transcript file named for the session exists, by name only.
- **What is written:** the request (times and counts, never names or content) in the daemon's database; for a start or restart, the same one-time script a resume uses, which removes a fixed list of another agent session's marker variables (`unset`) and writes its own process id to a file in the daemon's private folder before it becomes the agent.
- **Never:** a prompt or any text into a session, an approval, a stop while the session is at work, an automatic restart of a session that ended on its own.

A background service (a gateway, a local server) is controlled by its own command, not by a signal, on the owner's click and behind one confirmation. The command is found in fixed folders (`/opt/homebrew/bin`, `/usr/local/bin`, `~/.local/bin`; a file only its owner or root can change), run by absolute path with no shell, an environment allowlist and a time and size limit. Its status output is read for the state, a process id or port and whether the service answered; command lines, addresses and paths in that output are not read, and nothing of it is stored or logged. To identify the process the office reads launchd's job table (ids and labels, no job's arguments or environment), the process listening on the port the status names, or the process holding the service's own log file open.

## Third-party adapters and packs

Third-party adapters, character packs, and room packs declare the permissions they need in their manifest. The user approves them on first use. There is no catalog and no remote download; packs and adapters are local files. See [packs.md](packs.md).

## What we read, by source

| Source | Read | Never read |
| --- | --- | --- |
| Claude Code hooks | The hook input fields listed in [data-access.md](data-access.md) | Prompt text, tool input contents beyond the tool name and a short sanitized target |
| Claude Code session JSONL | Per-line metadata fields (`sessionId`, `cwd`, `entrypoint`, `turnOrigin`, `isSidechain`, usage counts); whether the newest `user` line is exactly Claude Code's interrupt marker (compared, not kept); the session title (`custom-title`/`ai-title` lines). With local excerpts enabled, assistant text or an `AskUserQuestion` question | User prompts, reasoning and tool results |
| Claude desktop app | `sessionId` and `cliSessionId` of its Code session records, only when you open such a session | titles, folders and everything else in those records |
| Claude Duet, OpenAI Dots and Meta Muse | Explicit reports and fixed macOS app paths for opening | App containers and Keychain entries. The daemon never accesses Claude Duet's TCC-protected group container or its Keychain-encrypted chat database. |
| Codex hooks | Hook input fields listed in [data-access.md](data-access.md) | Prompt text, command contents beyond a short sanitized target |
| OpenCode and pi reporter files | The event names and fields listed in [data-access.md](data-access.md) | Prompt text, replies, tool inputs and outputs, permission targets, OpenCode's server password |
| Codex session logs | `session_meta` metadata and `token_count` payloads. With local excerpts enabled, assistant messages | User message text, reasoning and tool results |
| Codex SQLite databases | Thread metadata columns, and `threads.name`/`threads.title` for the title its app shows (read-only connection) | `title` beyond sanitized display, prompts of automations |
| Local LLM servers | Model list endpoint | Request or response bodies |

## Testing rules

Tests that touch real accounts, the keychain, or credentials run only when explicitly requested. The default is fixtures and fake stores.

## Desktop app shell

The Electron app uses one sandboxed window with `contextIsolation` on, `nodeIntegration` off, no remote content and a strict Content-Security-Policy. The renderer talks to the daemon only through the same loopback HTTP/SSE API and UI token as a browser. Electron security releases are applied promptly.

The [Mini Desk Strip](ui-boards-and-labels.md#mini-desk-strip) resizes that window using same-origin main-frame fragments such as `#mode=strip` and `#mode=full`. It needs no preload script or application IPC channel. A session fragment selects a card in the studio. It cannot execute a command or grant permission. The strip shares the device's [evening lighting](ui-boards-and-labels.md#office-lighting) preference, which stays in local storage. During screen sharing the strip hides brief indicators, excludes unread notes from its count and masks identifying labels.

