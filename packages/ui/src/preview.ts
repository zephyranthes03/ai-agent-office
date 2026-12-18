// The hover preview: a small card over the office about the colleague or row under the pointer. It
// appears a moment after the pointer arrives (except for the pinned session or on a touch screen),
// lingers a moment after it leaves so the pointer can reach it, and follows its colleague as the scene
// moves. The page's state is read when it is used. Session text is always set as text.
import type { SessionBrief } from "@agent-office/core";
import { byId, el } from "./dom.ts";
import { ago, toolLine } from "./format.ts";
import { t } from "./i18n/index.ts";
import { agentLine } from "./model.ts";
import type { Office } from "./model.ts";
import type { ActorBox } from "./scene.ts";
import { briefCount, pill, star } from "./widgets.ts";

/** Delay before the preview shows for a hovered colleague, and before it hides once the pointer has left. */
export const SHOW_AFTER_MS = 220;
export const HIDE_AFTER_MS = 180;

export type PreviewDeps = {
  state: () => { office: Office; selectedId: string | null; screenShare: boolean };
  /** Whether hovering may show it now (not on a phone-sized screen). */
  enabled: () => boolean;
  now: () => number;
  /** The scene's colleagues as drawn in the last frame. */
  actors: () => readonly ActorBox[] | undefined;
  /** The buttons over the scene's colleagues, which the preview describes while it is shown. */
  targets: ReadonlyMap<string, HTMLElement>;
};

