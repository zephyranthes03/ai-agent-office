# AI Agent Office

**The office reads agent metadata by default.** Turn on **Show local response summaries** (`privacy.show_briefs`) in Settings to see short Claude Code and Codex excerpts. They stay in memory on this computer. Explicit briefs are stored locally even with summaries off. A paired viewer at `full` detail can see them, including suggested prompts. Remote connectors, viewing and phone push are off by default. See [privacy and security](docs/privacy-security.md).

**Cozy Diorama v5 Bento Studio** brings your coding sessions and personal assistants into one local office. Each session appears as one of eight round animal colleagues — otter, cat, bird, dog, rabbit, fox, panda or chinchilla.

Assistants check in at the raised VIP concierge deck. In the [Bento grid](docs/spaces.md), solo projects share an **Open desk** and team rugs merge into eight-seat islands as teams grow. Colleagues pass envelopes when they delegate work or return it. A short break starts at a desk or armchair. Longer breaks move to the collapsible pantry and café lounge on the right. Six clickable displays line the rear wall.

![Cozy Diorama v5 Bento Studio with Meta Muse at the VIP deck, two teams on the api-server and web-app rugs, Codex at a café table, six rear-wall displays and the All list](docs/images/office-overview.png)

## Personal assistants & collaborative briefs

In the sample office above, **Meta Muse** has a release digest ready. You can answer its question in the office. Claude Code's request to run Bash needs your approval in Claude Code.

