// The page joins the daemon's stream to the office, the list and the selected session.
// Approvals, answers and submitting a copied draft stay in the original tool.
import { wireConnection } from "./app-connection.ts";
import { createSceneLoop, WAITING_ROOM_KEY } from "./app-scene.ts";
import { NO_CHANNELS } from "../../core/src/stream.ts";
import { quotaConsoleState } from "./usage.ts";
import type { ChannelsStatus, StandardEvent } from "@agent-office/core";
import { currentToken, launchRefused, saveSettings, viewerMode } from "./client.ts";
import type { Connection, Settings, Warnings } from "./client.ts";
import type { Notice } from "./notice.ts";
import { setClockZone } from "./format.ts";
import { loungeAt, NO_CONTROLS, OPENED_STAY_MS } from "./model.ts";
import { TIDY_MS } from "./seats.ts";
import type { Attention, ControlsState, Notes, Schedule, SessionView } from "./model.ts";
import { createOfficeStore } from "./office-store.ts";
import { createOfficeScene } from "./scene.ts";
import { createBatch } from "./batch.ts";
import { DEFAULT_BOARD } from "./board.ts";
import type { BoardRecord } from "./board.ts";
import { createWall } from "./wall.ts";
import { readChoice } from "./prefs.ts";
import { byId } from "./dom.ts";
import { createListControls } from "./list-controls.ts";
import { createListPanel } from "./list-panel.ts";
import type { ListState } from "./list-panel.ts";
import { createCard } from "./card.ts";
import { createProcessControls } from "./process-controls.ts";
import { createPreview } from "./preview.ts";
import { createLanguageMenu } from "./language-menu.ts";
import { createOfficeOnly } from "./office-only.ts";
import { submitPairing } from "./pairing.ts";
import { keepFocusInSheet, syncSheet } from "./sheet.ts";
import { createTopBar } from "./top-bar.ts";
import { createAlerts } from "./alerts.ts";
import { renderSchedulePanel } from "./schedule-panel.ts";
import { createUsagePanel } from "./usage-panel.ts";
import { createPush } from "./push.ts";
import { createSettingsPanel } from "./settings-panel.ts";

