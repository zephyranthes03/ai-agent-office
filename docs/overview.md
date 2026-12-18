---
summary: An introduction to the office, session briefs, personal assistants, the character model and shared terminology.
read_when: You are new to the repository, or you need the canonical meaning of a term used in other docs.
---

# Overview

A local, open-source (MIT) tool that shows Claude Code, Codex, OpenCode and pi sessions as animal colleagues in an idle-game office. It also monitors OpenClaw and Hermes schedules and services, shows usage and quota, and notifies you when an agent needs you or finishes a turn.

- **Cozy Diorama v5 Bento Studio.** Each session appears as a round animal colleague. Assistants take priority on the raised VIP concierge deck. Solo projects share an **Open desk** and [Bento team rugs](spaces.md#team-desks) merge into eight-seat islands for larger teams. Colleagues can pass an envelope when delegating work or returning it.
- **Attention and activity.** [Notifications](notifications.md) flag input and approval waits, failed or lost turns and missed runs. The summary bar shows who needs you, who is working or taking a break, and the latest available quota and token counts.
- **Openness**: both the agent side (standard events) and the art side (character packs, room packs) are open formats, so the community can fill in the game while the maintainer focuses on daemon and adapter quality.
- **Self-contained**: no feature requires another monitoring app to be installed. External tools attach only as optional extensions.
- **Platform**: the core (daemon, standard events, adapters, web screen) is platform-neutral. Only process lookup, window focus, notifications, and sleep prevention are implemented per OS. The daemon can also run headless on a development server and be watched from a phone or tablet through a read-only viewer, with phone push as the notification channel (server mode, after the first release; [events.md](events.md)).
- **Briefs and privacy.** The office reads agent metadata by default. Opt in with `privacy.show_briefs` for memory-only Claude Code and Codex excerpts. Explicit briefs are stored separately. See [privacy and security](privacy-security.md) for what a paired viewer can receive.
- **Personal assistants.** Meta Muse, Claude Duet, OpenAI Dots and custom workflows check in through explicit reports. Send a brief with `agent-office emit --brief`, [local MCP](events.md#local-mcp) (`agent-office mcp`) or a [remote MCP or JSON webhook connector](events.md#remote-mcp-and-json-webhooks). Deep-linking to a specific conversation in a macOS assistant app is **unverified**.
- **Collaborative briefs.** Hover to page through unread notes. Pin a card to check a link, [review a draft](click-panel-and-controls.md#staged-dispatch) or [answer a multiple-choice question](events.md#multiple-choice-replies). Pick one of up to four fixed options. The sender has up to 15 minutes to collect your reply. Tool and shell approvals always happen in the original tool.


Every agent is normalized into one standard event stream; the screen and the notifier only see that stream. See [events.md](events.md).

## How this differs from existing tools

Game screens and usage dashboards each exist. No tool combines the two and gathers several agent kinds on one screen.

| Tool | What it does | Gap |
| --- | --- | --- |
| [Pixel Agents](https://github.com/martinmunozhr/pixel-agents) | VS Code extension; shows agents as pixel-art office characters | Claude Code only; waiting and completion are detected by heuristics that are often wrong; no usage or cost |
| [CodexBar](https://github.com/steipete/CodexBar) | macOS menu bar app and CLI (MIT). Quota, reset time, cost estimate, and outage status for 100+ services. Agent Sessions lists Codex, Claude Code, and pi sessions and focuses their windows | Approval-wait state, tmux pane focus, and history are explicit non-goals; no game screen; no Hermes or OpenClaw |

The office combines hook-based tracking across agents with approval-wait notifications and [subscription limits and token counts](usage-and-cost.md) from local records.

## Character model

Each session has a character. By default the session ID picks one of eight animal species and its colours, so even three Claude Code windows can be told apart. Set `scene.cast` to `per-project` to group characters by project or `per-agent` to recognize tools by species. A session that needs you or runs long always has its own character.

| Game concept | Maps to | Example |
| --- | --- | --- |
| Species | Session (default), project or agent kind | The [per-agent defaults](customizing.md#agent-names-and-brief-links) are cat for Claude Code, otter for Codex, fox for Claude Duet, bird for OpenAI Dots and rabbit for Meta Muse. For unmapped kinds the UI hashes the agent slug to choose one of the eight species. A species chosen on the card wins. |
| Individual | One session (`session`) | The cat working on ai-pii |
| Child | Subagent (`parent` set) | Follows its parent, disappears when done |
| Desk group | Project folder (`cwd`) | A Claude Code cat and a Codex otter in the same repo sit side by side |

- **Telling individuals apart**: the character, its colours, name tag, and props are derived from the session ID and stay the same for that session. The name tag shows the project folder name.
- **Life cycle**: session start = arriving through the door, session end = leaving, resume = the same individual arriving again.
- **State**: see the glossary below. Spawning a subagent is not a state; it is the event of a child appearing (a first event with `parent` set).
- **Always-on agents** (Hermes, OpenClaw): one messenger conversation is one individual. Where there are no per-conversation events, start with one process = one individual.
- **Role props**: Codex records subagent roles (explorer, reviewer, worker) and the guardian auto-approval review, so these can be shown as role props or a guard character.
- **Entry-point props**: Claude Code's `entrypoint` (`claude-desktop`, `claude-vscode`, `sdk-ts`) distinguishes where a session was opened.

## Screen at a glance

- **[Rear wall](ui-boards-and-labels.md#boards).** The VIP count and Inbox open **Needs you**. Click the **Monthly flow** whiteboard for records, **MCP Channels** for observed servers, connectors and services, or the **Schedule** corkboard and live clock for upcoming runs. The two-tier trophy cabinet opens monthly rewards and **Home**. The wooden **Usage & Quota** console opens limits and token counts.
- **[Studio floor](spaces.md#arrivals-breaks-and-departures).** The VIP deck sits to the left of the team rugs. Colleagues take short breaks at a desk or in an armchair. After three minutes they can move to the collapsible pantry and café lounge on the right.
- **Session list.** Choose **Needs you**, **Working**, **Resting**, **Lounge**, **All** or **Home**. Expand **Usage** or **Schedule** for details.
- **[Lighting](ui-boards-and-labels.md#office-lighting) and [Mini Desk Strip](ui-boards-and-labels.md#mini-desk-strip).** Click a brass sconce to cycle through **Day**, **Sunset**, **Cozy Night** and **Auto**. The device remembers the mode. Choose **Mini desk** to keep the queue in view. The Electron tray also toggles the floating 420 × 136 strip.


## Glossary

| Term | Meaning |
| --- | --- |
| Agent kind | A type of agent (Claude Code, Codex, ...). Shown as a species. |
| Session | One conversation or process of an agent. Shown as one character (individual); a session that needs you or runs long always has its own character, and the list beside the office holds every session. |
| Subagent | A session with `parent` set. Shown as a child that follows its parent. |
| Project folder | The session's working directory. Characters from the same folder form a desk group. |
| Space / room | One [studio](spaces.md) with a VIP deck, team rugs and a collapsible lounge. |
| State | One of `idle`, `working`, `waiting_dependency`, `waiting_user`, `error`, `done`, `unknown`, plus `paused` and `cancelled` where supported. |
| `waiting_on.reason` | Why a session waits: `approval`, `input`, `child`, `tool`, or `schedule`. |
| Boards | Six [interactive displays](ui-boards-and-labels.md#boards) on the rear wall with nine buttons for queues, records, channels, schedules and usage. |
| Control tab | A [planned view](control-tab.md#planned-control-tab) for searching records and managing the office. The current studio uses the side panel and Settings. |
| Open session | An action on the pinned card that tries to open the original session or bring its app forward. See [Open session](click-panel-and-controls.md#open-session). |
| Controls | `pause`, `resume`, `interrupt_turn`, `cancel`, `rerun`. Only shown when the adapter declares them. See [click-panel-and-controls.md](click-panel-and-controls.md). |
| Adapter | Per-agent module that declares data sources and available actions. |
| Pack | A character pack (one character; several packs may share a species) or a room pack (one space). See [packs.md](packs.md). |
