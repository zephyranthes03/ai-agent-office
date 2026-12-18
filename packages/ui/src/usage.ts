// What the summary row and the side panel's usage section show from `GET /v1/usage` and
// `GET /v1/limits` (usage-and-cost.md). Pure: takes the daemon's responses, the chosen
// period and grouping, and the clock, and returns the formatted view.
import { addDays, localDay } from "../../core/src/refresh.ts";
import type { LimitEntry, LimitsResponse, UsageDay, UsageResponse } from "@agent-office/core";
import { ago, duration } from "./format.ts";
import { t } from "./i18n/index.ts";
import { AGENT_NAMES } from "./model.ts";

export type UsagePeriod = 1 | 7 | 30;
export type UsageGroup = "agent" | "project" | "model";

export const USAGE_PERIODS: readonly UsagePeriod[] = [1, 7, 30];
export const USAGE_GROUPS: readonly UsageGroup[] = ["agent", "project", "model"];

/** Stale threshold for rate-limit observations (30 minutes, usage-and-cost.md §2.5). */
export const LIMIT_STALE_MS = 30 * 60_000;
/** Warning threshold for rate-limit windows (80 %, usage-and-cost.md §7). */
export const LIMIT_WARN_PERCENT = 80;

export type LimitWindowView = {
  window: string;
  label: string;
  usedPercent: number;
  barPercent: number;
  warn: boolean;
  resetText: string | null;
};

export type LimitCardView = {
  key: string;
  title: string;
  measuredText: string;
  stale: boolean;
  creditsText: string | null;
  reachedText: string | null;
  windows: LimitWindowView[];
};

export type UsageBreakdownRow = {
  key: string;
  label: string;
  tokensText: string;
  breakdownText: string;
  totalTokens: number;
  lowerBound: boolean;
};

export type UsageSummaryChip = {
  text: string;
  warn?: boolean;
  stale?: boolean;
};

export type UsageView = {
  hasData: boolean;
  summaryLimit: UsageSummaryChip | null;
  summaryTokens: UsageSummaryChip | null;
  panelSummary: string;
  limits: LimitCardView[];
  periodTotalText: string;
  rows: UsageBreakdownRow[];
  noteText: string | null;
};

export function parseUsagePeriod(value: string | null): UsagePeriod {
  if (value === "1") return 1;
  if (value === "30") return 30;
  return 7;
}

export function parseUsageGroup(value: string | null): UsageGroup {
  if (value === "project" || value === "model") return value;
  return "agent";
}

/** Compact token count ("850", "12.4k", "1.5M"). */
export function formatTokens(n: number, lowerBound = false): string {
  if (n < 1_000) return String(n);
  const millions = n >= 1_000_000;
  const unit = millions ? 1_000_000 : 1_000;
  const digits = n >= (millions ? 10_000_000 : 100_000) ? 0 : 1;
  // Rounding a minimum up would promise more tokens than we observed.
  const step = unit / 10 ** digits;
  const value = lowerBound ? Math.floor(n / step) * step : n;
  return (value / unit).toFixed(digits).replace(/\.0$/, "") + (millions ? "M" : "k");
}

function providerName(provider: string): string {
  return AGENT_NAMES[provider] ?? provider;
}

/** Labels a rate-limit window from `window_minutes` (usage-and-cost.md §2.4: never hard-code 5h/weekly). */
export function windowLabel(windowName: string, minutes: number | null): string {
  if (minutes !== null && minutes > 0) return duration(minutes * 60);
  const words = t().usage;
  return windowName === "primary" ? words.windowPrimary : windowName === "secondary" ? words.windowSecondary : windowName;
}

function resetTextOf(resetsAt: string | null, now: number): string | null {
  if (resetsAt === null) return null;
  const ms = Date.parse(resetsAt);
  if (Number.isNaN(ms)) return null;
  const words = t().usage;
  return ms <= now ? words.resetPassed : words.resetsIn(duration((ms - now) / 1000));
}

export type QuotaConsole = {
  mode: "quota" | "tokens" | "empty"; text: string; pct: number | null; barPercent: number;
  color: "#bdeda9" | "#ffba4d"; warn: boolean; stale: boolean; observedAt: string | null;
};

