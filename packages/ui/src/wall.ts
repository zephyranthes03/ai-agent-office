// Accessible targets for the painted rear wall and its record dialogs.
import { boardView, DEFAULT_BOARD, monthsOf, shiftMonth } from "./board.ts";
import { viewerMode } from "./client.ts";
import { plural, t } from "./i18n/index.ts";
import type { BoardRecord, BoardSettings, BoardView, Care, MonthView, Period } from "./board.ts";
import type { Attention } from "./model.ts";
import { NO_ATTENTION } from "./model.ts";
import type { SceneStats } from "./scene.ts";
import { createMcpDetails, renderScheduleDialog, wallStatus, type WallLive } from "./wall-status.ts";
import { mount, type MonthlyFlow, type WallHits, type WallView } from "./wall-mount.ts";
import { awardArt, cancelledLine, chart, empty, h, metrics, monthIndex, note, number, pendingMark, percent, periodMonths, rewardText, stamps } from "./wall-parts.ts";

export type WallDeps = {
  stage: HTMLElement;
  openNeedsTab: () => void;
  openHomeTab: () => void;
  openUsagePanel: () => void;
  renderServices: () => void;
  redraw?: () => void;
  /** The daemon's record of a year (null: the current one). */
  load: (year: number | null) => Promise<BoardRecord>;
  /** A session's name tag as the office shows it, or null for one it does not know. */
  nameOf: (id: string) => string | null;
};
export type Wall = {
  setLive: (data: WallLive) => void;
  preview: () => WallView | null;
  /** Only the main listener offers records, quota and local actions. */
  enable: (local: boolean) => void;
  setSettings: (settings: BoardSettings, sharing: boolean) => void;
  setAttention: (attention: Attention) => void;
  /** Places the objects on the walls for the frame just drawn. */
  place: (stats: SceneStats) => void;
  refresh: () => void;
  /** Writes the objects and any open dialog again in the language shown. */
  relabel: () => void;
  /** Close top-layer dialogs on loss of access or a privacy transition. */
  closeDialogs: () => void;
  /** Whether a wall dialog is open (Esc belongs to it). */
  dialogOpen: () => boolean;
  destroy: () => void;
};