**Meta Muse**, **Claude Duet**, **OpenAI Dots** and custom or open-source agents check in at the VIP deck through explicit reports. [Connect an assistant or workflow](#connect-personal-assistants--workflows) via local MCP, `agent-office emit --brief`, remote MCP or JSON webhooks. Send a brief when email triage, a calendar check, a document review or a CI run finishes or needs a decision.

- **Read the stack.** A folded note marks an unread brief. `+N` counts additional notes. Hover to page through them or click the colleague to pin the full stack in the [detail panel](docs/click-panel-and-controls.md#detail-panel) (`#detail-panel`).
- **[Multiple-choice replies](docs/events.md#multiple-choice-replies).** Pick one of 1–4 fixed options, such as **Post summary** or **Review at 17:00**. **Tool and shell approvals always happen in the original tool.**
- **Collect replies.** The sender polls a memory-only queue within 15 minutes using `office_poll_decisions`, `POST /v1/decisions/poll` locally or `POST /decisions/poll` on its connector. The queue accepts no callback URL and makes no outbound request, eliminating callback SSRF.
- **Check the destination.** For an unfamiliar HTTPS link, verify the domain and URL before choosing **Open once** or **Trust domain & open**. Trust includes subdomains. Screen sharing blocks brief links. On macOS the office can try a link or bring the assistant app forward. Deep-linking to a specific conversation is **unverified**.
- **[Staged Dispatch](docs/click-panel-and-controls.md#staged-dispatch)** copies a suggested prompt and can open a blank local Claude Code terminal in the target folder. You review, paste and submit the draft yourself.

## Around the studio

- **[Interactive wall displays](docs/ui-boards-and-labels.md#boards).** Click the VIP count or Inbox to open **Needs you**. The **Monthly flow** whiteboard opens month and quarter records. The two-tier **Trophy & Archive** cabinet opens monthly rewards above and **Home** below.
- **[MCP Channels & Services](docs/events.md#channels).** The board puts errors and warnings first. It tracks active sessions and failures by server slug from `mcp__<server>__<tool>` hook names, without reading tool arguments or secrets. Click for hook delivery, remote connectors and background services.
- **Schedule and quota.** Click the **Schedule** corkboard or live clock for upcoming runs across Codex, Claude Desktop, OpenClaw, Hermes and OpenCode. The wooden **Usage & Quota** gauge opens Codex limits and reset times, plus Claude Code and Codex token counts by service, project or model over 1, 7 or 30 days.
- **[Studio lighting](docs/ui-boards-and-labels.md#office-lighting).** Click a brass wall sconce to cycle through **Day**, **Sunset**, **Cozy Night** and **Auto**. The device remembers your choice. In the evening, lamps light occupied desks where someone is working or needs you.
- **[Floating Mini Desk Strip](docs/ui-boards-and-labels.md#mini-desk-strip).** Choose **Mini desk** (`#mode=strip`) or check **Mini desk strip** in the Electron tray. The same sandboxed Electron window floats at 420 × 136 pixels with no preload script or application IPC. Click a colleague to return to their card.
- **[Notifications](docs/notifications.md).** Hear a chime or animal call for input and approval waits, failed or lost turns and missed runs. You can also enable completion alerts. Click to return to the session on macOS.
- **Phone and tablet viewer.** Pair a read-only Wi-Fi or Tailscale viewer (`--viewer`) with an eight-character code and opt into encrypted Web Push alerts.

## Supported agents and platforms

The office tracks **Claude Code**, **Codex**, **OpenCode** and **pi** sessions, monitors **OpenClaw** and **Hermes** schedules and services, and accepts `agent-office emit` from scripts and cron jobs. It requires Node 22.18 or later.

- **macOS** supports the full Electron desktop experience, including hooks, process liveness, click-to-open sessions, background service controls and the tray count.
- **Linux** supports hooks, process liveness, the headless daemon and the browser UI at `127.0.0.1`. Focusing or reopening a session and controlling background services currently require macOS.
- **Windows** hook installation and process and desktop integrations are not implemented yet.

## Quickstart

```bash
# 1. Install dependencies (Node 22.18 or later)
npm install

# 2. Install hooks for your coding agents (shows exact changes first; keeps a backup)
node packages/cli/bin/agent-office.mjs install-hooks claude-code
node packages/cli/bin/agent-office.mjs install-hooks codex
# Optional plugin reporters:
node packages/cli/bin/agent-office.mjs install-hooks opencode
node packages/cli/bin/agent-office.mjs install-hooks pi

# 3A. On macOS, run the desktop app (builds the UI and starts or joins the daemon)
npm run app

# 3B. On Linux or macOS, run the headless daemon and browser UI
npm run build:ui
npm run daemon
# In another terminal, print a one-time launch link for your browser:
npm run ui
```


## Connect personal assistants & workflows

Use `muse` for Meta Muse, `claude-duet` for Claude Duet, `dots` for OpenAI Dots or your own agent slug. From a source checkout, replace `agent-office` with `node packages/cli/bin/agent-office.mjs`.

**[Local MCP](docs/events.md#local-mcp).** With the daemon running, configure your MCP client to launch `agent-office mcp` over stdio. Use `office_status` to check the office, `office_post_brief` to send a note with optional choices, `office_poll_decisions` to collect replies and `office_dismiss_briefs` to clear notes.

**[Local CLI](docs/events.md#emit-cli).** For a one-way note, send a report with `agent-office emit --brief`. Use `--origin external` for a workflow checking in at the VIP deck.

```bash
agent-office emit --agent muse --session inbox-triage --origin external \
  --state waiting_user --reason input --target "Release notes" \
  --headline "Q4 release digest ready" --brief "Three customer threads summarized."
```

**[Remote MCP and JSON webhooks](docs/events.md#remote-mcp-and-json-webhooks).** Start the daemon with a dedicated connector port and create a connector for each workflow.

```bash
npm run daemon -- --mcp-port 47651
# In another terminal
node packages/cli/bin/agent-office.mjs mcp-connector create "Build bot" --agent build-bot
```

The listener binds to loopback. For a remote sender, add `--mcp-host reports.example.org` when starting the daemon and point an HTTPS reverse proxy **only** at the connector port. Keep the printed URLs private. Give the sender its MCP URL or use its webhook for [JSON reports](docs/events.md#send-a-report). Revoke access in **Settings → Remote connectors** or with `agent-office mcp-connector revoke <id>`.

## Customizing & generating your own characters

The repository ships with the bundled cozy office and eight animal species in `packages/ui/art-preview`. If you want to change the office, tweak settings, replace a character, or **generate your own animal or human colleagues using copy-pasteable image-generation prompts** (3×3 cut-out rig atlas + pixel-aligned garment mask), read [docs/customizing.md](docs/customizing.md).

## Documentation

| If you want to… | Read |
| --- | --- |
| understand the product | [docs/overview.md](docs/overview.md) |
| customize the office or generate your own character set | [docs/customizing.md](docs/customizing.md) |
| know exactly what it reads, stores and sends | [docs/data-access.md](docs/data-access.md), [docs/privacy-security.md](docs/privacy-security.md), [docs/storage.md](docs/storage.md) |
| see how subscription limits and token counts are collected and displayed | [docs/usage-and-cost.md](docs/usage-and-cost.md) |
| connect a script, cron job, MCP client or webhook | [docs/events.md](docs/events.md) |
| draw a character or room pack | [docs/packs.md](docs/packs.md), [CONTRIBUTING.md](CONTRIBUTING.md) |
| browse every document | [docs/index.md](docs/index.md) |

## Principles

- Exact state from hooks and official sources; no guessed waits.
- Approvals happen in the original tool, never in the game UI.
- Agents' files are read-only; the installer only adds hook entries (or a single plugin file) and can remove them cleanly.
- One standard event format; open customization and pack formats.
- Platform-neutral core; OS-specific code confined to one layer.

## Licence

Open source under the [MIT License](LICENSE).

## Contributing

Issues, character sets and room packs are welcome; see [CONTRIBUTING.md](CONTRIBUTING.md).
