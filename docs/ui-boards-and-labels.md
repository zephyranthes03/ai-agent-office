---
summary: Office lighting, Mini Desk Strip, nine wall buttons, keyboard navigation, the session list, tethered badges, brief counts and hover previews.
read_when: You change the office lighting, Mini Desk Strip, HUD, wall targets, list rows, name labels, brief indicators or previews.
---

# Boards and head labels

Use the summary bar to see who needs you, the wall for live status and records, and the list to find a session by name. The [studio](spaces.md) fits the whole office in one view. A character's marker follows it as it moves.

## One space and the list beside it

On desktop and landscape screens the session list sits beside the office. The office stays in view when a long panel makes the page scroll.

| Tab | Sessions shown |
| --- | --- |
| **Needs you** | Approval and input waits, failed turns, sessions lost mid-turn and missed scheduled runs in [attention order](notifications.md), then any other sessions with unread briefs. Each session appears once. |
| **Working** | Sessions in a turn, including those waiting on a child or dependency. |
| **Resting** | Sessions between turns in the main office, including a clean finish or an interruption. |
| **Lounge** | Newly opened sessions, longer breaks in the expanded lounge, scheduled stand-ins near a known run and linked threads waiting there between runs. |
| **All** | Active sessions still in the office, including the lounge and sessions with no signal. Watched sessions appear first. Internal threads stay hidden unless enabled on this device. |
| **Home** | Top-level sessions that went away, were hidden, ended or were lost mid-turn, latest departure first. Filter by agent, departure time or a failed or lost turn. |

Working, Resting, Lounge and All use the order in which the office first saw the sessions, grouping helpers under their parent where possible. Search narrows the rows. The Home count follows the saved filters and the All count follows the internal-thread setting. Reading an entry leaves its status unchanged.

A linked task can share a session's row and schedule chip. A delegation chip shows outstanding work on any tab, including Home. During a break the row shows the outstanding delegation before the finished-turn check. The card lists destinations, start times and results. The chip fades after a day without a result. The session's own state still determines its tab.

Use a summary count to open its tab. Clicking the selected tab or **Close list** closes the side panel. The list handle, a summary count, a `#tab=` link or Esc can bring it back. The device remembers the choice. The office resizes within the window.

