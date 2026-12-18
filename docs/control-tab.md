---
summary: The control tab beside the game screen: seven sub-tabs that show the same data as tables and lists and host every editing action.
read_when: You implement or change a sub-tab, or need to know where a setting or action lives.
---

# Control tab

The office currently fits on one screen. The canvas sits beside a side panel with six session tabs (Needs you, Working, Resting, Waiting room, All and Home). Expand Usage for subscription limits and token counts or Schedule for tasks and background services. The local screen has a language selector, a per-session character picker and a Settings dialog, opened from the button at the end of the top bar. The dialog changes the office language, how sessions get their characters, whose name tags show, the needs-you light, the notification sound, finished-turn notifications, and when colleagues stroll and go home. It saves them to `config.json` through the local settings API, and every open screen follows at once; it reports a save only after the daemon confirms it. The read-only viewer does not offer it.

## Planned Control tab

A later milestone adds a dedicated Control tab for searching records and managing the office. Its seven planned sub-tabs include Servers and History.

| Sub-tab | Shows | Actions |
| --- | --- | --- |
| Sessions | Every session: agent kind, nickname and description, project, room, state, waiting reason, elapsed time, tokens | Sort and filter, edit description, open session, declared controls |
| Queue | The attention list: sessions that need you (approval or input wait, longest first; then failed turns, lost sessions), and below them sessions ready for the next instruction | Open session, snooze notifications, dismiss a lost entry |
| Usage | Observed subscription windows and reset countdowns, plus deduplicated token counts by service, project or model, highest count first. `≥` marks incomplete totals. | Choose `1d`, `7d` or `30d`, change grouping, set warning threshold |
| Servers | Local LLM servers and loaded models, memory and GPU, agent process liveness | Refresh |
| Schedule | Scheduled tasks per tool, next run, last result, missed runs | Disable schedule (where supported), open the result session |
| History | State changes, control requests and results, notification history | Search, inspect failure reasons |
| Settings | Head labels, space classification rules, character mapping, notification channels, paired viewer devices (server mode), adapter connection status, hook install and remove | Edit, revoke a paired device |

Usage rules are in [usage-and-cost.md](usage-and-cost.md); history storage in [storage.md](storage.md).

## Planned interactions

- **Linked with the game screen**: selecting a row highlights the matching character on the game screen, and clicking a character can jump to its row here.
- **Same rules as the click panel**: control buttons, the "requesting" indicator, and duplicate prevention follow [click-panel-and-controls.md](click-panel-and-controls.md).
- **Adapter status**: Settings shows each adapter as connected, disconnected, or not installed. Sessions of a disconnected adapter are shown as `unknown`.
- **Shortcuts**: the menu-bar mini window and notifications open the Queue sub-tab directly. See [notifications.md](notifications.md).

## Planned Sessions columns

Every column in the Sessions table comes from a standard event field or from local storage; the control tab never reads agent logs directly.

| Column | Source | Notes |
| --- | --- | --- |
| Agent kind | event `agent` | Shown with the species icon from the character mapping |
| Nickname, description | user data in local storage | Edited here or in the click panel; kept by session ID or scheduled-task name ([storage.md](storage.md)) |
| Project | event `project` | Folder name only |
| Room | classification result | See [spaces.md](spaces.md); v1 is always the office |
| State | reducer output | Meanings in the [overview](overview.md) glossary |
| Waiting reason | event `waiting_on` | `reason` and `target`, shown only in waiting states |
| Elapsed time | time since the last state change | Measured by the daemon, not by the agent |
| Tokens | aggregated `tokens` | Deduplicated as described in [usage-and-cost.md](usage-and-cost.md) |
| Last result | event `result` | Kept after the session returns to `idle` |

Hidden fields follow the screen-share mode of [ui-boards-and-labels.md](ui-boards-and-labels.md): when it is on, description, tool target, and project name are hidden here as well.
