---
summary: Usage shows observed Codex subscription windows and deduplicated local token counts. Incomplete rows and totals carry ≥.
read_when: You collect, aggregate or display token counts and subscription limits, or consume the Usage API.
---
# Usage and subscription limits

The project owner adopted C-0 on 2026-12-12. Under this policy, Usage displays only subscription limits and token counts that agents record locally. Sections 1–9 describe the design. Section 10 covers the implemented UI, collection rules and API.

## 1. What is shown where

| Surface | What to show | Source |
| --- | --- | --- |
| Lobby board (summary bar) | Highest percentage used among observed subscription windows and today's token count | Codex `rate_limits` and local usage records |
| Side panel | Measured windows, reset countdowns and grouped token counts | Codex `rate_limits`, Claude Code and Codex token logs |
| Planned Control tab → Usage | The same windows, countdowns and grouped counts | Same local data as the side panel |
| Session list beside the scene | Tokens per session where available | `sessions` and `usage_samples` ([storage.md](storage.md)) |

Claude Code reports tokens locally. Its subscription limits stay out of v1 because no local source has been verified that avoids credential prompts. Never infer remaining quota from token counts.

## 2. Codex rate limits: choosing the latest value

A `token_count` event in `~/.codex/sessions/YYYY/MM/DD/rollout-*.jsonl` can carry `rate_limits` with `limit_id`, `limit_name`, `primary { used_percent, window_minutes, resets_at }`, `secondary { … }`, `credits`, `plan_type` (verified 2026-10-19).

1. **Scan scope.** Files modified in the last 7 days, newest first, each read from the tail (as implemented: every file that changed since its last read, last 1 MiB, one read serving tokens and limits; §10). Older files cannot hold a newer value.
2. **Group by `limit_id`.** Different ids are different accounts/limits and get their own bars, labelled with `plan_type` and `limit_name`.
3. **Pick the newest** by event timestamp for each `limit_id` in each rollout, even when the lines are out of order. Each selected observation contributes one row per window to `rate_limits`. The board reads the latest observation per ID across files.
4. **Windows.** `primary` and `secondary` are two bars (`window_minutes` tells which is the 5-hour and which the weekly window; label from minutes, do not hard-code). `resets_at` is shown as a countdown. It is a Unix time in seconds: all 35,992 local values had ten digits and 99.6% fell between the line's own time and that time plus the window (checked 2026-10-19). Values from `10^12` up are treated as milliseconds. After conversion, only finite positive times up to `8.64 × 10^15` milliseconds can produce a countdown. Invalid values leave the window and the rest of the log readable. Most local lines had only a 10,080-minute `primary` window; some had `primary` 300 and `secondary` 10,080.
5. **Freshness.** Show "measured 12 min ago"; dim after 30 minutes; never animate the bar down between observations. No observation in 7 days → bar hidden with "no recent Codex activity".
6. **Scope.** Limit cards describe observed subscription windows. The current `GET /v1/limits` response also carries `credits_balance` (§10). Its value comes from the log's `credits.balance` when `has_credits` is true and `unlimited` is not true.
7. `rate_limit_reached_type` / `spend_control_reached` non-null → `quota_reached` notification.

Reading the logs is a `session_log` strategy of the Codex adapter: read-only, byte-capped, allowlisted keys only, and disabled (not crashing) when the shape differs.

## 3. Token collection and deduplication

Tokens come from log strategies, never from hooks (Claude Code and Codex hooks carry no usage). Each parsed usage record becomes one `usage_samples` row with a deterministic `record_key`; inserting an existing key is a no-op, so rescans and overlapping tail reads are safe.

| Agent | Record | `record_key` | Delta rule |
| --- | --- | --- | --- |
| Claude Code | `assistant` lines with `message.usage` (`input_tokens`, `cache_creation_input_tokens`, `cache_read_input_tokens`, `output_tokens`), `message.id`, `requestId` | `claude-code:<sessionId>:<message.id ?? uuid>:<requestId>` | Streaming can write several lines for one message; keep the row with the largest `output_tokens` for the same key. Subagent transcripts (`isSidechain` or separate files) are attributed to the parent session's project. Checked on 15,317 local message groups (2026-10-19): repeated lines mostly carry identical usage. Where they differ, input stays the same and output only grows, with the last line the largest. Only one group had a different input. Keeping the largest `output_tokens` is therefore correct |
| Codex | `event_msg/token_count` with `info.total_token_usage` (cumulative per thread) and `info.last_token_usage` | `codex:<thread_id>:<timestamp>` | Use `total_token_usage` as a monotonic series per thread: delta = total − previous total (ignore negative deltas and record them as `anomaly`). Session total = max total. Deltas are attributed to the day of the later observation. `token_usage_record` lines (top-level `type`) carry `thread_id`, `turn_id`, `response_id` and `usage` / `turn_token_usage` / `thread_token_usage`. The `token_count` that follows repeats `usage` as `last_token_usage` (28,391 of 28,408 local pairs), so these lines add nothing and are ignored. Per rollout file the records name one thread, the file's own `session_meta.id`, and `total_token_usage` never decreased (checked 2026-10-19) |
| Direct events (`emit`) | `tokens` with `scope` | `<agent>:<session>:<ts>` | `event` scope sums; `turn` scope sums once per `ts`; `session_total` replaces (max) |