export function mount(): () => void {
  const mobile = matchMedia("(max-width: 780px)");
  // What the daemon's stream said and what follows from it: the office, the seats, who is on the way home.
  const store = createOfficeStore({ showWaiting: readChoice(WAITING_ROOM_KEY, "the waiting room setting is not readable", true, (stored) => stored !== "off") });
  /** The attention list the wall was last given: it gets a new one once the office is worked out for it, so the names it shows are known. */
  let wallAttention = store.attention();
  let channels: ChannelsStatus = NO_CHANNELS;
  let warnings: Warnings | null = null;
  let quota = quotaConsoleState(null, null, Date.now());
  let selectedId: string | null = null;
  let selectedLast: SessionView | null = null;
  let screenShare = false;
  let hoverId: string | null = null;
  let returnFocus: HTMLElement | null = null;
  // The top bar's notes (the stream, the hooks, the art) and the language the page speaks.
  const topBar = createTopBar();
  // On the viewer, the stream's notifications show as a banner with the owner's sound; web push reaches the device while the page is not shown.
  const alerts = createAlerts({ speciesOf: (id) => store.office().all.find((view) => view.id === id)?.species ?? null, open: (fragment) => (location.hash = fragment) });
  const push = createPush(currentToken);
  let pushStarted = false;
  const language = createLanguageMenu();
  language.use();
  const canvas = byId<HTMLCanvasElement>("office");
  const scene = createOfficeScene(canvas);
  // The list beside the office and the buttons over the scene's colleagues.
  const panel = createListPanel({ portraitUrl: scene.portrait, select, setHover, clearHover });
  const targets = panel.targets;
  // Navigation and local commands stay with their existing owners.
  const wall = createWall({
    redraw: () => drawScene(),
    stage: byId("stage"),
    openNeedsTab: () => listControls.openNeedsTab(),
    openHomeTab: () => listControls.openHomeTab(),
    openUsagePanel: () => usagePanel.openUsagePanel(),
    renderServices: () => processControls.renderServices(),
    async load(year) {
      const reply = await fetch(year === null ? "/v1/board" : `/v1/board?year=${year}`, { headers: { authorization: `Bearer ${currentToken() ?? ""}` }, cache: "no-store" });
      if (!reply.ok) throw new Error(`board record ${reply.status}`);
      const record = (await reply.json()) as BoardRecord;
      // A daemon from before the board counted how turns went (still running after an update) sends days without those counts: unknown.
      return { ...record, days: record.days.map((day) => ({ ...day, solo: day.solo ?? null, failed: day.failed ?? null, waits: day.waits ?? null, long_waits: day.long_waits ?? null })) };
    },
    nameOf: (id) => store.office().all.find((view) => view.id === id)?.name ?? null,
  });
  const now = () => Date.now();
  const preview = createPreview({ state: () => ({ office: store.office(), selectedId, screenShare }), enabled: () => !mobile.matches, now, actors: () => scene.stats()?.actors, targets });
  const listeners: [EventTarget, string, EventListener][] = [];
  const on = (target: EventTarget, type: string, listener: EventListener) => {
    target.addEventListener(type, listener);
    listeners.push([target, type, listener]);
  };
  const loop = createSceneLoop({ canvas, scene, wall, store, preview, targets, on, update, now,
    screenShare: () => screenShare,
    lightingChanged: () => settingsPanel.syncLighting(), selection: () => ({ selectedId, hoverId }) });
  const { drawScene, resizeScene, refreshCovered } = loop;
  const card = createCard({
    state: () => ({ selectedId, selectedLast, office: store.office(), notes: store.notes(), cast: store.choices().cast, screenShare }),
    now, portraitUrl: scene.portrait, closeDetail,
    dismissed(id, removed) {
      store.dismissBriefs(id, removed);
      update();
    },
  });
  // Start, stop and restart of an agent's process: the card's buttons and the list's "New session" (computer only).
  const processControls = createProcessControls({ selectedId: () => selectedId, agentName: (agent) => store.office().all.find((view) => view.event.agent === agent)?.agentName ?? agent, now });
  // The full-window office, and the card's panel (a sheet on a phone).
  const officeOnly = createOfficeOnly(resizeScene);
  const usagePanel = createUsagePanel({ now, officeOnly, onChange(next) {
    quota = next;
    refresh.ask();
  } });
  const syncCardPanel = () => syncSheet(!loop.inStrip() && selectedId !== null, mobile.matches);
  // The owner's settings dialog (main screen only): a save's answer is applied as the stream's `settings` event is.
  const settingsPanel = createSettingsPanel({ lighting: loop, save: (patch) => saveSettings(patch), applied: (settings) => handlers.settings(settings) });

  // The stream's events only change what the page knows; the page is worked out and drawn once for
  // all the events that arrive together (batch.ts).
  const refresh = createBatch(update);
  // Wake a quiet stream at the next seat change, including a break or a scheduled arrival.
  let deadline: ReturnType<typeof setTimeout> | undefined;
  function scheduleDeadline(at: number) {
    clearTimeout(deadline);
    const times = [...store.seating().tidy.values()].map(item => item.since + TIDY_MS);
    times.push(at + (60_000 - at % 60_000)); // The wall clock ticks even in a paused office.
    for (const view of store.office().waiting) if (view.opened) times.push(Date.parse(view.opened.since) + OPENED_STAY_MS);
    for (const view of store.office().resting) {
      const end = loungeAt(view.event, view.ready);
      if (end !== null) times.push(end);
    }
    for (const task of store.schedule().tasks) {
      if (task.status === "active" && task.next_run_at) times.push(Date.parse(task.next_run_at) - store.choices().benchBeforeS * 1000);
    }
    const next = Math.min(...times.filter(time => time > at));
    // The periodic refresh below handles later deadlines.
    if (next - at <= 30_000) deadline = setTimeout(update, Math.max(0, next - now()));
  }
  function update(): void {
    refresh.clear();
    const at = now();
    loop.refreshLighting(at);
    store.derive(at, { hoverId, selectedId });
    // The suspended room cannot finish exit walks. Do not keep an entire
    // day's departures around to play when the studio reopens.
    if (loop.inStrip()) store.left(store.departing().keys());
    scheduleDeadline(at);
    if (selectedId !== null) selectedLast = store.office().all.find((view) => view.id === selectedId) ?? selectedLast;
    if (wallAttention !== store.attention()) {
      wallAttention = store.attention();
      wall.setAttention(wallAttention);
    }
    wall.setLive({ office: store.office(), channels, warnings, services: processControls.services(), schedule: store.schedule(), quota, now: at });
    if (!connection.selectPending()) render();
  }
  function setControls(next: ControlsState) {
    processControls.setState(next);
    card.setControls(next);
    refresh.ask();
  }
  const handlers = {
    sessions(list: StandardEvent[]) {
      topBar.alive(now());
      store.setSessions(list);
      refresh.ask();
    },
    session(event: StandardEvent) {
      topBar.alive(now());
      store.setSession(event);
      refresh.ask();
    },
    attention(list: Attention) {
      const prevReady = new Map(store.attention().ready.map(turn => [turn.session, turn.since]));
      topBar.alive(now());
      store.setAttention(list);
      if (list.ready.some(turn => prevReady.get(turn.session) !== turn.since)) void usagePanel.load();
      refresh.ask();
    },
    settings(settings: Settings) {
      const sharing = settings.screen_share_mode === true;
      const privacyChanged = sharing !== screenShare;
      screenShare = sharing;
      if (settings.schedule !== undefined) setClockZone(settings.schedule.time_zone);
      store.setSettings(settings);
      card.setSettings(settings);
      wall.setSettings(settings.board ?? DEFAULT_BOARD, sharing);
      if (privacyChanged) renderSchedulePanel(store.schedule(), now(), sharing);
      if (privacyChanged && sharing) {
        listControls.clearQuery();
        processControls.clearStart();
        // Departed sessions and old task keys may never receive a masked replacement.
        closeDetail(true);
        // Returning focus to an actor can set hover again and schedule another preview.
        hoverId = null;
        preview.reset();
        update();
      } else if (privacyChanged) {
        if (selectedLast?.standIn === true) closeDetail(true);
        else card.clearCommands();
      }
      settingsPanel.sync(settings);
      alerts.settings(settings);
      usagePanel.settings(settings);
      if (!language.setOwner(settings.language)) return refresh.ask();
      relabel();
    },
    schedule(list: Schedule) {
      topBar.alive(now());
      store.setSchedule(list);
      renderSchedulePanel(list, now(), screenShare);
      processControls.render();
      refresh.ask();
    },
    notes(list: Notes) {
      topBar.alive(now());
      store.setNotes(list);
      refresh.ask();
    },
    // Hooks that do not reach the daemon would leave the office looking idle for hours (2026-10-31,
    // a Node upgrade): the daemon says so and the top bar shows it until it is over.
    channels(next: ChannelsStatus) {
      topBar.alive(now());
      channels = next;
      refresh.ask();
    },
    warnings(next: Warnings) {
      warnings = next;
      refresh.ask();
      topBar.alive(now());
      topBar.setWarnings(next);
      refreshCovered();
    },
    controls(next: ControlsState) {
      topBar.alive(now());
      setControls(next);
    },
    notification(notice: Notice) {
      if (!viewerMode) return;
      // The banner and the sound name the session's species: the office is worked out first.
      if (refresh.owed()) update();
      alerts.notice(notice);
    },
    alive() {
      topBar.alive(now());
      topBar.renderLastUpdate();
      refreshCovered();
    },
    status(status: Connection) {
      topBar.setConnection(status);
      if (status === "needs-pair" || status === "needs-launch" || status === "live") {
        // Older daemons may omit any of these initial snapshots.
        channels = NO_CHANNELS;
        warnings = null;
        topBar.setWarnings({ hooks: null });
        setControls(NO_CONTROLS);
      }
      settingsPanel.setAccess(viewerMode, status, currentToken() !== null);
      byId("pair-panel").hidden = status !== "needs-pair";
      byId("app").classList.toggle("is-pairing", status === "needs-pair");
      if (status === "live" && viewerMode && card.machine() === null) card.loadMachine().catch((error: unknown) => console.warn("agent-office: health unreachable", error));
      if (status === "live" && !viewerMode) void usagePanel.load();
      byId("viewer-alerts").hidden = !(viewerMode && status === "live");
      if (status === "live" && viewerMode && !pushStarted) {
        pushStarted = true;
        push.start();
      }
      topBar.renderLastUpdate();
      const note = byId("launch-note");
      note.hidden = status !== "needs-launch";
      // A refused link may mean someone else opened it first: say so instead of a plain "no access".
      if (status === "needs-launch" && launchRefused) note.dataset["refused"] = "true";
      refreshCovered();
    },
  };

  const listState = (): ListState => ({ office: store.office(), ...listControls.choice(), selectedId, screenShare, departing: store.departing(), seats: store.seating().seats, labelsShow: store.choices().labelsShow, needsMarker: store.choices().needsMarker, now, controlChip: (id) => processControls.chip(id) });
  const renderSummary = () => panel.renderSummary(listState());
  const renderList = () => panel.renderList(listState());
  const renderTargets = () => panel.renderTargets(listState());

  /** After a change of language choice: everything on screen is written again in the language shown now. */
  function relabel(): void {
    language.use();
    language.render();
    topBar.relabel();
    renderSchedulePanel(store.schedule(), now(), screenShare);
    usagePanel.render();
    alerts.relabel();
    push.relabel();
    loop.relabel();
    officeOnly.label();
    syncCardPanel();
    wall.relabel();
    card.relabel();
    processControls.relabel();
    settingsPanel.relabel();
    refreshCovered();
    refresh.ask();
  }

  function render(): void {
    topBar.renderLastUpdate();
    byId("app").classList.toggle("has-detail", selectedId !== null);
    renderSummary();
    renderTargets();
    renderList();
    card.renderDetail();
    processControls.render();
    preview.refresh();
    byId("office-panel").dataset["level"] = String(store.seating().level);
    byId("app").classList.toggle("is-crowded", store.office().inOffice.length > 6);
    drawScene();
  }

  function setHover(id: string): void {
    hoverId = id;
    preview.enter(id);
    drawScene();
  }
  function clearHover(id: string): void {
    if (hoverId === id) hoverId = null;
    preview.leave();
    if (store.seating().tidy.has(id)) refresh.ask();
    drawScene();
  }
  function select(id: string, source: HTMLElement | null): void {
    const view = store.office().all.find((item) => item.id === id);
    if (view === undefined) return;
    returnFocus = source;
    selectedId = id;
    selectedLast = view;
    preview.hide();
    syncCardPanel();
    render();
    if (mobile.matches) byId("close-detail").focus({ preventScroll: true });
  }
  function closeDetail(privacyChanged = false): void {
    // Clear hidden fields even if a previous card was already closed. Ordinary closes keep drafts.
    if (privacyChanged) card.clearDetail();
    if (selectedId === null) return;
    selectedId = null;
    selectedLast = null;
    hoverId = null;
    preview.hide();
    syncCardPanel();
    // Restore focus only after the new actor names and accessibility labels have been applied.
    if (privacyChanged || store.seating().tidy.size) store.derive(now(), { hoverId, selectedId });
    render();
    const back = returnFocus?.isConnected ? returnFocus : (targets.values().next().value ?? null);
    back?.focus({ preventScroll: true });
    returnFocus = null;
  }

  // The tabs, the search box and the list's conditions.
  const listControls = createListControls({
    on,
    officeOnly,
    changed(what) {
      if (what === "page") return render();
      if (what === "counts") renderSummary();
      renderList();
    },
  });
  card.wire(on);
  processControls.wire(on);
  usagePanel.wire(on);
  settingsPanel.wire(on);
  on(byId("expand-office"), "click", () => officeOnly.set(!officeOnly.isOn(), true));
  // Leaving full screen (Esc in the browser) also brings the list back.
  on(document, "fullscreenchange", () => {
    if (document.fullscreenElement === null && officeOnly.isOn()) officeOnly.set(false, false);
  });
  officeOnly.restore();
  on(byId("language-choice"), "change", () => {
    language.chooseFromMenu();
    relabel();
  });
  language.render();
  topBar.relabel();
  function setStripMode(active: boolean): void {
    if (active === loop.inStrip() || (active && viewerMode)) return;
    loop.setStripMode(active);
    if (active) {
      hoverId = null;
      preview.reset();
      wall.closeDialogs();
      if (settingsPanel.isOpen()) settingsPanel.close();
      if (document.fullscreenElement) officeOnly.set(false, false);
    }
    syncCardPanel();
    resizeScene();
    byId(active ? "strip-expand" : "strip-toggle").focus({ preventScroll: true });
  }
  const connection = wireConnection({ handlers, card, topBar, listControls, store, wall, on, closeDetail, select, setStripMode, inStrip: loop.inStrip });
  on(byId("strip-toggle"), "click", () => {
    if (document.body.dataset["mode"] !== "main") return;
    setStripMode(true);
    location.hash = "#mode=strip";
  });
  const expandStrip = () => { location.hash = "#mode=full"; };
  on(byId("strip-expand"), "click", expandStrip);
  on(byId("strip-needs"), "click", () => { location.hash = "#mode=full&tab=needs"; });
  on(byId("pair-form"), "submit", (event) => {
    event.preventDefault();
    submitPairing(connection.connect);
  });
  on(byId("sheet-backdrop"), "click", () => closeDetail());
  on(byId("preview-card"), "pointerenter", () => preview.hold());
  on(byId("preview-card"), "pointerleave", () => preview.hide());
  on(byId("preview-card"), "click", () => {
    const shown = preview.shownId();
    if (shown !== null) select(shown, targets.get(shown) ?? null);
  });
  on(byId("list-close"), "click", () => officeOnly.set(true, false));
  on(byId("list-handle"), "click", () => officeOnly.set(false, false));
  on(mobile, "change", () => {
    preview.hide();
    syncCardPanel();
  });
  on(document, "visibilitychange", () => {
    if (document.hidden) return loop.suspend();
    usagePanel.render();
    resizeScene();
  });
  on(document, "keydown", (event) => {
    const key = event as KeyboardEvent;
    if (loop.inStrip()) {
      if (key.key === "Escape") expandStrip();
      return;
    }
    // Esc in an open dialog (a record or the settings) closes only that dialog, and Tab stays inside it.
    if (wall.dialogOpen() || settingsPanel.isOpen()) return;
    if (key.key === "Escape") {
      preview.hide();
      // Esc closes an open card first; with none open it leaves the full-window office.
      if (selectedId !== null) closeDetail();
      else if (officeOnly.isOn()) officeOnly.set(false, false);
    }
    if (key.key === "Tab" && selectedId !== null && mobile.matches) keepFocusInSheet(key);
  });
  // Times on rows and cards move on even while nothing changes.
  const clock = setInterval(() => {
    if (loop.inStrip()) return;
    topBar.renderLastUpdate();
    renderList();
    renderTargets();
    loop.refreshBadges();
    card.renderDetail();
  }, 15_000);

  scene.ready.then(
    () => {
      topBar.setArt(null);
      render();
    },
    (error: unknown) => {
      topBar.setArt(error instanceof Error ? error.message : String(error));
      console.error("agent-office: art failed to load", error);
      render();
    },
  );

  syncCardPanel();
  render();
  // What depends on the clock alone (a scheduled task's bench window, its thread's rest at the desk) is derived again every half minute.
  const derived = setInterval(() => {
    if (!document.hidden) usagePanel.render();
    update();
  }, 30_000);
  connection.connect();

  return () => {
    connection.destroy();
    loop.destroy();
    card.clearDetail();
    refresh.clear();
    clearInterval(clock);
    clearInterval(derived);
    clearTimeout(deadline);
    preview.destroy();
    usagePanel.destroy();
    wall.destroy();
    for (const [target, type, listener] of listeners) target.removeEventListener(type, listener);
  };
}