A new session can wait in the lounge for up to ten minutes before its first turn. A quiet session keeps its place in the main office. Scheduled stand-ins normally arrive 15 minutes before a known run. A completed turn can lead to a longer break after three minutes. **Collapse lounge** brings resting colleagues inside and hides the figures for new arrivals and stand-ins while preserving their rows. See [arrivals, breaks and departures](spaces.md#arrivals-breaks-and-departures).

## Office lighting

The lighting button before **Full view** cycles through **Day → Sunset → Cozy Night → Auto → Day**. Click either brass wall sconce to do the same. The office starts in Day even on a dark device. Auto follows local time and uses Cozy Night whenever the device prefers dark mode.

**Settings → Office lighting** applies immediately and remembers the choice on this device. You can close Settings without pressing Save. Sunset warms the controls and panels and keeps the amber **Needs you** border aligned with the office edge. Cozy Night gives the panels a dark brown background.

In both evening modes, soft indirect light keeps faces and work surfaces clear. The rear-wall sconces cast light down to the baseboard and floor. A desk lamp lights up when a colleague at that desk is working, waiting on a dependency or asking for help. Empty desks stay dark. This includes the VIP desk even when the VIP sign shows a count.

## Mini Desk Strip

On desktop, choose **Mini desk** in the office header to switch to `#mode=strip`. In the Electron app you can also check **Mini desk strip** in the tray. The same window floats in the lower-right corner at about 420 × 136 pixels. The strip shares the studio's lighting setting and pauses the hidden room animation. The header button is hidden on phones and the read-only viewer.

The strip shows up to five colleagues, first those who need you and then those working. When both groups are empty it shows up to three resting colleagues. Select a colleague to open their [card](click-panel-and-controls.md#detail-panel) in the full studio. Select the plain number (no `+` or `!`) to open **Needs you**. It counts the whole VIP queue, including sessions with unread briefs unless you're sharing your screen. Press Esc or **Return to the studio** to expand the window.

## Boards

The summary bar shows Needs you, Working, Resting, Lounge and Long turns. Long turns are also working sessions. A missed task can appear under both Needs you and Lounge. Use **All** for the number of sessions in the office.

The [Usage](usage-and-cost.md) chips show the highest observed Codex subscription percentage used and today's local token count when available. A `≥` marks an incomplete count. Open Usage for the individual windows and reset countdowns. Claude Code contributes token counts. A local source for Claude limits that avoids credential prompts remains unverified.

The straight rear wall faces you. Six groups have nine independent buttons. **Mini desk** comes before the lighting button. Tab moves from lighting to **Full view** and then through the nine wall buttons, starting at the VIP sign. The sconces share the lighting button's action. The angled right wall holds decorations and the exit.

The three boards and a single clock stay grouped together as the office widens. The trophy cabinet stands on the floor below the monthly board and the quota console below the schedule. Opening the lounge leaves room for shelves directly above the pantry counter. The café mat surrounds the first table, stools and lamp and extends only when more seating appears.

| Group | What to look for |
| --- | --- |
| VIP sign and inbox | The sign shows `VIP` when clear and just the number when someone needs you. Both buttons clear search, open **Needs you** (`#tab-needs`) and focus its first entry, or the tab itself when empty. The number counts each session with an attention entry or unread brief once, even with multiple notes or a simultaneous wait. With `screen_share_mode` on, only attention entries count. |
| Monthly flow whiteboard | The canvas paints the heading, metric, daily bars and any stamps once. The transparent `#wall-board` button carries a clipped text summary for accessibility. Select it for month and quarter records in `#board-dialog`. |
| MCP, channels and services whiteboard | Up to four rows show errors first, then warnings, active channels and a combined idle count as space permits. The warning chip counts all alerts. Open `#mcp-dialog` for hook delivery, [observed servers](events.md#channels), [connectors](click-panel-and-controls.md#remote-connectors) and background services. Local connector revocation is immediate. Available service actions require confirmation. |
| Schedule corkboard and wall clock | The pinned card fits below the left sticky note and to the left of the other two. It shows the next known run, active tasks and warnings. The clock shows device time. Either button opens `#schedule-dialog` with sources and tasks, including missed or unconfirmed runs. Before any source reports, it suggests checking the agent scheduler and reconnecting. A separate message tells you when there are no tasks. |
| Two-tier trophy cabinet | The upper showcase (`#wall-trophy-upper`) opens the monthly archive in `#archive-dialog`. The lower drawers (`#wall-archive-drawers`) open and focus **Home** (`#tab-home`). At least one CSS pixel separates the two buttons. |
| Wooden usage and quota console | The console uses fresh readings when available. Within that group, reached limits take priority, then the highest usage percentage. The bar stays sage green (`#bdeda9`) through **80%** and turns amber (`#ffba4d`) above 80% or when a limit is reached. The comparison uses the unrounded value. The side panel's warning starts at 80%. Stale readings dim and show their measurement time. With no windows, the console shows 30 days of tokens or a dash. Open **Usage** (`#usage-status`) even when empty for guidance on recording a turn. |

In normal and **Full view**, press Tab to move between the outlined buttons and Enter or Space to activate one. Esc closes the top dialog first and returns focus to its button. Opening a list or **Usage** restores the side panel. Wall buttons stay hidden while the room changes size. The read-only viewer omits the monthly board, upper showcase, quota console and all management actions. The summary bar still counts attention signals independently of briefs.

## Head labels

A colleague working normally has no overhead pill. A brief can add a small folded note even on a quiet desk. The same symbols and colors identify status on the character and in the list.

| Symbol | Color | Meaning |
| --- | --- | --- |
| `!` | Warm amber | Waiting for approval or input. A raised paw asks for help. |
| `✕` | Soft coral | Turn failed or session ended mid-turn. A colleague checking an error has a puzzled face and a lowered paw. After a lost session leaves, its row still carries the warning. |
| `?` | Slate | No signal or a missed scheduled run. Only the missed run enters Needs you. |
| `◷` | Blue | Long turn. A sweat bubble at least 24 CSS pixels high keeps the clock visible as the room zooms out. The list shows elapsed time. |
| `◷ HH:MM` | Sage | A scheduled task or its waiting thread shows the next run time. |
| `✓` | Sage | A small chip marks a finished turn. An ordinary idle session without a finished turn has no check. |

Above 780px a named attention pill reads, for example, **! Codex · api · Waiting for approval**. The name matches the row. If a full pill cannot fit near its colleague, that pill keeps the symbol and shortens the name, hiding the agent and status. With more than six in-office sessions, all desktop pills use this compact form. Phones show the project and agent and can shorten them to fit. Brief counts and elapsed waits stay visible. The list and preview retain the status text.

The office measures badges in CSS pixels. It tries a named pill above or beside the head, first at full width and then shortened, before using space below the face. A short tether limits movement in both directions. A sweat bubble can move at most 68px from its anchor. A badge that cannot fit nearby hides until space returns. Badges avoid the displays, including the VIP sign and inbox, but can cover the shelf or sconces. Moving a badge leaves the character's click target in place.

The camera reserves space for the header and the measured height of the bottom legend (`.room-footer`). On a 390 × 844 phone the office top bar controls stay on one line and the legend can wrap. The wooden base of the studio stays above it with a visible gap, and the badges stay clear of the footer as the lounge opens or folds.

### Attention and timing

A wait or error grows more prominent without blinking. The second stage normally starts at five minutes and adds the elapsed time. The third starts at 15 minutes. Set `scene.needs_you_marker.stronger_after_min` or `scene.needs_you_marker.strongest_after_min` to `null` to disable that stage. A warm edge around the office indicates an active queue. Set `scene.needs_you_glow` to `false` to turn off the light around individual colleagues.

The long-turn threshold is `states.long_turn_min` (20 minutes by default, 0 to disable). Long and finished turns alone do not enter Needs you. The [notification settings](notifications.md) control notices separately.

## Looking at one session

Pointing at a character or row opens a small preview after a short delay. It shows the name, agent, status, current tool or waiting target and last signal. Focusing a character with the keyboard shows the same card. A click or Enter pins the session beside the scene. On a phone, tap to open a bottom sheet. Pointing never runs a command. Selecting a character highlights its row. Selecting a row highlights its character when visible. Use **Open session** in the [detail panel](click-panel-and-controls.md#detail-panel) to continue in the original tool.

### Briefs at a glance

1. **Badge and row.** The one-line character badge (`.actor-badge`) and list row (`.worker-row`) show a folded note for one unread brief. A `+N` chip counts additional briefs, so three notes show `+2`. The badge never displays the message itself.
2. **Hover preview.** A regular card is 224px wide. With a brief, `.preview-card.has-brief` widens to 280px where space permits. The note shows its headline or source and up to four lines of text, preserving line breaks. **Read more** signals clipped text. If the card cannot fit above or below the character, it moves to the side.
3. **Read the stack.** Move onto the card and use `‹ 1 / N ›` to cycle through the notes without pinning the session. Click elsewhere on the card to pin the [full stack](click-panel-and-controls.md#detail-panel). While one session is pinned, hovering over another character or row still shows its preview. Only the selected session suppresses its own preview.

In the detail panel, review unfamiliar HTTPS links before opening them. [Staged Dispatch](click-panel-and-controls.md#staged-dispatch) copies a draft for you to review and paste. Screen sharing clears the preview and its page index and hides note icons, counts and the detail stack. The [summary setting](data-access.md#local-excerpts) controls only excerpts from local logs. Explicit notes can appear with the setting off.

## Screen sizes

The browser layout adapts to the available width. The read-only viewer uses the same session data at the configured [viewer detail level](events.md#viewer-listener-server-mode-off-by-default).

| Layout | Where | Arrangement |
| --- | --- | --- |
| Desktop and landscape tablet | the app, a browser tab, a tablet standing beside the monitor ("the office window") | the lobby board's summary row on top, the office with the list beside it |
| Portrait phone | a phone browser through the read-only viewer ([events.md](events.md)) | The summary row and attention list sit above a small office. A bottom sheet identifies the computer and offers a resume command when available. Brief links and task folders stay on the computer. |
| [Mini Desk Strip](#mini-desk-strip) | Desktop only | Up to five colleagues, the Needs you count, lighting and a button to return to the studio |

Needs-you markers keep their minimum size in every layout. Keeping a tablet screen awake and web push on iOS are unverified.

## Accessibility

Status text and symbols distinguish the colors. The character button and list row announce the session name, identity code, agent, state and any visible brief count. The visual badge is hidden from screen readers to avoid repeating the same information.

## Language

The desktop window, browser UI and phone viewer offer Korean and English. The language menu in the top bar saves a choice for this browser. Without a local choice, the screen uses `ui.language` in `config.json` (`auto`, `ko` or `en`). The daemon loads that setting at startup. With `auto`, devices that prefer Korean use Korean and the others use English. The tray menu and notifications follow `ui.language` only. Times use the 24-hour clock in both languages.

## Settings

Use `labels.show` to choose which names appear without pointing. The default `needs-you` includes names on attention markers. Choose `everyone` for all name tags or `on-hover` to reveal names on hover, focus or selection. These choices leave calm working sessions free of status pills. The [configuration schema](../schemas/config.schema.json) also defines label levels and overrides for future use. See [privacy settings](privacy-security.md) for screen sharing.