Use one strategy per session. If several can supply tokens, the descriptor order decides which to use.

Count each token once across `in`, `cached_in`, `cache_write_in` and `out`. Codex includes cached input in `input_tokens`, so the cached subset must not increase the total again. Likewise, reasoning tokens are already included in `output_tokens`. Group by service, project or model and sort by total token count descending, then by label. Model names are grouping keys.

## 4. Periods and time zones

- **Local day** = `[day_starts_at, next day_starts_at)` in `usage.timezone` (`local` = the machine's zone, default). "Today" on the lobby board is the current local day.
- The `1d`, `7d` and `30d` controls select consecutive local days ending today. The summary bar always uses today.
- Provider windows (`resets_at`) are the provider's clock and are shown as countdowns, independent of our day boundary.
- `usage_daily` rows store `tz`. Changing the zone (or `day_starts_at`) re-rolls days that still have samples (`events` retention) and marks older days `complete: false` ("aggregated in a previous zone"); so is the one day the change splits, which the kept samples cover only from where the rolled days end.

## 5. Pricing excluded by design

C-0 excludes bundled model pricing tables, models.dev and all other remote price refreshes, `custom-pricing.json` overrides and API-equivalent USD estimates. This applies to the summary bar, side panel and planned Control tab, including optional settings. API prices cannot tell a subscriber how much quota remains or what they will pay.

**Standing lock.** Agents, reviewers and contributors must not revisit, propose, update or reintroduce pricing or cost estimates unless the project owner explicitly asks to reopen C-0. Legacy fields and new models do not reopen it.

## 6. Labels for observed usage

| Label | Meaning | Example |
| --- | --- | --- |
| Tokens | Deduplicated count for the selected period or group | `12,400 tokens` |
| Lower bound | Truncated, unreadable or incomplete logs leave only a minimum count. Prefix each affected row and total with `≥` (ASCII `>=`). | `≥ 12,400 tokens` |
| Subscription window | Last measured percentage, measurement age and countdown to a valid reset time | `43% used · measured 12 min ago · resets in 2 h 10 m` |

Show turns still running separately as “in progress”. Keep them out of completed totals.

## 7. Warnings

`usage_warn_percent` (default 80) on any limit window → `quota_low`; 100 % → `quota_reached`; a drop after reset → `quota_reset`. Emitted once per window per crossing ([notifications.md](notifications.md)).

## 8. `guard` command (post-v1)

`agent-office guard --min-remaining 20 --window weekly` exits non-zero when a limit window has less than the given percentage left, so scripts can check before starting long jobs (ported from CodexBar `guard`). It reads the same `rate_limits` rows; no network.

## 9. Source boundary

Use the agents' own local records. CodexBar is a design reference. Usage requires no companion app, remote lookup or provider billing credentials.

## 10. API shapes and what is implemented

**C-0 is implemented (2026-12-12).** The summary bar shows the highest observed Codex limit and today's local token count. Either chip opens the side panel. It groups the selected 1, 7 or 30 days by service, project or model, largest token total first, with ties ordered by label. The dedicated Control tab and `quota_*` notifications are still planned.

- For each Codex row the UI uses `max(0, in − cached_in)` as uncached input. It adds that value, cached input, cache writes and output once each. This split happens before combining services in a project or model. Claude Code already reports uncached input separately.
- A partial source makes its daily row incomplete. Both live totals and daily roll-ups preserve the flag. The UI prefixes the affected group, period total and today's chip with `≥` when they include an incomplete row. Compact minimum counts round down.
- Each rollout contributes its newest observation per `limit_id`. An invalid `resets_at` becomes `null` and only its countdown is omitted.

**Compatibility.** The daemon accepts and ignores `usage.pricing`, including `models_dev`. It reads no price files, makes no pricing requests and computes no costs. New roll-ups write `NULL` to the existing `usage_daily.estimated_cost_usd` and `usage_daily.pricing_version` columns. The API returns `null` for `days[].estimated_cost_usd` and `pricing` even for older roll-ups.

`GET /v1/usage?days=N` (1–400, default 7) returns the last N local days, today included. This example shows the current response with its legacy fields. The 1,500 cached tokens are part of the 3,000 input tokens. The breakdown is 1,500 uncached input, 1,500 cached input, zero cache writes and 500 output, for 3,500 tokens.

```json
{
  "tz": "Asia/Seoul",
  "day_starts_at": "00:00",
  "days": [
    { "day": "2026-10-21", "agent": "codex", "project": "ai-pii", "model": null,
      "in": 3000, "out": 500, "cached_in": 1500, "cache_write_in": 0, "reasoning_out": 10, "complete": true, "estimated_cost_usd": null }
  ],
  "pricing": null
}
```

Days within the samples' retention (`events`, 30 days) are summed from `usage_samples`; older days come from `usage_daily`. The intervals do not overlap. The daemon sets `complete` to false for days rolled in another zone or with another day start, and for the day such a change split. `project` is the folder name of the session that produced the tokens, null when that session never reached the daemon. Codex records take `model` from the preceding `turn_context` line in the rollout (`null` when none was in the tail read).

In screen-share mode, `GET /v1/usage` combines all projects into one row per day, agent and model. It sums all token fields, returns `project: null` and sets `complete` to true only if every contributing row is complete. Neither project names nor separate project rows are sent.

`GET /v1/limits` returns the newest observation of each limit within 7 days.

```json
{
  "limits": [
    { "provider": "codex", "limit_id": "codex", "limit_name": null, "plan_type": "plus",
      "observed_at": "2026-10-21T08:05:00.000Z", "credits_balance": null, "reached": null,
      "windows": [
        { "window": "primary", "window_minutes": 300, "used_percent": 43, "resets_at": "2026-10-21T10:53:20.000Z" },
        { "window": "secondary", "window_minutes": 10080, "used_percent": 9, "resets_at": "2026-10-25T23:33:20.000Z" }
      ] }
  ]
}
```

Reading rules as implemented:

- **Codex.** For each changed rollout in `sessions/YYYY/MM/DD/` modified in the last 7 days, the collector reads the last 1 MiB and, when needed, the first line for the thread ID. The filename supplies a fallback ID. A tail read marks the file partial. The reader tracks `session_meta`, `turn_context` and `token_count`. It computes deltas from the last stored total per thread. On first sight of a thread, its first total counts in full on that record's day. A decrease is logged (`usage_total_decreased`) and becomes the new baseline.
- **Claude Code.** The collector reads transcripts and `subagents/` files of sessions a hook reported in the last 30 days. On first read it takes the last 1 MiB. Later reads continue forward, up to 8 MiB per scan. A pending backlog keeps the count incomplete until the reader catches up. A skipped prefix or oversized line leaves a lasting gap. Only `assistant` lines with `usage` contribute, keeping the largest output count per message and request.
- **Partial reads.** The file cursor in `usage_cursors` records skipped data and any pending forward read. Samples reference that cursor by `source_file`. The collector logs tail reads as `usage_files_read_from_tail`. A roll-up saves `complete = 0` before the samples are removed. A pre-C-0 cursor has no record of skipped prefixes. When its size exceeds the initial read window, the collector conservatively marks those samples incomplete, even if an older reader may have read the file incrementally.
- Files are found by walking the folder layout the agents write, real folders and regular files only (links are not followed), and opened without following a link or blocking on a pipe; a folder that cannot be listed is logged (`usage_folder_unreadable <code>`) and skipped. Unchanged files are skipped except for pending forward reads and a one-time rescan of recent pre-C-0 rollouts to recover distinct limit IDs. Transcripts unchanged for 31 days are skipped. Sample times are stored in one form (UTC, milliseconds). Unreadable candidate lines are skipped and counted (`usage_lines_skipped`); a file that cannot be read is logged and skipped; a strategy that fails is logged and the other still runs.
- Retention: at cleanup, the days older than `events` days are rolled into `usage_daily` and their samples deleted, whole local days at a time. Rolled days are final: a sample read later for one of them (a transcript read again, a Codex thread first seen with an old total) is left out and logged (`usage_samples_before_rollup`), so it can neither replace the day's total with a part of it nor count twice. `usage_daily` rows go after `usage_daily` days (400); a file's cursor 31 days after the file last changed (an incomplete cursor stays while retained samples need it), a Codex thread's last total after at least 400 days, or the `usage_daily` days when longer (so a resumed thread does not count its history again).