const isStale = (entry: LimitEntry, now: number) => now - Date.parse(entry.observed_at) >= LIMIT_STALE_MS;

/** The wall warns strictly above 80%, before rounding. The panel includes 80%. */
export function quotaConsoleState(usage: UsageResponse | null, limits: LimitsResponse | null, now: number): QuotaConsole {
  let best: { raw: number; stale: boolean; reached: boolean; observedAt: string } | undefined;
  for (const entry of limits?.limits ?? []) {
    const stale = isStale(entry, now);
    const reached = entry.reached !== null;
    for (const { used_percent: raw } of entry.windows) {
      // Prefer fresh readings, then reached limits, then the busiest window.
      if (!best || (stale !== best.stale ? !stale : reached !== best.reached ? reached : raw > best.raw)) {
        best = { raw, stale, reached, observedAt: entry.observed_at };
      }
    }
  }
  if (best) {
    const pct = Math.round(best.raw), warn = best.raw > LIMIT_WARN_PERCENT || best.reached;
    return { mode: "quota", text: pct + "%", pct, barPercent: Math.max(0, Math.min(100, pct)),
      warn, color: warn ? "#ffba4d" : "#bdeda9", stale: best.stale, observedAt: best.observedAt };
  }
  // Use the full observation period returned by the daemon, independently of panel filters.
  let tokens = 0, incomplete = false;
  for (const row of usage?.days ?? []) {
    tokens += uncachedInput(row) + row.cached_in + row.cache_write_in + row.out;
    if (!row.complete) incomplete = true;
  }
  return { mode: tokens ? "tokens" : "empty", text: tokens ? (incomplete ? "≥" : "") + formatTokens(tokens, incomplete) : "—",
    pct: null, barPercent: 0, color: "#bdeda9", warn: false, stale: false, observedAt: null };
}

const uncachedInput = (row: UsageDay) => row.agent === "codex" ? Math.max(0, row.in - row.cached_in) : row.in;

function limitCardOf(entry: LimitEntry, now: number): LimitCardView {
  const words = t().usage;
  const stale = isStale(entry, now);
  const parts = [providerName(entry.provider)];
  if (entry.limit_name !== null && entry.limit_name !== entry.provider) parts.push(entry.limit_name);
  if (entry.plan_type !== null) parts.push(entry.plan_type);
  return {
    key: `${entry.provider}:${entry.limit_id}`,
    title: parts.join(" · "),
    measuredText: words.measuredAgo(ago(entry.observed_at, now)),
    stale,
    creditsText: entry.credits_balance !== null ? words.credits(entry.credits_balance) : null,
    reachedText: entry.reached !== null ? words.quotaReached : null,
    windows: entry.windows.map((w) => {
      const pct = Math.round(w.used_percent);
      return {
        window: w.window,
        label: windowLabel(w.window, w.window_minutes),
        usedPercent: pct,
        barPercent: Math.max(0, Math.min(100, pct)),
        warn: w.used_percent >= LIMIT_WARN_PERCENT || entry.reached !== null,
        resetText: resetTextOf(w.resets_at, now),
      };
    }),
  };
}

type Bucket = {
  key: string;
  label: string;
  in: number;
  cachedIn: number;
  cacheWriteIn: number;
  out: number;
  incomplete: boolean;
};

