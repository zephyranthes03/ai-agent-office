---
summary: Session previews, multiple-choice brief replies, link confirmation, Staged Dispatch, connector revocation, desktop opening, the phone bottom sheet and controls.
read_when: You implement the hover card, the detail panel or the phone bottom sheet, add an open-session means or a control to an adapter, or change how control requests are confirmed.
---

# Click panel and controls

Point at a character or row to preview the session. Click to pin it in the detail panel. **Open session** takes you to the original tool when available. Control buttons appear only for controls the adapter declares.

## Preview card

- Point at a row or character, or focus a character with the keyboard, to see the name tag, state, elapsed time and last signal. The [brief preview](ui-boards-and-labels.md#briefs-at-a-glance) lets you page through notes without changing the pinned session.
- A click or Enter pins it as the detail panel beside the scene, which never covers the scene. On a phone a tap opens the same card as a bottom sheet; closing it returns to where the user was.
- A character being looked at stops moving, and new events never change which session an open card or panel shows.

## Detail panel

The pinned `#detail-panel` places the unread stack (`#detail-briefs`) just below the session header. Each note shows its source, relative time, optional headline and full body with line breaks. The stack disappears when empty or during screen sharing.

- **Dismiss (×)** removes one brief. **Clear all** removes the session's whole stack. Both use `POST /v1/sessions/:id/briefs/dismiss`, with `{ "brief_id": "review-1" }` for one or `{}` for all. The badge and row counts update after dismissal. An external session waiting for you without a local process returns to `idle` when you dismiss its last brief.
- **Open original brief ↗** opens a trusted web or app link directly. For other HTTPS links the button names the host, for example **Open original (review.example.org) ↗**. Check the full domain and URL in the inline dialog. Choose **Cancel**, **Open once** or **Trust domain & open**. The last option saves the host and trusts its subdomains via `PATCH /v1/settings`. If saving fails, the link stays closed.
- The card sends only `brief_id` to `POST /v1/sessions/:id/open`. The daemon looks up the stored link and applies the [link rules](privacy-security.md#brief-content-and-links). The card reports success for `means: "link"` and shows **Opened the session instead.** if another action succeeds, such as bringing the app forward. A failed request or `means: null` shows an error.
- **Open session** on the pinned card shows the same confirmation for an untrusted link on the newest brief. A plain session request without a brief ID, including a notification click, can open only a trusted link from the newest explicit brief. While screen sharing, the daemon skips every brief link. If the link is skipped or fails, it tries the usual session actions. The viewer cannot open or dismiss briefs.

On selecting a local session, **Session details and notes** (`<details id="session-details">`) starts collapsed if briefs are present. Otherwise it opens so the session facts and note editor are immediately visible. Stream updates for the same selection preserve the user's choice. The viewer and scheduled-task stand-ins hide the foldout and show read-only facts. The panel includes the state, project, tool or waiting target and timing when available.

### Multiple-choice replies

A sender can offer up to four choices on an explicit brief. Select one label on the local card to reply. There is no free-text input. Once the daemon confirms the selection, the card marks it with a check, disables the options and shows **Reply queued** with the chosen label. This confirms the office recorded your choice. The sender may still need to collect it. Replying leaves the brief unread and the session state unchanged.

Approval waits never show reply buttons, even if a later message asks for input while permission is still pending. Use **Open session** to review permissions in the original tool. Local excerpts have no choices. A read-only viewer at `full` detail can show disabled choices and the selected label. Screen sharing hides the stack, aborts in-flight replies and clears recorded selections.

The office sends no outbound callback. The owner or originating connector can [poll replies](events.md#multiple-choice-replies) with `office_poll_decisions` or the corresponding HTTP endpoint for up to 15 minutes. If you dismiss the brief before the sender collects your reply, the sender will miss it.

### Staged Dispatch

A suggested `task` can name any [agent slug](events.md#session-briefs) in `task.agent`. The card shows the target (Claude Code by default), the folder if supplied and a read-only draft. Review the draft before copying it.

- **Copy prompt** copies `task.prompt` to the clipboard. For targets without local start support, such as OpenCode, pi, Goose or Aider, open the CLI yourself in the displayed `task.cwd` if appropriate, then review and paste. Codex, drafts without a folder and the read-only viewer also offer copy only.
- **Copy prompt & open local session** first copies the draft. Only after that succeeds does the local UI request a blank terminal session with `POST /v1/controls/start`. The body contains just `agent` and `cwd`. This requires a folder and a target that declares session `start` and appears in `GET /v1/controls` under `start.agents`. Currently only Claude Code qualifies. The daemon checks the folder and hook delivery before launching.

The office never injects or runs a prompt. You decide whether to paste and submit it in the original tool. Approvals stay there too.

## Remote connectors

Open **Settings → Remote connectors** in the local `#settings-dialog` to see each connector's name, agent slug and last activity. **Revoke** immediately disconnects both MCP and webhook access for that token. It takes effect independently of **Save** and closing the dialog cannot undo it. To reconnect, [create a new connector](events.md#set-up-a-connector) and update the sender. The list is hidden during screen sharing and unavailable on the viewer.

## Open session

Each tool supports some of the means below. The adapter implements the supported ones, and when several are available they are tried from most to least precise.

| Means | Description | Verified for |
| --- | --- | --- |
| `session_link` | Try a validated desktop or web link. A sender can supply a brief link. | The desktop opener also supports Claude app Code session links and Codex thread links. |
| `cli` | Run the resume command with the session ID in a new terminal | `claude --resume <session-id>` and `codex resume <SESSION_ID>` exist (checked with `--help` on 2026-10-19) |
| `api` | Use an API or app-server protocol of the tool | Unverified. Codex app-server exposes `thread/read` and `thread/resume`, but resuming makes the client an active participant |
| `focus_window` | Bring the already open terminal or tmux window to the front | Window focus by PID follows the CodexBar approach; tmux pane focus is our addition. See [notifications.md](notifications.md) |

The phone viewer can show a resume command to use on the computer. It receives no brief links or task folders. See [viewer access](events.md#viewer-listener-server-mode-off-by-default).

Window focus and terminal activation are OS-specific and live behind the platform layer.

### Personal assistants on macOS

The office accepts explicit reports for three personal assistants. Their only declared actions are opening a link and bringing an app forward. For a report with neither a process nor a terminal, the desktop tries the installed app at its fixed path if no brief link opens.

| Assistant | macOS app |
| --- | --- |
| Claude Duet (`claude-duet`) | `/Applications/Claude Duet.app` |
| OpenAI Dots (`dots`) | `/Applications/ChatGPT.app` |
| Meta Muse (`muse`) | `/Applications/Muse.app` |

The sender cannot choose the bundle path. Activating the app alone does not identify a conversation. Navigation to a specific conversation in these apps is **unverified**.

## Controls

Each control is a distinct action and is never merged with another.

| Control | Meaning |
| --- | --- |
| `pause` | Stop the work and keep its state. Can be resumed |
| `resume` | Continue paused work |
| `interrupt_turn` | Stop only the current response or tool call; the session stays alive |
| `cancel` | End the work itself |
| `rerun` | Run the same work again. May create a new session |
| `stop` | End the agent's process. The conversation stays and can be opened again. Not while the session is at work |
| `restart` | Stop the process, then open the same conversation in a new terminal window |
| `start` | Open a new session of the agent in a folder, in a new terminal window, with no prompt |

`pause` to `rerun` act on a turn; `stop`, `restart` and `start` act on the agent's process (below).

Three rules that keep different things apart:

- **Stopping the animation is not stopping the work.** The screen pause button only freezes the picture and uses a different place and wording than work controls.
- **Disabling a schedule is not interrupting the current run.** Scheduled tasks show "turn off from the next run" and "stop the current run" separately.
- **Approvals stay in the original tool.** Open the session there to approve or reject a request.

## Adapter declaration

An adapter declares what it supports. This is the shape:

```json
{
  "id": "example-agent",
  "open": ["session_link", "cli", "focus_window"],
  "controls": ["interrupt_turn", "cancel"],
  "schedule": ["disable_next"]
}
```

(The planning record used the key `adapter`; the schema names it `id`. Real descriptors also carry strategies, tool classes and permissions — see the `descriptor.json` shipped with each adapter.)

The card shows only controls declared by the adapter. In this release Claude Code declares `start`. Use **Open session** to manage an existing conversation in its terminal. **Hide from list** hides its entry until new activity arrives. Hiding a session leaves its process running.

## Starting a Claude Code session

**Start.** The list's "New session" asks for the agent and a folder (the folders of the sessions the office knows, or another absolute path). The daemon accepts a start only after hooks from that agent have reached it, because a hook confirms the start. The daemon chooses the session's id, opens a new window in the terminal app of the latest terminal session (iTerm2, otherwise Terminal.app), and the start counts as done when the new process reports that id. The new session waits by the office's front until its first prompt.

**After a daemon restart** the daemon settles the requests it was waiting on from what it finds, before it checks any process: a stop whose process is gone is done; one whose process still runs, and a restart whose window had not opened, are reported as interrupted. It sends no signal and opens no window again.

Not on the phone viewer: its listener answers `405`.

## Background services

OpenClaw's and Hermes's gateways, OpenCode's background server and Codex's app-server daemon can be started, stopped and restarted from their agent's line in the schedule list, on macOS. The tool's own command does the work; the office never signals these processes. Each button asks once more.

| Service | Identified by | Counts as stopped | Counts as running |
| --- | --- | --- | --- |
| OpenClaw gateway | its launchd job, which must be the process its status names | status stopped, process gone, job unloaded | a new process and the gateway answering its connection check |
| Hermes gateway | its launchd job, with the gateway process below it | status not running, both processes gone, job unloaded | a new gateway process |
| OpenCode server | the process listening on the port its status names | status `stopped`, process gone | a new process |
| Codex app-server daemon | the process holding its log file open | no daemon to connect to, process gone | a new process |

**Protecting scheduled runs.** Stop and restart are refused while one of that agent's scheduled tasks is running or due within 10 minutes, and the line says why. A Codex thread at work does not refuse them, and the confirmation says every thread of the daemon stops with it. OpenClaw's own command refuses to stop a running gateway unless told it is meant, so the office passes `--force` after the confirmation.

**Time limits.** A command may run for a limit set per service (Hermes up to 32 minutes, because it lets runs in flight finish first); after a limit the request reports that, and nothing is retried. The office checks what happened after the command returned, so a command that exits cleanly with the service unchanged is reported as not done. After a daemon restart an open request is settled from what is found and no command runs again. Codex's updater keeps running after its daemon stops; the office leaves it alone.

## Control request flow

1. Pressing a button creates a request bound to the target session ID, locks the button, and shows "requesting" on the character and on the boards.
2. The state changes only after the tool's response or a state event confirms the result. Pressing the button is never shown as success by itself.
3. On failure or timeout, the reason is shown and the previous state is restored.

Requests and their outcomes are stored for the History sub-tab ([storage.md](storage.md)); the lifecycle controls' requests are also sent on the stream as `controls` ([events.md](events.md)), so the card, the list's chip and the start form show the daemon's word, not the click.

## Duplicate and misclick prevention

- The target is the session ID, never a screen position or character order.
- A session with a pending request accepts no new request. Every request carries a unique key so it is never processed twice.
- Right before sending, the daemon re-checks that the session is still alive and is the same session the panel was opened for. If not, the request is blocked and the panel is refreshed.
- `rerun`, `cancel`, `stop` and `restart` ask for one extra confirmation.

## Related

- The same rules apply in the control tab: [control-tab.md](control-tab.md)
- Notification click opens the Queue sub-tab and can open the session: [notifications.md](notifications.md)
