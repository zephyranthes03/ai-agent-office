---
summary: Standard events, session briefs and replies, the local HTTP API, MCP tools and channel snapshots, remote connectors and viewer redaction.
read_when: Reporting state or briefs, polling decisions, connecting a workflow or MCP client, consuming the session stream or changing the event contract.
---
# Standard events and reporting APIs

Use the [local API](#daemon-http-api-loopback-only) or [local MCP](#local-mcp) on the office computer. To give a workflow its own revocable credential, use [remote MCP or a JSON webhook](#remote-mcp-and-json-webhooks).

Everything on screen is driven by one record type: the **standard event**, a report of one session's state. For hook-driven agents it is the *output* of the reducer (adapters map hooks to signals, the reducer produces the state); scripts and cron jobs post it directly as *input*, and the reducer adopts what they report. The UI never knows which agent produced it. The authoritative definition is `schemas/event.schema.json`; this page explains the fields.

## Example

```json
{
  "schema_version": 1,
  "agent": "claude-code",
  "session": "abc123",
  "parent": null,
  "project": "ai-pii",
  "space": "office",
  "state": "waiting_user",
  "waiting_on": { "reason": "approval", "target": "Bash: npm" },
  "result": null,
  "detail": "Bash: npm",
  "tokens": { "in": 1200, "out": 340, "scope": "turn" },
  "ts": "2026-10-19T12:30:00Z"
}
```

## Fields

| Field | Meaning | Required |
| --- | --- | --- |
| `schema_version` | Always `1` for this format | yes |
| `agent` | Agent kind, such as `claude-code`, `codex`, `claude-duet`, `dots`, `muse` or a script's own slug | yes |
| `session` | Session = one character. Children without their own id use `<parent>/<child id>` | yes |
| `state` | `idle`, `working`, `waiting_dependency`, `waiting_user`, `error`, `done`, `unknown`, plus `paused`/`cancelled` when the adapter supports them | yes |
| `ts` | Event time, ISO 8601 | yes |
| `waiting_on` | `{ reason, target }`; `reason` ∈ `approval`, `input`, `child`, `tool`, `schedule` | when state is `waiting_user` or `waiting_dependency` |
| `parent` | Parent session for subagents. In a direct report it attaches the session under that parent (the parent appears if it is new); under a parent that has ended, the session is ended too | no |
| `child_type` | For a subagent: its kind as its agent names it (Claude Code's `agent_type`, a Codex thread's role such as `worker` or `reviewer`), set by the daemon from the hooks; absent for a top-level session; ignored on input |
| `background` | Daemon-set, informational: how much of the session's background work (commands, subagents, monitors it left running) still ran when its agent last said, as its hook counted it (Claude Code's `Stop` list); absent when none. The session rests, is not finished and does not go home while it runs |
| `delegations` | `{ open: [{ target, initiation, since }], returned }`: work the session handed to other sessions through a tool its adapter classes as `delegation` (today the Claude app's cloud session start): what is still out — where (`cloud`, …), who asked (`user_asked`, `own_initiative`), since when — and how many results came back as task-notification prompts. A layer over `state`, never a wait; absent when there is neither; set by the daemon; ignored on input |
| `project` | Project folder name = desk group (daemon derives `basename(cwd)` when absent) | no |
| `cwd` | Working directory, used for project and space rules only | no |
| `space` | Room override; otherwise classified by [spaces.md](spaces.md) | no |
| `lifecycle` | `active` (default) or `ended`. A direct report with `ended` ends the session: the character leaves, and so do its children. A later report brings it back, unless the session's parent has ended; `active` changes nothing by itself | no |
| `result` | `{ outcome, at, summary }` of the last turn; survives `done → idle` | no |
| `detail` | Current tool or waiting target, ≤ 64 chars, never conversation content | no |
| `origin` | `human`, `scheduled`, `automation`, `sdk`, `external`, `unknown`. The first report that names one sets it; children without one inherit their parent's. A session that is a scheduled task's own thread or one its run opened (Codex: `automations.target_thread_id` or `automation_runs.thread_id` equal to the session id) is sent as `scheduled` with the task's name as `title`, whatever its reports said | no |
| `tokens` | Token counts with `scope` = `event` (delta), `turn`, or `session_total`; see [usage-and-cost.md](usage-and-cost.md) | no |
| `model` | Model id if known | no |
| `brief` | A direct report can attach one explicit note. Only `text` is required within the note. | no |
| `briefs` | Daemon output only. Up to eight unread notes per session, each with an `id`, timestamp `at` and `source` of `explicit` or `transcript`. Ignored on input. | no |
| `ttl_s` | Direct reports only: seconds until the state is considered stale | no |

The first event of a new `session` with a `parent` marks subagent creation. The UI decides movement, which never appears in events.

The studio and [Mini Desk Strip](ui-boards-and-labels.md#mini-desk-strip) share the session stream. The UI uses desk occupancy to light lamps in [Sunset and Cozy Night](ui-boards-and-labels.md#office-lighting). Changing the light or switching views creates no session event.

## Session briefs

Send a single `brief` on a standard event to `POST /v1/events`. The [example event](../schemas/examples/event-brief.json) includes all optional brief fields. The daemon assigns `source: "explicit"` and sets `at` from the normalized event timestamp.

| Input | Contract |
| --- | --- |
| `text` | Required, non-blank, up to 320 characters. The daemon keeps up to six lines. |
| `id`, `headline` | Optional ID of 1–64 characters and a single-line headline of up to 80 characters. The daemon supplies an ID if omitted. |
| `open_url` | Optional [validated desktop link](privacy-security.md#brief-content-and-links), up to 512 characters. |
| `choices` | Optional array of 1–4 objects containing only `id` and `label`. Each ID must be unique within the brief and match `^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$`. Labels have 1–48 characters and must remain nonblank after stripping controls and trimming whitespace. |
| `task` | Optional draft with a required `prompt` of up to 600 characters, optional `cwd` of up to 1,024 characters and optional `agent`. Any slug matching `^[a-z0-9][a-z0-9-]{0,63}$` is valid, including `opencode`, `pi` and `goose`. [Staged Dispatch](click-panel-and-controls.md#staged-dispatch) never runs the draft. |

`GET /v1/sessions` and the `sessions` and `session` stream events omit `briefs` when there is nothing to show. Otherwise explicit briefs appear newest first. With `privacy.show_briefs` enabled, one [local excerpt](data-access.md#local-excerpts) can follow them if space remains and its ID and text are distinct from the explicit notes. Screen sharing omits the entire field.

Both actions below accept an owner or UI token. URL-encode the session ID. The viewer returns `405` for both.

| Action | With `{ "brief_id": "review-1" }` | With an empty body or `{}` |
| --- | --- | --- |
| `POST /v1/sessions/:id/briefs/dismiss` | Dismiss the selected note | Clear the stack for this session |
| `POST /v1/sessions/:id/open` | Try the selected explicit brief's stored link after any required confirmation in the UI | Try the newest explicit brief's link only if trusted |

The local card shows the host and full URL for an untrusted HTTPS destination. It sends `brief_id` only after the user confirms. The daemon looks up the stored URL by ID and revalidates it. A plain session open or a desktop notification click supplies no ID, so it skips untrusted links. During screen sharing the daemon skips **all** brief links, even with an ID. The same applies over SSH and on unsupported desktops. If a link is skipped, missing or fails to open, the [normal session actions](click-panel-and-controls.md#open-session) still apply. Opening leaves the brief unread. See the [link policy](privacy-security.md#brief-content-and-links).

Dismissing the last explicit brief or clearing the stack moves an active `waiting_user` session to `idle` when its origin is `external` and it has no reported local process. Dismissing one of several briefs leaves the wait in place. This also applies to `office_dismiss_briefs`. Dismissal never sends a decision to the original tool.

### Multiple-choice replies

Only explicit briefs can offer choices. Use a fresh brief ID for each question. The [example](../schemas/examples/event-brief.json) offers **Grid** and **List**. A sender can include `choices` in a standard event's `brief`, in `office_post_brief` or in a [webhook](#send-a-report). There is no free-text reply or outbound callback.

**Permissions stay in the original tool.** The event schema forbids `brief.choices` when `waiting_on.reason` is `approval`. The daemon rejects choices and blocks replies for an approval wait or a pending `PermissionRequest`, even if an input notification has changed the visible wait reason. A reply never changes the session state, runs a task or opens a link.

**Submit locally.** Choosing **Grid** on the [detail card](click-panel-and-controls.md#multiple-choice-replies) sends exactly `{ "brief_id": "review-1", "choice_id": "grid" }` to `POST /v1/sessions/design-review/briefs/decide` with a UI or owner token. The daemon resolves the label from the stored choices and broadcasts `decided: { choice_id, label, at }` on the brief. Senders cannot set this field.

**Collect replies.** Use `office_poll_decisions` over [local MCP](#local-mcp) or [connector MCP](#remote-mcp-and-json-webhooks), or use HTTP. The UI token cannot collect replies.

| Access | Peek without consuming | Poll |
| --- | --- | --- |
| Owner on loopback, across sessions | `GET /v1/decisions?session=design-review&limit=10` | `POST /v1/decisions/poll` |
| Connector on its dedicated port, own sessions only | `GET /decisions?session=design-review&limit=10` | `POST /decisions/poll` |

The optional POST body or MCP arguments accept only `session` (1–256 characters), `ack` (boolean, default `true`) and `limit` (integer from 1 to 50, default 50). GET accepts only `session` and `limit`. Omit `session` to include all authorized sessions. The result is `{ decisions: [{ session, brief_id, choice_id, label, at }] }`, oldest first. MCP returns this JSON in the tool's text content.

All transports share a queue. A consuming poll atomically marks the matching entries it returns as collected before sending the response. Another poll cannot collect them again, even if the first response is lost. Use `ack: false` or GET to preview them. The chosen label stays visible and the daemon rejects duplicate submissions while the selection is retained.

Replies and consumed selections stay in daemon memory only for up to 15 minutes from selection. The oldest entries drop first at 16 per session or 256 total. Dismissing the note, ending or dismissing its session, revoking its connector, starting screen sharing or restarting the daemon clears the corresponding replies and selections. The stored explicit brief and its original options can outlive the reply.

## Compatibility

Fields are only added; unknown fields are ignored; `schema_version` changes only for incompatible changes. Full rules in `schemas/README.md`.

## Daemon HTTP API (loopback only)

All routes are under `http://127.0.0.1:<port>/v1`. Except for `GET /health` and the launch-code exchange at `POST /ui/session`, requests require `Authorization: Bearer <token>`. The owner token is stored at `~/.agent-office/token`. The browser UI uses a UI token obtained through a one-time launch code (`agent-office ui`) ([privacy-security.md](privacy-security.md)).

| Route | Purpose |
| --- | --- |
| `GET /health` | `{ version, pid, started_at, schema_versions, config }`; no auth. Detects a stale daemon after an upgrade; `config` is `ok`, or `defaults` when `config.json` could not be fully applied. A version 1 file with a schema error retains valid fields and uses defaults for invalid fields. With `?challenge=<hex>` it also returns `proof`, which lets the hook check that it is talking to this daemon before it sends anything |
| `POST /ui/launch` | Owner's token only: `201 { code, expires_in_s }`, a one-time launch code for the browser UI, valid for 60 s |
| `POST /ui/session` | Exchange `{ "code" }` without a token for `201 { token }`. The UI token allows GET requests to `/sessions`, `/attention`, `/channels`, `/stream`, `/usage`, `/limits`, `/board`, `/schedule`, `/notes`, `/settings` and `/controls`. It also allows `PATCH /settings`, `PUT /sessions/:id/note`, `POST /sessions/:id/dismiss`, `POST /sessions/:id/briefs/dismiss`, `POST /sessions/:id/briefs/decide`, `POST /sessions/:id/open` and the connector list, revocation and lifecycle controls listed below. The owner-only routes `/ui/launch`, `/viewer/*`, `/hook/*`, `/events`, `/mcp`, `/decisions`, `/decisions/poll` and `POST /mcp/connectors` reject a UI token with `403 forbidden`. The token expires after 12 idle hours or a daemon restart. An unknown, used or expired code returns `401 launch_code_invalid` |
| `POST /hook/{agent}` | Hook envelopes (`schemas/hook-envelope.schema.json`) |
| `POST /events` | One standard event or an array of ≤ 100; `202` with `{ "results": [{ "index", "ok", "error"? }] }` |
| `POST /mcp` | Owner token only. Accepts one [local MCP](#local-mcp) request and returns `200` with the JSON-RPC response. Notifications return an empty `204` and never execute tools. |
| `GET /channels` | Owner or UI token. Returns `200 { mcp_servers, connectors }`. The [channels stream](#channels) sends the same object. |
| `GET /mcp/connectors` | Owner or UI token. Returns `200 { connectors }` with `id`, `name`, `agent`, `created_at` and nullable `last_seen_at` for each connector. No tokens or hashes. |
| `POST /mcp/connectors` | Owner only. Supply `{ "name": "Build bot", "agent": "build-bot" }`. Returns `201 { connector, token, local_url, public_url }` once. The URLs are bases and `public_url` is null without a proxy name. A UI token gets `403`. With the listener off, creation returns `409 mcp_off`. |
| `POST /mcp/connectors/:id/revoke` | Owner or UI token. Immediately invalidates the connector for both transports. Returns `200 { ok: true }` or `404` for an unknown ID. Listing and revocation also work with the listener off. |
| `GET /sessions` | Current snapshots (what the session list beside the scene shows): `{ "sessions": [<standard event>, …] }`, where `ts` is the session's last signal time. In screen-share mode `title` and `briefs` are omitted and `project`, `cwd`, `detail` and any `waiting_on.target` are null. The same rules apply to `sessions` and `session` stream events |
| `POST /sessions/:id/dismiss` | Owner or UI token, no body: the owner sends a session home (rule G2). A top-level session that is resting, finished, cancelled, failed, paused, quiet or waiting for an answer (Claude Code leaves a wait behind when a request is denied with Esc) ends with its children; its agent is not touched, and its own next signal brings it back. `200 { ok }`; `404` for an unknown session, `409` (`not_dismissible`) for a child, an ended session, or one at work (`working`, `waiting_dependency`). The viewer answers `405` |
| `POST /sessions/:id/briefs/decide` | Owner or UI token. [Select one option](#multiple-choice-replies) for an active session. Returns `200 { ok, decision: { brief_id, choice_id, label, at } }`. Invalid bodies or choices return `400`, missing sessions or briefs return `404`, and sharing, inactive sessions, approvals, revoked connectors or duplicates return `409`. |
| `GET /decisions` | Owner only. [Peek at replies](#multiple-choice-replies) with optional `session` and `limit` query parameters. |
| `POST /decisions/poll` | Owner only. [Poll replies](#multiple-choice-replies) with optional `session`, `ack` and `limit` fields. |
| `POST /sessions/:id/briefs/dismiss` | [Dismiss one or all briefs](#session-briefs). Returns `200 { ok, remaining }` or `503 store_unavailable` on a failed delete. |
| `POST /sessions/:id/open` | Owner or UI token. The desktop checks the [optional `brief_id`](#session-briefs) before [normal opening](click-panel-and-controls.md#open-session). A child uses its own brief and its parent's window. Returns `200 { means, reason, command }`. `means` is `link`, `tmux`, `iterm`, `terminal_tab`, `editor_window`, `app`, `resume` or null. If null, `reason` is `ssh`, `unsupported` or `not_found`. A manual resume `command` may be available outside screen sharing. Unknown sessions return `404` and busy ones `409`. |
| `GET /settings` | Returns `200 { settings }` with the current settings sent on the stream. Local settings include `trusted_open_hosts`, `allowed_url_schemes` and `agent_names`, returned as empty lists and an empty map during screen sharing. Requires an owner or UI token on the main listener. The viewer returns `405 method_not_allowed` for this route on every method. |
| `PATCH /settings` | Accepts a JSON object with one or more of `language`, `cast`, `notification_sound`, `notifications_ready`, `screen_share_mode`, `show_briefs`, `trusted_open_hosts`, `labels_show`, `needs_you_glow`, `wander_after_s` and `away_after_min`. `screen_share_mode` is a boolean stored as `privacy.screen_share_mode` (default `false`). `show_briefs` controls [local excerpts](data-access.md#local-excerpts) and defaults to false. Explicit briefs remain available independently of this setting. `trusted_open_hosts` replaces the extra trusted host list immediately. Set `allowed_url_schemes` and `agent_names` in [config.json](customizing.md#agent-names-and-brief-links). The two timers accept integers from 0 to 3600 seconds and 0 to 1440 minutes respectively. Unknown fields, invalid values and empty patches return `400 invalid_settings`. A successful patch updates only the named fields in `config.json` and returns `200 { settings }`. The local stream receives the updated settings immediately. The viewer omits the host list, schemes and agent names. When `screen_share_mode` or `show_briefs` changes, both streams replace the sessions, attention list and notes before sending the new settings. The main listener sends the replacement schedule before settings and the viewer sends it afterwards. The main listener returns `500 config_unwritable` if it cannot safely update the file, including when the path is a symlink or the file has an unsupported schema version. |
| `GET /stream` | Server-sent events: `sessions` (the full list; a session's `launcher`, when known, says where it runs: `claude-app`, `duet-app`, `codex-app`, `muse-app`, `vscode` or `terminal`, from the path of its verified process; its `title`, when the daemon read one, is the title the agent's own app shows: Claude Code's session title from its transcript, a Codex thread's name from Codex's state database; a subagent's `title` is the nickname its agent gave it (a Codex worker's or reviewer's) and its `child_type` its kind; never in screen-share mode, and to a viewer only at `full`) and `attention` (the attention list, below) on connect, then `session` (one standard event) for each change and `attention` (the whole list again) whenever the list changes; `schedule` (the scheduled tasks, as `GET /schedule`, on connect and again whenever it changes), `settings` (`{ wander_after_s, cast, species, board, schedule, labels, needs_you_marker, needs_you_glow, language, notification_sound, away_after_min, notifications_ready, screen_share_mode, show_briefs, trusted_open_hosts, allowed_url_schemes, agent_names }`, the owner's `scene.wander_after_s`, `scene.cast`, `species`, `scene.board`, `schedule.bench_before_min` and `schedule.rest_after_min` with the clock zone `time_zone`, `labels.show` as `{ show }`, `scene.needs_you_marker` (`{ stronger_after_min, strongest_after_min }`, null for never), `scene.needs_you_glow` (boolean), `ui.language` (`auto`, `ko` or `en`), `states.away_after_min` (minutes before a resting session is away, default 30, 0 disables), `notifications.ready` as `notifications_ready` (enable ready notifications, default false), `notifications.sound` as `notification_sound` (`chime`, `animal` or `off`; what the desktop app and the viewer play), `privacy.screen_share_mode` as `screen_share_mode` and `privacy.show_briefs` as `show_briefs` (both booleans), and the three local fields described under `GET /settings`, after the opening lists and again after a successful settings patch) and `notification` when the daemon decides to notify ([notifications.md](notifications.md)): `{ id, kind, signal, session, since, agent, title, target, turn_s, opens }`, where `kind` is `needs_you` or `ready`, `signal` the needs-you signal or `ready`, `title` the project of the session or of its top-level parent (null when unknown or in screen-share mode), `target` the wait's tool target (null when none, for `ready`, or in screen-share mode), `turn_s` the finished turn's length (`ready` only) and `opens` what a click shows (`session` or `queue`, from `notifications.channels.desktop.click_opens`); none are sent on this stream while `notifications.channels.desktop.enabled` is false (the viewer's and web push still are); `controls` (as `GET /controls`, after `warnings`, and again whenever it changes; not on the viewer's stream); `warnings` (`{ hooks }`, after `settings`, and again whenever it changes): `hooks` is null, or `{ code, since }` while hooks are not reaching the daemon — `hooks-not-delivered` (the launcher found nothing to run a hook with, at `since`, after the last signal any hook delivered) or `launcher-target-missing` (the Node or program the launcher names is gone; `since` is the last such finding, or null); the viewer's stream does not send it. Both listeners send [`channels`](#channels) on connect and whenever the snapshot changes. A comment line every 15 s keeps the connection open. Usage updates will join later |
| `GET /board?year=YYYY` | The office board's record of a local calendar year (default the current one): `{ today, year, days: [{ day, completed, cancelled, solo, failed, waits, long_waits }], months: [{ month, target }], issues_today: [{ session, kind, at }] }`. `days` lists only observed days; `solo` (turns done without waiting for the owner), `failed` (failed or lost mid-turn), `waits` (the owner's answered waits) and `long_waits` (over five minutes) are null for a day rolled up before they were counted; `kind` is `error` or `lost`. Main listener only |
| `GET /usage?days=N`, `GET /limits` | Tokens per local day, agent, project and model for the last N days (1–400, default 7), and the newest observation of each rate limit (shapes in [usage-and-cost.md](usage-and-cost.md) §10) |
| `GET /schedule` | The scheduled tasks the agents' own schedulers plan (Codex, Claude desktop, OpenClaw, Hermes and OpenCode; pi reports an unavailable native source): `{ sources: [{ agent, outcome, code, at }], tasks: [{ key, agent, name, project, cwd, status, kind, rrule, next_run_at, last_run_at, thread: { session, linked } | null, run: { session, status, at, linked } | null, missed: { at } | null, unsure: { at, reason } | null, observed_at }] }`. `outcome` is `ok`, `empty`, `absent`, `unreadable` or `unsupported` (with `code`); `thread` is the task's own thread when its scheduler names one (a Codex heartbeat task runs as turns of it); `thread.linked` and `run.linked` say the daemon knows that thread as a session (then that session's `origin` is `scheduled` and its `title` the task's name); `missed` an occurrence that passed with no run while the daemon watched (also a `needs_you` entry, signal `schedule_missed`, under the task's `key`); `unsure` one it could not watch all the while (`daemon_down`, `source_down`, `execution_unconfirmed`). Optional additive fields: `native_status` (`done`, `completed`, `error`) preserves a known definition state; `rule` carries native cron/interval/at metadata separately from RRULE; `running_at`, `last_attempt_at`, `last_status` carry scheduler evidence; `can_confirm_run` and `can_detect_missed` say whether the source can establish execution or rule out an in-flight occurrence. A run with `evidence: session_created` is an exact identity link, not execution proof. Ambiguous multiple tasks targeting the same session do not assign an arbitrary task name. `code: no_native_scheduler` means no native source is available, not an empty list of tasks. Not served by the viewer |
| `GET /attention` | The attention list ([notifications.md](notifications.md)), derived by the daemon from the snapshots and the recorded state changes, because the session event alone cannot tell the signals apart: `{ "needs_you": [{ session, signal, since }, …], "ready": [{ session, since, turn_s }, …], "long": [{ session, since, basis, start_known, waited_s }, …], "opened": [{ session, since }, …], "away": [{ session, since }, …], "internal": [{ session }, …], "ended": [{ session, since, by }, …] }`. `needs_you` lists user waits first (`signal` `approval` or `input`, children included, longest first), then failed turns (`error`, children included), then top-level sessions whose process ended mid-turn (`lost`); `since` is when the wait, failure or loss began. A session gone quiet (`unknown`) is not listed (since 2026-10-28). `ready` lists top-level sessions whose turn finished with no prompt since, oldest first; `since` is the end of the turn and `turn_s` its length, null when its start was not seen. `long` lists top-level turns that have run longer than `states.long_turn_min` (a quiet marker, never notified), not counting the session's own waits for the user (`waited_s`); `since` is the turn start, or the first observation when `start_known` is false; `basis` is `threshold` (`relative` is reserved). `opened` lists top-level resting sessions started, resumed or cleared with no turn since (an app reopening old sessions, a session never asked anything), oldest first; `since` is that start; the office stands them faded by its front until their first prompt (since 2026-10-30; before, it left them out). `away` lists top-level sessions that have rested (idle after a finished, cancelled or failed-over turn, `done`, `cancelled`, `paused`), been quiet (`unknown`) or been only opened for `states.away_after_min` minutes (default 30; 0 turns it off), oldest first; `since` is when the rest began (the end of the turn, when it went quiet, or when it was opened); the office leaves them out until their next turn and the home tab lists them (an opened one stays under `opened` as well). A session at work, waiting for the owner or failed is never away. `internal` lists top-level active Codex threads that Codex's own thread list does not have once they are 5 s old (threads the Codex app runs for itself: they send the same hooks but have no rollout and cannot be opened), by id; such a thread and its children are in no other list, whatever they wait on, and the office leaves them out for good; the All tab shows them as "앱 내부 작업" only on request (since 2026-10-29; hidden by default since 2026-10-30). `ended` lists every top-level session that ended and the daemon still remembers (a day after its last signal), oldest first, with `since` (the end) and `by`: `owner` (sent home with "목록에서 숨기기", rule G2), `lost` (its process went mid-turn; also under `needs_you`) or `agent` (its own end, its process going at rest, or its process stopped at the owner's request, rule G3, which is never listed as lost); the home tab ("퇴근") shows them with away sessions, latest first, with how the last turn ended (since 2026-10-29). A turn starts with a prompt, or when a resting session starts working without one; recovering from silence or a pause continues the turn it interrupted. The stream carries the same list as `attention` events |
| `GET /notes` · `PUT /sessions/:id/note` | The owner or UI token can read `{ notes: { <session>: { nickname, description, watched, alert_on_rest, species } } }` and write a note from the computer. A write requires `nickname` (up to 24 characters), `description` (one line, up to 120), and the booleans `watched` and `alert_on_rest`. The optional `species` is a slug or `null`. Omitting it clears the species selection. A null or empty string clears either text field. Line breaks become spaces, control characters are dropped, and clearing every field deletes the note. An unknown session returns `404` and an invalid body returns `400 invalid_note`. The stream sends the whole map as `notes` on connect and on each change. On the viewer, `GET /notes` and the `notes` events include the nickname, star and species. The description is visible only at `remote_view.detail: full`. The viewer omits `alert_on_rest` and returns `405` for writes |
| `POST /sessions/:id/controls/{stop,restart}` | Owner or UI token, header `Idempotency-Key` (8–64 of `A-Za-z0-9_-`, one per click), body `{ "instance": <the 16-hex process token from GET /controls> }`: stop the session's agent process, or stop it and open the same conversation in a new terminal window ([click-panel-and-controls.md](click-panel-and-controls.md)). Claude Code in this release rejects new stop and restart requests with `409 not_declared`. Only for a control the adapter declares, for a top-level session that is not at work, whose process is the agent's own with a terminal of its own (restart: in a recognised terminal). `202 { request }` when accepted (the steps follow; their outcome is sent as `controls`), `200 { request }` for the same key again, `400` `idempotency_key` or `instance`, `404` for an unknown session (before the body is read), `409` with the reason it cannot be asked now (`not_declared`, `not_active`, `at_work`, `has_children`, `host_not_terminal`, `app_owned`, `no_tty`, `ssh`, `identity_unverified`, `folder_missing`, `unsupported_platform`, `busy`, `instance_changed`, `idempotency_key_reused`). The viewer answers `405` |
| `POST /services/:agent/controls/{start,stop,restart}` | Owner or UI token, header `Idempotency-Key`, body `{ "instance": <the 16-hex token from GET /controls> }` (not needed for `start`): run a background service's own command ([click-panel-and-controls.md](click-panel-and-controls.md)). `202 { request }`, `200 { request }` for the same key again, `400` `idempotency_key` or `instance`, `404` for an unknown control, `409` with the reason (`not_declared`, `unsupported_platform`, `busy`, `status_unreadable`, `status_shape_unknown`, `identity_unverified`, `run_in_progress`, `run_due_soon`, `instance_changed`, `idempotency_key_reused`). The viewer answers `405` |
| `POST /controls/start` | Owner or UI token, header `Idempotency-Key`, body `{ "agent", "cwd" }`: open a new session of the agent in that folder in a new terminal window, with an id the daemon chooses and no prompt. `202 { request }`; `400 folder_missing` (not an existing absolute folder); `409` `not_declared`, `unsupported_platform`, `hooks_missing` (no hook of that agent ever reached the daemon, so nothing could confirm the start) or `busy` |
| `GET /controls` | The lifecycle controls: `{ requests: [{ id, control, agent, session, status, step, requested_at, resolved_at, reason, evidence }] (the 20 newest), available: { <session>: { controls: ["stop", "restart"], instance } }, start: { agents, folders } }`. `status` is `requested`, `sent`, `confirmed`, `failed` or `timeout`; `step` follows a restart (`stopping`, `stopped`, `starting`, `recovered`) or a start (`launching`, `bound`); `session` is null for a start until it is bound; `reason` names why nothing (more) was done (`identity_unverified`, `app_owned`, `no_tty`, `inventory_mismatch`, `inventory_unavailable`, `instance_changed`, `signal_not_permitted`, `still_running`, `terminal_not_opened`, `no_process`, `no_first_signal`, `daemon_restarted`, `internal`, `command_failed`, `command_timeout`, `not_confirmed`, `service_not_installed`, `status_shape_unknown`, `status_unreadable`, `run_in_progress`, `run_due_soon`); `evidence` holds times and counts only (`signalled_at`, `instance_gone_at`, `session_end_signal`, `descendants`, `leftover_descendants`, `bound_at`, `new_instance_started_at`, `after_daemon_restart`, `exit_code`, `command_done_at`, `confirmed_at`). A request of a background service has `service` set and `session` null, and `step` `running_command` then `confirming`. `available` lists the sessions that can be stopped or restarted now with the token of the process the daemon saw; `start.folders` the folders of known sessions (at most 12, newest first); `services` the declared background services found on this machine, `[{ agent, state: "running" | "stopped" | "unknown", controls, instance, note }]`. Not on the viewer |

Outside `/v1`, `GET /` and the files next to it serve the built browser UI (no token, a strict Content-Security-Policy); `404 ui_not_built` until `npm run build:ui` has run.

Rules: inputs are validated against the schemas, strings are control-character-stripped and truncated, `Host` must be loopback, no CORS headers, responses never echo raw input.

Both brief dismissal and session opening check the URL-encoded session ID before reading the body. Unknown or undecodable IDs return `404 not_found`. A malformed or non-object body returns `400 invalid_json` and an invalid brief ID returns `400 invalid_brief_id`. The 16 KiB request limit applies to these routes and MCP. Oversized requests receive `413` and the connection closes.

### Channels

`GET /v1/channels` returns the same [snapshot](../schemas/channels.schema.json) as the additive `channels` server-sent event on `GET /v1/stream`. Supply the owner or UI token on the local listener, or a paired device token on the read-only viewer. A successful read returns HTTP 200. Both arrays are present even when empty.

```text
event: channels
data: {"mcp_servers":[],"connectors":[]}
```

Replace **both arrays** on each event, including on reconnect. Both listeners send a snapshot on connection, when activity or connector listings change and when screen sharing changes. Connector verification updates `last_seen_at` at most once a minute. Older clients can ignore this event. With an older daemon that omits it or returns `404` for the read, start with the empty snapshot above. The session event and hook envelope versions are unchanged.

- `mcp_servers` lists up to 128 servers [observed by hooks](data-access.md#observed-mcp-servers). Each row has `server`, `agents`, `active_sessions`, `last_seen_at`, `last_failed_at`, `failure_count` and optionally `last_succeeded_at`. Several calls on one server count once per active session. An unseen outcome has a null timestamp. Only a success later than the last failure clears its alert. A retry leaves it open. The count survives recovery until eviction or daemon restart.
- `connectors` lists `id`, `name`, `agent`, `created_at` and nullable `last_seen_at`. It contains no tokens or hashes. The viewer cannot use connector management or service controls.

The same visibility rules apply to reads and every stream snapshot.

| Listener and `remote_view.detail` | `privacy.screen_share_mode` off | Sharing on |
| --- | --- | --- |
| Local | Normalized server slugs and registered connector identities | Masked |
| Viewer at `status` (default) | Masked | Masked |
| Viewer at `targets` or `full` | Normalized server slugs and registered connector identities | Masked |

In a [masked snapshot](../schemas/examples/channels-status.json), the server becomes `mcp-1`, the connector name becomes `Connector 1` and its custom agent becomes `connector-1`, numbered within their lists. Built-in companion slugs `claude-duet`, `dots` and `muse` remain visible. Server `agents` retain only known adapter IDs. Counts, times and connector IDs remain available. During sharing the local connector list and creation response also mask connector identities. Use the opaque ID for local revocation because numbered aliases can change.

### Viewer listener (server mode, off by default)

**Brief visibility.** At `remote_view.detail` levels `status` and `targets`, the viewer omits `briefs`. At `full` it includes only explicit briefs and sets `open_url: null` and, for a suggested task, `task.cwd: null`. The task prompt, available choices and any `decided` selection remain visible read-only. Transcript excerpts never reach the viewer. Screen sharing suppresses all briefs even at `full`. The viewer omits `trusted_open_hosts`, `allowed_url_schemes` and `agent_names` from settings and rejects connector management with `405`.

A paired viewer receives `405` for `POST /v1/sessions/:id/briefs/decide`, `POST /v1/decisions/poll` and `POST /v1/mcp`. It has no queue read route, so `GET /v1/decisions` returns `404`.

When the daemon runs on a server and is watched from a phone or tablet, it can open a second, **read-only** listener. It stays off unless its bind address is given on the command line: `config.json` cannot enable it; loopback and private addresses (RFC 1918, `100.64.0.0/10`, `fc00::/7`) are accepted with a warning that a plain LAN address is unencrypted, and wildcard and public addresses are refused. A bind failure is logged and retried and never stops the app. It serves the UI's static files, `GET /health`, `GET /sessions`, `GET /attention`, `GET /channels`, `GET /notes`, `GET /stream`, `POST /pair` and `/push` (the device's own web push: `GET` answers `{ key, subscribed }`, the daemon's VAPID public key in base64url and whether this device has a subscription; `PUT` with the browser's subscription JSON `{ endpoint, keys: { p256dh, auth } }` sets it, refused with `400` `subscription_endpoint` unless the endpoint is an https address of Apple's, Google's, Mozilla's or Microsoft's push service, or `subscription_keys`; `DELETE` removes it; each answers `{ subscribed }`); a write route of the main API gets `405` and anything else `404`, so this listener cannot inject an event, open a session or change a setting. Each device exchanges a short-lived pairing code at `POST /pair` for its own viewer token. All other viewer API routes, including `GET /health`, require that token in the `Authorization` header. The viewer UI reads the stream with `fetch` to keep the token out of the URL. The settings tab lists paired devices and can revoke their tokens. What the viewer may show follows `remote_view.detail`: `status` (default) sends the name tag (nickname or project folder name), state and waiting reason; `targets` adds the waiting target. `full` adds tool detail, the user description and the explicit briefs described above. The session `cwd` is always null. Reach the listener over an SSH tunnel or a private network you install (WireGuard-class, for example Tailscale); it is not meant for the public internet and does not terminate TLS. A proxy on the same machine may serve it over HTTPS (`tailscale serve --bg http://127.0.0.1:<viewer port>` gives `https://<machine>.<tailnet>.ts.net`): `--viewer-host <that name>` makes the viewer accept it as `Host` (with or without `:443`) and the origin `https://<name>`, and pairing then shows `https://<name>/`; web push needs such an address. The stream's `notification` events (above) go to the viewer at its detail level also while `notifications.channels.desktop.enabled` is false, and with web push to each subscribed device. Implemented 2026-10-27 (moved ahead of packaging): `agent-office daemon --viewer <address>[:<port>]` (default port 47650; `npm run app -- --viewer <address>` passes it to a daemon the app starts; a failed bind is logged and retried every 30 s). The owner gets a pairing code from `POST /v1/viewer/pair-code` on the main API (owner token only; `agent-office pair` and the tray's "기기 연결…" use it): eight characters without look-alikes, valid five minutes, once; at most three wait; five wrong codes from one network address lock that address out for 30 s (`429`), so nobody on the network can spoil the owner's code by failing on purpose. `GET /v1/viewer/devices` lists paired devices and `POST /v1/viewer/devices/<id>/revoke` removes one and ends its streams at once; both are owner-only on the main API. Devices survive restarts (only the token's SHA-256 is stored) and are forgotten after 30 days without use. The viewer accepts at most 64 connections and four streams per device. The viewer serves `GET /mode.json` (`{ "mode": "viewer" }`, so the page knows to ask for a code) and `GET /v1/sessions/<id>/resume` (`{ command }`: the resume command without the folder, for the card's "continue on the computer"); `GET /v1/health` there answers `{ version, machine, detail }`. At `status` the wait's target and the tool detail are empty, at `targets` the wait's target is sent, at `full` the detail too; `cwd` is always null. The viewer's `usage` and `limits` routes are not served yet (they wait for the lobby board).

## `emit` CLI

```bash
agent-office emit --agent cron-script --session nightly-backup --state working --detail "nightly backup" --ttl 120
agent-office emit --agent cron-script --session nightly-backup --state done --outcome completed
agent-office emit --agent cron-script --session nightly-backup --state error --outcome failed --detail "exit 3"
agent-office emit --agent dots --session design-review --state waiting_user --reason input \
  --brief "Two layouts are ready for review." --headline "Design review" \
  --open-url https://chatgpt.com/ --task-agent claude-code --task-cwd "$PWD" \
  --task-prompt "Compare the two layouts."
```

Use `--brief <text>` to attach a note. The optional `--headline`, `--open-url` and `--task-prompt` flags require `--brief`. The optional `--task-agent` (any valid [task agent slug](#session-briefs)) and `--task-cwd` require `--task-prompt`. These describe the suggested task. The reporting session uses `--agent` and, optionally, `--cwd`. The CLI sanitizes brief text and rejects invalid links before delivery or local spooling. Its link check uses the built-in schemes. For custom app schemes, send the brief to the configured daemon directly.

`emit` reads the token itself, asks the daemon to prove it holds the token before sending (as the hook does), and spools like a hook when the daemon is down, unreachable or busy; the daemon takes spooled events on its next drain. A session that only ever reports via `emit` goes `unknown` after its `ttl_s` and is ended after `unknown_gone_s`.

Every report requires `--agent` (slug), `--session` and `--state`. For `waiting_user` and `waiting_dependency`, supply `--reason` (`approval`, `input`, `child`, `tool` or `schedule`) and optionally `--target`. Other options include `--detail`, `--ttl <seconds>`, `--outcome completed|failed|interrupted|cancelled`, `--parent`, `--origin`, `--cwd`, `--project` and `--ended` (lifecycle `ended`). Like the hook, `emit` reads the token once more and resends after a `401`. The exit code is 0 for delivery or spooling, 1 for refusal or an unreadable reply, and 2 for bad arguments. Errors go to stderr. Success prints nothing.

## Local MCP

Configure a local MCP client to launch `agent-office mcp` over stdio. From a source checkout the equivalent command is `node packages/cli/bin/agent-office.mjs mcp`. Send one UTF-8 JSON-RPC 2.0 message per line, up to 16 KiB excluding the line ending. The proxy verifies the daemon on the same socket it uses to forward each request. With the daemon down, initialization and tool discovery still work, but tool calls return `daemon_unavailable`.

Direct HTTP clients can use `POST /v1/mcp` on loopback with the owner bearer token and a single JSON-RPC object of at most 16 KiB. A UI token gets `403`. The viewer listener returns `405`. Use `tools/list` for the argument schemas and `tools/call` with an `id` to invoke a tool.

| Tool | Arguments and result |
| --- | --- |
| `office_status` | Pass `{}` for activity, unread counts, schedules, limits and today's tokens. It never returns brief text. Screen sharing also removes project names and brief counts. |
| `office_post_brief` | Supply `agent`, `session` and `text`. Optional fields include `choices`, `headline`, `open_url`, `task_prompt`, `task_agent` and `task_cwd`. `task_agent` accepts the same slugs as `task.agent`. Both `task_agent` and `task_cwd` require `task_prompt`. Unless you set `state`, a link, draft or set of choices selects `waiting_user` and other reports use `idle`. Success includes `brief_id` and `total_briefs`. |
| `office_poll_decisions` | Same arguments and result as [polling over HTTP](#multiple-choice-replies). Defaults to consuming the returned replies. |
| `office_dismiss_briefs` | Supply `session` and optionally `brief_id`. Omitting the ID clears the stack. Success includes `remaining`. |

## Remote MCP and JSON webhooks

The optional connector listener has its own port and credentials. A self-hosted workflow, an open-source agent or a SaaS service can send reports without access to the owner API or the phone viewer. For tools such as n8n, Dify, Activepieces and Windmill, configure an HTTP step to send the JSON below. Live integrations with individual products are **unverified**.

### Set up a connector

Start the daemon with a dedicated port. From a source checkout, substitute `node packages/cli/bin/agent-office.mjs` for `agent-office`.

```bash
agent-office daemon --mcp-port 47651
# In another terminal
agent-office mcp-connector create "Build bot" --agent build-bot
agent-office mcp-connector list
```

The listener is off by default and binds only to `127.0.0.1`. Local senders can use `http://127.0.0.1:47651`. For a remote sender, run `agent-office daemon --mcp-port 47651 --mcp-host reports.example.org` and configure an HTTPS reverse proxy for that DNS name to forward **only to the connector port**. The flag neither starts a tunnel nor terminates TLS. See [request checks and token handling](privacy-security.md#connector-security).

Creation prints private MCP and webhook URLs, a sample request and assistant instructions. Save them securely. Use `agent-office mcp-connector revoke <id>` or **Settings → Remote connectors → Revoke** to disconnect.

Manage credentials on the main loopback port, even when a proxy serves the connector port. Only the owner can use `POST /v1/mcp/connectors`. Both owner and local UI tokens can use `GET /v1/mcp/connectors` and `POST /v1/mcp/connectors/:id/revoke`.

### Send a report

Send one JSON object of at most 16 KiB. Use `Authorization: Bearer <token>` on the short paths, or use the token in the path for clients that cannot set a header. There is no `/v1` prefix on this port.

| With bearer header | With path token | Body |
| --- | --- | --- |
| `POST /mcp` | `POST /mcp/:token` | One JSON-RPC 2.0 request. Use `tools/list` and `tools/call` as in [local MCP](#local-mcp). |
| `POST /events` | `POST /events/:token` | One plain JSON report. Send the brief fields, including optional `choices`, at the top level or inside `brief`. |
| `GET /decisions` | `GET /decisions/:token` | Peek with optional `session` and `limit` query parameters. |
| `POST /decisions/poll` | `POST /decisions/poll/:token` | Same optional JSON body as [local polling](#multiple-choice-replies). |

Connector HTTP and MCP polls, including `office_poll_decisions`, can see and consume only that connector's replies. The daemon checks both the recorded connector ID and current session ownership before applying the limit or acknowledging a reply. Supply the original session name. Results also use that name without the internal prefix. Each poll, including a peek, counts toward the connector rate limit.

A webhook can send just `{ "state": "working" }`. To request a review, send a brief with a link or a suggested task.

```json
{
  "session": "review-42",
  "project": "payments",
  "waiting_reason": "approval",
  "headline": "Review requested",
  "text": "The staging checks passed. Review the deployment plan.",
  "open_url": "https://review.example.org/changes/42",
  "task": { "agent": "goose", "cwd": "/work/payments", "prompt": "Review the rollback plan." }
}
```

- **Webhook defaults.** A top-level field set to `null` counts as omitted except for `choices`, which must be an array when present. `session` defaults to `"default"`. If `state` is omitted, `choices`, `open_url` or `task` selects `waiting_user` and other reports use `done`. For waits, `waiting_reason` defaults to `input` for `waiting_user` and `tool` for `waiting_dependency`. A `target` is optional. A brief requires non-blank `text`, including when sending a headline, link or task. Success returns `202 { "ok": true, "session": "review-42" }` for this example.
- **Remote MCP.** `office_post_brief` requires `session` and `text`, with the same flat task fields and state defaults as local MCP (`idle` without choices, a link or a draft). `office_status` reports only this connector's active sessions and counts. It omits brief counts while sharing. `office_dismiss_briefs` acts only on the connector's own sessions.
- **Both transports.** The daemon fixes `agent` to the connector's registered slug, sets `origin: "external"` and stores the session as `mcp:<id>:<session>`. Use the original session name in connector calls. A `working` report defaults to `ttl_s: 1800` (30 minutes). Reuse a stable session name to update the same character. Both transports share the [connector limits](privacy-security.md#connector-security).