export function createWall({ stage, load, nameOf, redraw, openNeedsTab, openHomeTab, openUsagePanel, renderServices }: WallDeps): Wall {
  let monthly: MonthlyFlow | null = null;
  let earned = false;
  let live: WallLive | null = null;
  let status: ReturnType<typeof wallStatus> = {
    vipCount: 0, mcp: { rows: [], warningCount: 0 }, schedule: { next: "—", active: 0, warnings: 0 },
  };
  let settings: BoardSettings = DEFAULT_BOARD;
  let screenShare = false;
  let attention: Attention = NO_ATTENTION;
  let local = false;
  let known = false;
  const records = new Map<number, BoardRecord>();
  let today: string | null = null;
  let period: Period = "month";
  let month: string | null = null;
  let archiveView: Period = "month";
  /** The month whose record dialog was last opened. */
  let shownMonth: string | null = null;
  let refreshTimer: ReturnType<typeof setTimeout> | undefined;
  let pending = false;

  // The fixed words of the objects and dialogs, written again after a change of language.
  const labels: (() => void)[] = [];
  const label = (apply: () => void) => {
    labels.push(apply);
    apply();
  };

  // Native, independent targets. No button owns a neighbouring hitbox.
  const target = (id: string, dialog?: string) => h("button", {
    type: "button", id, class: id, "aria-haspopup": dialog && "dialog", "aria-controls": dialog,
  });
  const targets = {
    vipSignboard: target("wall-vip-sign"), vipInbox: target("wall-vip-inbox"),
    monthlyFlowBoard: target("wall-board", "board-dialog"), mcpChannelsBoard: target("wall-mcp-board", "mcp-dialog"),
    scheduleBoard: target("wall-schedule-board", "schedule-dialog"), wallClock: target("wall-clock", "schedule-dialog"),
    upperShowcaseHitbox: target("wall-trophy-upper", "archive-dialog"), lowerDrawersHitbox: target("wall-archive-drawers"),
    quotaConsole: target("wall-quota-console"),
  } satisfies Record<keyof WallHits, HTMLButtonElement>;
  const board = targets.monthlyFlowBoard;
  const display = h("span", { id: "reward-display", "aria-hidden": "true" });
  targets.upperShowcaseHitbox.append(display);
  const layer = h("div", { class: "office-wall", id: "office-wall", hidden: "" }, ...Object.values(targets));
  stage.querySelector(".actor-targets")?.before(layer);
  const keys = Object.keys(targets) as (keyof WallHits)[];
  let lastScene: SceneStats | null = null;
  function place(stats: SceneStats): void {
    lastScene = stats;
    const hits = stats.wallHits;
    const hidden = !known || !hits || stats.layout.transitioning;
    if (layer.hidden !== hidden) layer.hidden = hidden;
    if (hidden) return;
    for (const key of keys) {
      const button = targets[key];
      const hide = key === "monthlyFlowBoard" ? !local || !settings.show || !today :
        key === "upperShowcaseHitbox" ? !local || settings.rewards === "none" || !today :
        key === "quotaConsole" && !local;
      if (button.hidden !== hide) button.hidden = hide;
      if (!hide) mount(button, hits[key]);
    }
  }

  // Dialogs: the board's record, a month's record, the year's rewards.
  const dialogs: HTMLDialogElement[] = [];
  function dialog(id: string, className: string, ...header: Node[]): { root: HTMLDialogElement; body: HTMLElement } {
    const close = h("button", { type: "button", class: "dialog-close" }, "×");
    label(() => close.setAttribute("aria-label", t().wall.close));
    const body = h("div", { class: "dialog-body" });
    const root = h("dialog", { id, class: `record-dialog ${className}`, "aria-labelledby": `${id}-title` }, h("div", { class: "dialog-header" }, h("div", {}, ...header), close), body);
    close.addEventListener("click", () => root.close());
    // A click on the backdrop (outside the dialog's box) closes it.
    root.addEventListener("click", (event) => {
      if (event.target === root) root.close();
    });
    document.body.append(root);
    dialogs.push(root);
    return { root, body };
  }
  const boardKicker = h("p", { class: "record-kicker" });
  const boardTitle = h("h2", { id: "board-dialog-title" });
  const periodLabel = h("span", { "aria-live": "polite" });
  const periodButtons = (["month", "quarter"] as const).map((p) => h("button", { type: "button", "data-period": p }));
  const back = h("button", { type: "button", "data-step": -1 }, "‹");
  const forward = h("button", { type: "button", "data-step": 1 }, "›");
  const periodGroup = h("div", { class: "segmented", role: "group" }, ...periodButtons);
  const periodControls = h("div", { class: "period-controls" }, periodGroup, h("div", { class: "date-nav" }, back, periodLabel, forward));
  label(() => {
    for (const button of periodButtons) button.textContent = button.dataset["period"] === "month" ? t().wall.month : t().wall.quarter;
    back.setAttribute("aria-label", t().wall.previousPeriod);
    forward.setAttribute("aria-label", t().wall.nextPeriod);
    periodGroup.setAttribute("aria-label", t().wall.recordPeriod);
  });
  const boardDialog = dialog("board-dialog", "detail-dialog", boardKicker, boardTitle, periodControls);
  const monthKicker = h("p", { class: "record-kicker" });
  const monthTitle = h("h2", { id: "month-dialog-title" });
  const monthDialog = dialog("month-dialog", "detail-dialog", monthKicker, monthTitle);
  const archiveYear = h("strong");
  const archiveButtons = (["month", "quarter"] as const).map((p) => h("button", { type: "button", "data-archive": p }));
  const archiveTitle = h("h2", { id: "archive-dialog-title" });
  const archiveLead = h("p");
  const archiveGroup = h("div", { class: "segmented", role: "group" }, ...archiveButtons);
  const archiveKicker = h("p", { class: "record-kicker" });
  const archiveDialog = dialog("archive-dialog", "archive-dialog", archiveKicker, archiveTitle, archiveLead, h("div", { class: "archive-controls" }, archiveYear, archiveGroup));
  label(() => {
    monthKicker.textContent = t().wall.kickerMonth;
    archiveKicker.textContent = t().wall.kickerArchive;
    for (const button of archiveButtons) button.textContent = button.dataset["archive"] === "month" ? t().wall.byMonth : t().wall.byQuarter;
    archiveTitle.textContent = t().wall.archiveTitle;
    archiveLead.textContent = t().wall.archiveLead;
    archiveGroup.setAttribute("aria-label", t().wall.archiveGrouping);
  });

  const mcpTitle = h("h2", { id: "mcp-dialog-title" });
  const scheduleTitle = h("h2", { id: "schedule-dialog-title" });
  const mcpDialog = dialog("mcp-dialog", "detail-dialog wall-status", mcpTitle);
  const scheduleDialog = dialog("schedule-dialog", "detail-dialog wall-status", scheduleTitle);
  const mcp = createMcpDetails(mcpDialog.body, renderServices);
  mcpDialog.root.addEventListener("close", () => { if (!mcpDialog.root.open) mcp.clear(); });
  label(() => {
    mcpTitle.textContent = t().wall.channels;
    scheduleTitle.textContent = t().schedules.title;
    targets.upperShowcaseHitbox.setAttribute("aria-label", t().wall.archiveTitle);
    targets.lowerDrawersHitbox.setAttribute("aria-label", t().wall.drawers + " · " + t().page.home);
  });
  function updateStatus() {
    if (!live) return;
    status = wallStatus(live, screenShare);
    const { vipCount, mcp: channels, schedule } = status;
    const words = t().wall;
    const needs = t().page.needs + " · " + vipCount;
    targets.vipSignboard.setAttribute("aria-label", "VIP · " + needs);
    targets.vipInbox.setAttribute("aria-label", words.inbox + " · " + needs);
    targets.mcpChannelsBoard.setAttribute("aria-label", [words.channels, channels.warningCount ? "! " + channels.warningCount : "",
      ...channels.rows.map(row => row.label + (row.count ? " " + row.count : ""))].filter(Boolean).join(" · "));
    const tasks = [t().schedules.title, schedule.next, t().schedules.active(schedule.active),
      schedule.warnings ? "! " + schedule.warnings : ""].filter(Boolean).join(" · ");
    targets.scheduleBoard.setAttribute("aria-label", tasks);
    targets.wallClock.setAttribute("aria-label", words.clock + " · " + tasks);
    const q = local && live.quota;
    targets.quotaConsole.setAttribute("aria-label", t().usage.title + (q ? " · " + (q.mode === "tokens" ? t().usage.tokensShort(q.text) : q.text) : ""));
    if (mcpDialog.root.open) mcp.render(live, local, screenShare);
    if (scheduleDialog.root.open) renderScheduleDialog(scheduleDialog.body, live, screenShare);
  }
  targets.vipSignboard.addEventListener("click", openNeedsTab);
  targets.vipInbox.addEventListener("click", openNeedsTab);
  targets.lowerDrawersHitbox.addEventListener("click", openHomeTab);
  targets.quotaConsole.addEventListener("click", () => { if (local) openUsagePanel(); });
  targets.mcpChannelsBoard.addEventListener("click", () => {
    if (!live) return;
    mcp.render(live, local, screenShare);
    mcpDialog.root.showModal();
  });
  for (const button of [targets.scheduleBoard, targets.wallClock]) button.addEventListener("click", () => {
    if (!live) return;
    renderScheduleDialog(scheduleDialog.body, live, screenShare);
    scheduleDialog.root.showModal();
  });

  const view = (p: Period, m: string) => boardView(records, today!, settings, attention, p, m);
  const thisYear = () => Number(today!.slice(0, 4));

  function renderBoard(): void {
    const words = t().wall;
    const v = view("month", today!.slice(0, 7));
    let heading = words.presets[settings.preset];
    const health = settings.preset === "health";
    if (settings.preset === "goal" && v.target === null) heading = words.monthRecord;
    const solo = settings.preset === "combined" ? v.care?.soloPercent : null;
    const metric = health ? number(v.today.observed ? v.today.currentIssues : null)
      : solo != null ? percent(solo) : settings.preset === "goal" && v.percent !== null ? percent(v.percent) : number(v.total);
    earned = v.stamps.at(-1)?.earned === true;
    monthly = { heading: settings.preset === "combined" ? words.flow : heading, metric,
      values: v.series.map(day => day.value), todayIndex: v.series.findIndex(day => day.key === today),
      stamps: health || v.target === null ? [] : v.stamps.map(stamp => stamp.earned) };
    // The canvas owns the lettering. Keep a single clipped text summary for the record.
    board.replaceChildren(h("span", { class: "sr-only" },
      h("span", { class: "board-heading" }, h("span", {}, heading)),
      h("span", { class: "board-number" }, metric, solo != null && words.soloTurns),
      solo != null && v.care && h("span", { class: "board-summary" }, words.longWaits, words.count(v.care.longWaits))));
    const summary = settings.preset === "health" ? words.healthSummary(v.today.currentIssues) : settings.preset === "combined" && v.care?.soloPercent != null ? words.careSummary(v.title, `${v.care.soloPercent}%`, number(v.total)) : words.turnsSummary(v.title, number(v.total));
    board.setAttribute("aria-label", words.boardLabel(heading, summary));
  }

  function render(): void {
    if (today === null) return;
    renderBoard();
    display.dataset["display"] = settings.rewards;
    if (boardDialog.root.open) renderBoardDialog();
    if (archiveDialog.root.open) renderArchive();
  }

  /** Only show an unknown session's id outside screen sharing. */
  function issueRows(v: BoardView): HTMLElement {
    const label = (id: string) => nameOf(id) ?? (screenShare ? t().format.otherSession : id);
    return h(
      "div",
      { class: "issue-rows" },
      ...v.today.issues.map((issue) =>
        h("div", { class: "issue-row" }, h("span", { class: "issue-symbol" }, issue.current ? "!" : "↩"), h("div", {}, h("b", {}, label(issue.session)), h("small", {}, t().wall.issues[issue.kind])), h("span", { class: issue.current ? "issue-current" : "issue-cleared" }, issue.current ? t().wall.needsLook : t().wall.resolved)),
      ),
    );
  }

  /** How the period's turns went: each share with the counts it is made of. */
  function careMetrics(care: Care | null): HTMLElement | null {
    if (care === null) return null;
    const words = t().wall;
    const of = (part: number, whole: number) => `${number(part)} / ${number(whole)}`;
    return metrics([
      [words.soloTurns, percent(care.soloPercent), of(care.solo, care.completed)],
      [words.stoppedTurns, percent(care.stoppedPercent), of(care.stopped, care.ended)],
      [words.longWaits, percent(care.longWaitPercent), of(care.longWaits, care.waits)],
    ]);
  }

  function renderBoardDialog(): void {
    const words = t().wall;
    const health = settings.preset === "health";
    periodControls.hidden = health;
    if (health) {
      const v = view("month", today!.slice(0, 7));
      boardKicker.textContent = words.kickerHealth;
      boardTitle.textContent = words.healthTitle;
      boardDialog.body.replaceChildren(
        ...(v.today.observed
          ? [
              h("div", { class: "record-total" }, h("strong", {}, String(v.today.currentIssues)), h("span", {}, plural(words.sessionsUnit, v.today.currentIssues))),
              h("p", { class: "record-total-label" }, words.issuesLabel),
              h("div", { class: "record-issues" }, h("div", {}, h("p", {}, words.issuesToday), h("strong", {}, String(v.today.affectedSessions)), h("small", {}, plural(words.sessionsShort, v.today.affectedSessions))), h("div", {}, h("p", {}, words.approvalWaits), h("strong", {}, String(v.today.approvalWaits)), h("small", {}, plural(words.sessionsShort, v.today.approvalWaits)))),
              issueRows(v),
            ]
          : [empty("—", words.nothingToday, words.notZero)]),
        note(words.healthNote),
      );
      return;
    }
    const m = month!;
    const v = view(period, m);
    boardKicker.textContent = v.isQuarter ? words.kickerQuarter : words.kickerJournal(monthIndex(m));
    boardTitle.textContent = `${v.title} · ${settings.preset === "rhythm" ? words.rhythm : words.progressTitle}`;
    periodLabel.textContent = v.title;
    for (const button of periodButtons) button.setAttribute("aria-pressed", String(button.dataset["period"] === period));
    const step = period === "quarter" ? 3 : 1;
    // From January of last year (the record keeps about 400 days) to December of this year.
    const index = (Number(m.slice(0, 4)) - thisYear()) * 12 + monthIndex(m);
    back.disabled = index - step < -12;
    forward.disabled = index + step > 11;
    const cumulative = settings.preset !== "rhythm";
    const caption = cumulative ? words.runningTotal : v.isQuarter ? words.byMonthTurns : words.byDayTurns;
    boardDialog.body.replaceChildren(
      careMetrics(v.care) ?? "",
      metrics([
        [words.observedTurns, number(v.total)],
        [v.isQuarter ? words.quarterGoal : words.monthGoal, number(v.target)],
        [words.progress, v.percent === null ? "—" : `${v.percent}%`],
      ]),
      cancelledLine(v.cancelled) ?? "",
      h(
        "div",
        { class: "detail-chart" },
        ...(v.hasRecords
          ? [h("div", { class: "chart-caption" }, h("span", {}, caption), h("span", {}, cumulative && v.target !== null ? words.goalLine : "")), chart(v, today!, { cumulative }), h("div", { class: "chart-axis" }, h("span", {}, v.isQuarter ? v.months[0]!.label : words.day(1)), h("span", {}, v.isQuarter ? v.months[2]!.label : words.day(v.series.length)))]
          : [empty("—", v.coverageLabel)]),
      ),
      ...stamps(v),
      ...(v.isQuarter ? [periodMonths(v)] : []),
      note(`${v.coverageLabel}. ${v.isQuarter ? words.quarterNote : words.gapsNote}${v.target === null ? words.setGoalNote : ""}`, ...(v.care === null ? [] : [words.careNote]), words.note),
    );
  }

  function showMonth(key: string): void {
    shownMonth = key;
    const year = Number(key.slice(0, 4));
    const m = monthsOf(records, today!, settings, year)[monthIndex(key)]!;
    const v = view("month", key);
    const words = t().wall;
    monthTitle.textContent = words.monthRecordTitle(year, m.label);
    const story = m.earned ? (m.isCurrent ? words.storyEarnedCurrent : words.storyEarned) : m.status === "partial" ? words.storyPartial : m.status === "future" ? words.storyFuture : m.target === null && m.total !== null ? words.storyNoGoal : words.storyOther;
    const rule = m.isCurrent ? words.ruleCurrent : m.finalized ? words.ruleFinal : words.ruleFuture;
    monthDialog.body.replaceChildren(
      h("div", { class: "record-hero" }, m.earned ? awardArt(m) : empty(pendingMark(m)), h("h3", {}, m.earned ? words.awards[monthIndex(key)]! : rewardText(m)), h("p", {}, story)),
      careMetrics(v.care) ?? "",
      metrics([
        [words.observedTurns, number(m.total)],
        [words.thatMonthGoal, number(m.target)],
        [words.reached, m.percent === null ? "—" : `${m.percent}%`],
      ]),
      cancelledLine(m.cancelled) ?? "",
      ...(v.hasRecords ? [h("div", { class: "detail-chart" }, chart(v, today!, { cumulative: true }), h("div", { class: "chart-axis" }, h("span", {}, words.day(1)), h("span", {}, words.day(v.series.length))))] : []),
      note(`${v.coverageLabel}. ${rule}`, ...(v.care === null ? [] : [words.careNote]), words.note),
    );
    if (!monthDialog.root.open) monthDialog.root.showModal();
  }

  function archiveCard(m: MonthView): HTMLElement {
    const amount = m.total === null ? "—" : t().wall.turns(`${number(m.total)}${m.target === null ? "" : ` / ${number(m.target)}`}`);
    return h("button", { type: "button", class: `archive-month ${m.status}`, "data-month": m.key, "aria-label": `${m.label} ${rewardText(m)}` }, h("strong", {}, m.label), m.earned ? awardArt(m) : h("div", { class: "archive-empty" }, pendingMark(m)), h("span", {}, amount), h("small", {}, rewardText(m)));
  }
  function renderArchive(): void {
    const all = monthsOf(records, today!, settings, thisYear());
    archiveYear.textContent = String(thisYear());
    for (const button of archiveButtons) button.setAttribute("aria-pressed", String(button.dataset["archive"] === archiveView));
    const grid = (months: MonthView[]) => h("div", { class: "archive-month-grid" }, ...months.map(archiveCard));
    archiveDialog.body.replaceChildren(
      ...(archiveView === "month" ? [grid(all)] : Array.from({ length: 4 }, (_, q) => h("section", { class: "archive-quarter" }, h("h3", {}, t().wall.quarterHeading(q + 1), h("span", {}, t().wall.quarterMonths(q * 3, q * 3 + 2))), grid(all.slice(q * 3, q * 3 + 3))))),
      h("p", { class: "archive-note" }, `${t().wall.archiveNote}${settings.monthly_target === null ? t().wall.archiveNoGoal : ""}`),
    );
  }

  async function stepPeriod(step: number): Promise<void> {
    const next = shiftMonth(month!, step, period);
    const year = Number(next.slice(0, 4));
    if (!records.has(year)) records.set(year, await load(year));
    month = next;
    renderBoardDialog();
  }

  board.addEventListener("click", () => {
    if (!local || !settings.show || today === null) return;
    period = "month";
    month = today.slice(0, 7);
    renderBoardDialog();
    boardDialog.root.showModal();
  });
  targets.upperShowcaseHitbox.addEventListener("click", () => {
    if (local && settings.rewards !== "none" && today !== null) {
      renderArchive();
      archiveDialog.root.showModal();
    }
  });
  boardDialog.root.addEventListener("click", (event) => {
    const target = (event.target as Element).closest<HTMLElement>("[data-period],[data-step]");
    if (target === null) return;
    if (target.dataset["period"] !== undefined) {
      period = target.dataset["period"] as Period;
      renderBoardDialog();
    } else stepPeriod(Number(target.dataset["step"])).catch((error: unknown) => console.error("agent-office: board record unavailable", error));
  });
  archiveDialog.root.addEventListener("click", (event) => {
    const target = (event.target as Element).closest<HTMLElement>("[data-archive],[data-month]");
    if (target?.dataset["archive"] !== undefined) {
      archiveView = target.dataset["archive"] as Period;
      renderArchive();
    } else if (target?.dataset["month"] !== undefined) showMonth(target.dataset["month"]);
  });

  /** Reloads the current year (earlier years are kept: they no longer change). */
  async function reload(): Promise<void> {
    const record = await load(null);
    if (today !== null && record.today.slice(0, 4) !== today.slice(0, 4)) records.clear();
    today = record.today;
    records.set(record.year, record);
    render();
    redraw?.();
    // The first record may arrive after the empty or paused scene has stopped drawing.
    if (lastScene !== null) place(lastScene);
  }
  function refresh(): void {
    clearTimeout(refreshTimer);
    if (!local || !known) return;
    reload().catch((error: unknown) => console.error("agent-office: board record unavailable", error));
    // A quiet office still crosses midnight.
    refreshTimer = setTimeout(refresh, 300_000);
  }

  function closeDialogs() {
    for (const dialog of dialogs) if (dialog.open) dialog.close();
    boardDialog.body.replaceChildren();
    mcp.clear();
    scheduleDialog.body.replaceChildren();
  }

  return {
    closeDialogs,
    preview: () => ({
      ...status, screenShare, monthly: local && settings.show ? monthly : null,
      rewards: local && settings.rewards !== "none" && today !== null,
      earned: local && settings.rewards !== "none" && earned,
      quota: local ? live?.quota ?? null : null,
    }),
    setLive(data) {
      live = data;
      updateStatus();
    },
    enable(on) {
      local = on && !viewerMode;
      if (lastScene !== null) place(lastScene);
      refresh();
    },
    setSettings(next, sharing) {
      if (sharing && !screenShare) closeDialogs();
      screenShare = sharing;
      settings = next;
      known = true;
      render();
      updateStatus();
      if (lastScene !== null) place(lastScene);
      refresh();
    },
    setAttention(next) {
      const before = attention;
      attention = next;
      render();
      // A turn that just ended shows up in the attention list; count it a moment later.
      if (!pending && (next.ready.length !== before.ready.length || next.needs_you.length !== before.needs_you.length)) {
        pending = true;
        setTimeout(() => {
          pending = false;
          refresh();
        }, 2000);
      }
    },
    place,
    refresh,
    relabel() {
      for (const apply of labels) apply();
      updateStatus();
      mcp.relabel();
      render();
      if (monthDialog.root.open && shownMonth !== null) showMonth(shownMonth);
    },
    dialogOpen: () => dialogs.some((d) => d.open),
    destroy() {
      clearTimeout(refreshTimer);
      local = false;
      mcp.clear();
      lastScene = null;
      layer.remove();
      for (const d of dialogs) d.remove();
    },
  };
}