function aggregateRows(days: readonly UsageDay[], group: UsageGroup, today: string) {
  const words = t().usage;
  const makeBucket = (key: string, label: string): Bucket => ({
    key,
    label,
    in: 0,
    cachedIn: 0,
    cacheWriteIn: 0,
    out: 0,
    incomplete: false,
  });
  const total = makeBucket("total", "");
  const todayTotal = makeBucket("today", "");
  const byKey = new Map<string, Bucket>();

  const add = (bucket: Bucket, row: UsageDay, uncachedIn: number) => {
    bucket.in += uncachedIn;
    bucket.cachedIn += row.cached_in;
    bucket.cacheWriteIn += row.cache_write_in;
    bucket.out += row.out;
    if (!row.complete) bucket.incomplete = true;
  };

  for (const row of days) {
    // Split before grouping: only Codex includes cached reads in its input. Reasoning is already in out.
    const uncachedIn = uncachedInput(row);
    add(total, row, uncachedIn);
    if (row.day === today) add(todayTotal, row, uncachedIn);
    const key = group === "agent" ? row.agent : group === "project" ? (row.project ?? "") : (row.model ?? "");
    const label =
      group === "agent"
        ? providerName(row.agent)
        : group === "project"
          ? (row.project ?? words.unnamedProject)
          : (row.model ?? words.unnamedModel);
    let bucket = byKey.get(key);
    if (bucket === undefined) {
      bucket = makeBucket(key, label);
      byKey.set(key, bucket);
    }
    add(bucket, row, uncachedIn);
  }

  const count = (b: Bucket) => {
    const totalTokens = b.in + b.cachedIn + b.cacheWriteIn + b.out;
    const lowerBound = b.incomplete;
    const tokensText = words.tokensShort(`${lowerBound ? "≥" : ""}${formatTokens(totalTokens, lowerBound)}`);
    return { totalTokens, lowerBound, tokensText };
  };

  const rows: UsageBreakdownRow[] = [...byKey.values()]
    .map((b) => ({
      key: b.key,
      label: b.label,
      ...count(b),
      breakdownText: words.tokensBreakdown(formatTokens(b.in), formatTokens(b.cachedIn), formatTokens(b.cacheWriteIn), formatTokens(b.out)),
    }))
    .filter((row) => row.totalTokens > 0)
    .sort((a, b) => b.totalTokens - a.totalTokens || a.label.localeCompare(b.label));

  return { total: count(total), todayTotal: count(todayTotal), rows };
}

export function usageView(
  usage: UsageResponse | null,
  limits: LimitsResponse | null,
  period: UsagePeriod,
  group: UsageGroup,
  now: number,
): UsageView {
  const words = t().usage;
  const limitCards = (limits?.limits ?? []).map((entry) => limitCardOf(entry, now));

  // Pick the highest-usage window across all limit entries for the top summary bar's single chip.
  let summaryLimit: UsageSummaryChip | null = null;
  if (limitCards.length > 0) {
    let bestCard = limitCards[0]!;
    let bestWin = bestCard.windows[0];
    for (const card of limitCards) {
      for (const win of card.windows) {
        if (bestWin === undefined || win.usedPercent > bestWin.usedPercent) {
          bestCard = card;
          bestWin = win;
        }
      }
    }
    if (bestWin !== undefined) {
      const shortName = bestCard.title.split(" · ")[0]!;
      summaryLimit = {
        text: words.summaryLimit(shortName, bestWin.usedPercent, limitCards.length - 1),
        warn: limitCards.some((c) => c.windows.some((w) => w.warn)),
        stale: limitCards.every((c) => c.stale),
      };
    }
  }

  const allDays = usage?.days ?? [];
  const tz = usage?.tz ?? "UTC";
  const dayStartsAt = usage?.day_starts_at ?? "00:00";
  const today = localDay(new Date(now).toISOString(), tz, dayStartsAt);
  const firstDay = addDays(today, -(period - 1));
  const periodRows = allDays.filter((row) => row.day >= firstDay && row.day <= today);
  const { total, todayTotal, rows } = aggregateRows(periodRows, group, today);
  const hasUsageRows = allDays.some((r) => r.in > 0 || r.cached_in > 0 || r.cache_write_in > 0 || r.out > 0);
  const hasData = limitCards.length > 0 || hasUsageRows;
  const summaryTokens = hasUsageRows ? { text: words.summaryToday(todayTotal.tokensText) } : null;
  const periodLabel = words.periods[String(period) as "1" | "7" | "30"];
  const periodTotalText = `${periodLabel} · ${total.totalTokens > 0 ? total.tokensText : words.emptyPeriod}`;
  const headline = summaryTokens?.text ?? summaryLimit?.text;
  const panelSummary = headline ? `${words.title} · ${headline}` : words.title;

  return {
    hasData,
    summaryLimit,
    summaryTokens,
    panelSummary,
    limits: limitCards,
    periodTotalText,
    rows,
    noteText: total.lowerBound ? words.lowerBoundNote : null,
  };
}
