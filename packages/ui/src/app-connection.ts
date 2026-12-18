// Launch links, desktop session links and the tab's cancellable event stream.
import { authenticate, detectMode, follow, viewerMode, type StreamHandlers } from "./client.ts";
import { openMessage, type createCard } from "./card.ts";
import { readFragment } from "./fragment.ts";
import type { Wall } from "./wall.ts";
import type { createTopBar } from "./top-bar.ts";
import type { OfficeStore } from "./office-store.ts";
import type { createListControls, ListControlsDeps } from "./list-controls.ts";

export function wireConnection(deps: {
  handlers: StreamHandlers;
  card: ReturnType<typeof createCard>;
  topBar: ReturnType<typeof createTopBar>;
  listControls: ReturnType<typeof createListControls>;
  store: OfficeStore;
  wall: Wall;
  on: ListControlsDeps["on"];
  closeDetail: () => void;
  setStripMode: (active: boolean) => void;
  inStrip: () => boolean;
  select: (id: string, source: null) => void;
}) {
  const { handlers, card, topBar, listControls, store, wall, on, closeDetail, select } = deps;
  let controller = new AbortController();
  /** A session named by `#session=` before the daemon listed it. */
  let wanted: string | null = null;
  let modeKnown = false;
  const reportStatus: StreamHandlers["status"] = status => {
    // A native modal stays above the workspace even when pairing hides it.
    if (status === "needs-launch" || status === "needs-pair") wall.closeDialogs();
    handlers.status(status);
  };
  function connect(): void {
    controller.abort();
    const current = new AbortController();
    controller = current;
    void (async () => {
      if (!modeKnown) {
        await detectMode();
        modeKnown = true;
        document.body.dataset["mode"] = viewerMode ? "viewer" : "main";
        wall.enable(!viewerMode);
        card.renderOpen();
        followFragment();
      }
      const token = await authenticate();
      if (current.signal.aborted) return;
      if (token === null) return reportStatus(viewerMode ? "needs-pair" : "needs-launch");
      await follow(token, { ...handlers, status: reportStatus }, current.signal);
    })().catch((error: unknown) => {
      console.error("agent-office: connection failed", error);
      handlers.status("failed");
    });
  }
  const listed = (id: string) => store.office().all.some(view => view.id === id);
  /** Keep the window mode, consuming one-shot actions so the same link works again. */
  function followFragment(): void {
    const fragment = readFragment(location.hash);
    if (fragment === null) return;
    if (fragment.mode !== null) deps.setStripMode(!viewerMode && fragment.mode === "strip");
    const keep = deps.inStrip() ? "#mode=strip" : fragment.mode === "full" ? "#mode=full" : "";
    if (location.hash !== keep) history.replaceState(null, "", location.pathname + location.search + keep);
    if (fragment.notificationsBlocked !== null) topBar.setNotificationsBlocked(fragment.notificationsBlocked);
    if (deps.inStrip()) {
      wanted = null;
      return;
    }
    if (fragment.tab !== null) {
      wanted = null;
      closeDetail();
      if (fragment.mode === "full" && fragment.tab === "needs") listControls.openNeedsTab();
      else listControls.showTab(fragment.tab);
    }
    const { session, opened } = fragment;
    if (session === null) return;
    // The desktop app opens the session before it shows the card, and says how it went.
    if (opened !== null) {
      const active = store.office().present.some((view) => view.id === session);
      card.setOpened({ id: session, text: () => openMessage(opened.means, opened.reason, active), command: null });
    }
    wanted = listed(session) ? null : session;
    if (wanted === null) select(session, null);
  }
  // A new launch link pasted into an open tab changes only the fragment, which reloads nothing.
  on(window, "hashchange", () => {
    if (location.hash.startsWith("#launch=")) connect();
    else if (!location.hash && deps.inStrip()) location.replace("#mode=full");
    else if (modeKnown) followFragment();
  });

  return {
    connect,
    selectPending(): boolean {
      if (wanted === null || !listed(wanted)) return false;
      const id = wanted;
      wanted = null;
      select(id, null);
      return true;
    },
    destroy: () => controller.abort(),
  };
}