export function createPreview({ state, enabled, now, actors, targets }: PreviewDeps) {
  const pages = new Map<string, number>();
  let shownId: string | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let lastLeft: number | undefined;
  let lastTop: number | undefined;
  let sideWidth: number | undefined;
  let clipping: { body: HTMLElement; more: HTMLElement } | null = null;

  function checkClipping(): void {
    if (!clipping) return;
    const { body, more } = clipping;
    more.hidden = body.scrollHeight <= body.clientHeight && !body.textContent?.endsWith("…");
  }

  function briefNote(id: string, stack: SessionBrief[]) {
    const index = Math.min(pages.get(id) ?? 0, stack.length - 1);
    const brief = stack[index]!;
    const words = t().briefs;
    const note = el("div", "preview-brief");
    const head = el("div", "brief-header");
    head.append(el("strong", "brief-title", brief.headline || words[brief.source]));
    if (stack.length > 1) {
      const step = (delta: number, label: string) => {
        const button = el("button", "brief-step", delta < 0 ? "‹" : "›");
        button.type = "button";
        button.setAttribute("aria-label", label);
        button.addEventListener("click", event => {
          event.stopPropagation();
          if (shownId !== id || state().screenShare) return;
          clearTimeout(timer);
          pages.set(id, (index + delta + stack.length) % stack.length);
          show(id);
        });
        return button;
      };
      const page = el("span", "brief-page", `${index + 1} / ${stack.length}`);
      head.append(briefCount(stack.length), step(-1, words.previous), page, step(1, words.next));
    }
    const body = el("p", "brief-text", brief.text);
    const more = el("span", "brief-more", words.more);
    note.append(head, body, more);
    return { note, body, more };
  }

  function show(id: string): void {
    const { office, selectedId, screenShare } = state();
    const view = office.present.find((item) => item.id === id) ?? office.all.find((item) => item.id === id);
    if (view === undefined || selectedId === id || !enabled()) return hide();
    if (shownId !== null && id !== shownId) targets.get(shownId)?.removeAttribute("aria-describedby");
    shownId = id;
    const card = byId("preview-card");
    card.style.setProperty("--identity-color", view.identity.color);
    const name = el("p", "preview-name");
    name.append(...star(view), view.name);
    name.append(" ", el("span", "identity-code", view.identity.code));
    const line = el("div", "preview-state");
    line.append(pill(view, now()));
    const tool = toolLine(view);
    const parts: HTMLElement[] = [name, el("p", "preview-task", agentLine(view)), line, el("p", "preview-task", `${tool.label} · ${tool.value}`)];
    const stack = screenShare ? [] : view.event.briefs ?? [];
    const brief = stack.length ? briefNote(id, stack) : null;
    card.classList.toggle("has-brief", brief !== null);
    card.setAttribute("role", stack.length > 1 ? "group" : "tooltip");
    if (brief) parts.push(brief.note);
    parts.push(el("p", "preview-facts", t().app.lastSignal(ago(view.event.ts, now()))), el("span", "preview-tip", t().app.clickForDetail));
    card.replaceChildren(...parts);
    card.hidden = false;
    clipping = brief;
    checkClipping();
    targets.get(id)?.setAttribute("aria-describedby", "preview-card");
    place();
  }

  function hide(): void {
    clearTimeout(timer);
    if (shownId !== null) targets.get(shownId)?.removeAttribute("aria-describedby");
    shownId = null;
    clipping = null;
    const card = byId("preview-card");
    if (sideWidth !== undefined) {
      sideWidth = undefined;
      card.style.maxWidth = "";
    }
    card.hidden = true;
    card.classList.toggle("has-brief", false);
    card.replaceChildren();
  }

  /** Prefer above, then below. A tall note can sit beside the actor instead. */
  function place(): void {
    const box = actors()?.find((actor) => actor.id === shownId);
    const card = byId("preview-card");
    // A row's preview without a character in view sits at the top of the stage.
    const stage = byId("stage");
    // Restore the natural width when the stage grows or the actor moves away.
    const room = box ? Math.max(box.left, stage.clientWidth - box.left - box.width) - 20 : Infinity;
    if (sideWidth !== undefined && room !== sideWidth) {
      sideWidth = undefined;
      card.style.maxWidth = "";
      checkClipping();
    }
    let width = card.offsetWidth;
    let height = card.offsetHeight;
    let left = 12;
    let top = 48;
    if (box !== undefined) {
      left = box.anchorX - width / 2;
      const above = box.anchorY - height - 12;
      const below = box.top + box.height + 12;
      if (above >= 10) top = above;
      else if (below + height <= stage.clientHeight - 8) top = below;
      else {
        if (room < width && room > 0 && sideWidth !== room) {
          sideWidth = room;
          card.style.maxWidth = `${room}px`;
          checkClipping();
          width = card.offsetWidth;
          height = card.offsetHeight;
        }
        const edge = box.left + box.width;
        left = stage.clientWidth - edge >= box.left ? edge + 12 : box.left - width - 12;
        top = box.top + (box.height - height) / 2;
      }
    }
    left = Math.max(8, Math.min(left, stage.clientWidth - width - 8));
    top = Math.max(8, Math.min(top, stage.clientHeight - height - 8));
    if (left !== lastLeft) {
      card.style.left = `${left}px`;
      lastLeft = left;
    }
    if (top !== lastTop) {
      card.style.top = `${top}px`;
      lastTop = top;
    }
  }

  return {
    /** The session the preview is about, null while hidden. */
    shownId: () => shownId,
    show,
    hide,
    reset() {
      pages.clear();
      hide();
    },
    refresh() {
      const { office, screenShare } = state();
      if (screenShare) pages.clear();
      for (const [id, index] of pages) {
        const size = office.all.find(view => view.id === id)?.event.briefs?.length ?? 0;
        if (size <= 1) pages.delete(id);
        else if (index >= size) pages.set(id, size - 1);
      }
      if (shownId !== null) show(shownId);
    },
    place,
    /** The pointer reached a colleague or a row: show its preview after a moment. */
    enter(id: string): void {
      clearTimeout(timer);
      if (state().selectedId === id || !enabled()) return hide();
      timer = setTimeout(() => show(id), SHOW_AFTER_MS);
    },
    /** The pointer left: hide after a moment, unless it reaches the preview first (`hold`). */
    leave(): void {
      clearTimeout(timer);
      timer = setTimeout(hide, HIDE_AFTER_MS);
    },
    /** The pointer is on the preview itself: keep it. */
    hold(): void {
      clearTimeout(timer);
    },
    destroy(): void {
      clearTimeout(timer);
    },
  };
}
