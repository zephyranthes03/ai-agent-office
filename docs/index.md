---
summary: Map of every document under docs/ with its one-line summary and when to read it, generated from each file's frontmatter.
read_when: You are starting any task in this repository and need to pick which documents to open.
---
# Documentation index

Generated from the `summary` / `read_when` frontmatter of each file.

## Core specs

| Document | Summary | Read when |
| --- | --- | --- |
| [click-panel-and-controls.md](click-panel-and-controls.md) | Session previews, multiple-choice brief replies, link confirmation, Staged Dispatch, connector revocation, desktop opening, the phone bottom sheet and controls. | You implement the hover card, the detail panel or the phone bottom sheet, add an open-session means or a control to an adapter, or change how control requests are confirmed. |
| [control-tab.md](control-tab.md) | The control tab beside the game screen: seven sub-tabs that show the same data as tables and lists and host every editing action. | You implement or change a sub-tab, or need to know where a setting or action lives. |
| [customizing.md](customizing.md) | Configure agent names, trusted brief links and the character cast, or customize the bundled office and character art. | Setting up custom agents, link trust and app schemes, changing species assignments or editing the office and character artwork. |
| [data-access.md](data-access.md) | Exactly what the app reads from each AI agent, what its hook forwards, which files it writes, which network calls exist, and what it never touches. | You want to verify the privacy claims, review what the installer changes on your machine, or audit a release. |
| [events.md](events.md) | Standard events, session briefs and replies, the local HTTP API, MCP tools and channel snapshots, remote connectors and viewer redaction. | Reporting state or briefs, polling decisions, connecting a workflow or MCP client, consuming the session stream or changing the event contract. |
| [notifications.md](notifications.md) | When and how the daemon notifies about attention signals (approval/input waits, failed turns, lost sessions, finished turns) and quota events, which channels exist, what the queue tab lists, how a click reaches the right terminal window or tmux pane, and how session, PID and window are linked. | Implementing the notifier, a notification channel, window focus, or the queue tab; or changing what a notification may contain. |
| [overview.md](overview.md) | An introduction to the office, session briefs, personal assistants, the character model and shared terminology. | You are new to the repository, or you need the canonical meaning of a term used in other docs. |
| [packs.md](packs.md) | The open pack formats: character packs as Aseprite sheet exports and room packs as Tiled maps, with required animations, manifest fields, and the asset policy. | You create or validate a character or room pack, or change what the engine expects from a pack. |
| [privacy-security.md](privacy-security.md) | Privacy boundaries for local excerpts, explicit briefs and replies, desktop links, remote MCP and webhook connectors, viewers and process controls. | You touch anything that reads agent files or databases, sends data anywhere, runs an external command, or displays text that came from an agent. |
| [spaces.md](spaces.md) | How the studio seats teams, shares open desks, handles breaks and scheduled arrivals, and adjusts the view as teams grow. | You change seating, the VIP deck, the lounge, team rules, room size or a room pack. |
| [storage.md](storage.md) | Local SQLite tables, retention and cleanup for session snapshots, explicit briefs, state history, controls, notifications, usage, limits, desks and notes. | Implementing the daemon's persistence, the history/usage tabs, migrations, or retention cleanup. |
| [ui-boards-and-labels.md](ui-boards-and-labels.md) | Office lighting, Mini Desk Strip, nine wall buttons, keyboard navigation, the session list, tethered badges, brief counts and hover previews. | You change the office lighting, Mini Desk Strip, HUD, wall targets, list rows, name labels, brief indicators or previews. |
| [usage-and-cost.md](usage-and-cost.md) | Usage shows observed Codex subscription windows and deduplicated local token counts. Incomplete rows and totals carry ≥. | You collect, aggregate or display token counts and subscription limits, or consume the Usage API. |
