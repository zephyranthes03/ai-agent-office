// The miniature uses the same attention order, desk occupants and VIP count as the office.
import { byId, el, setData, setText } from "./dom.ts";
import { markerText, signalLabel, stateLabel, statusLine, tone } from "./format.ts";
import { t } from "./i18n/index.ts";
import { lightingTarget, type ResolvedLighting } from "./lighting.ts";
import { vipQueue } from "./lists.ts";
import { AGENT_NAMES, type Office, type SessionView } from "./model.ts";

export const STRIP_WIDTH = 370; // The remaining 50 pixels are the button rail.
export type StripSlot = { view: SessionView; x: number };

export function stripLamp(slots: readonly StripSlot[], lighting: ResolvedLighting): number {
  return slots.some(({ view }) => view.needs || view.seat === "work") ? lightingTarget(lighting) : 0;
}

export function stripColleagues(office: Office, max = 5): SessionView[] {
  const limit = Math.max(0, Math.min(5, max));
  if (!office.needsYou.length && !office.working.length) return office.resting.slice(0, Math.min(3, limit));
  // A scheduled run and its working thread can refer to the same colleague.
  const unique = new Map<string, SessionView>();
  for (const group of [office.needsYou, office.working]) {
    for (const view of group) {
      if (unique.size >= limit) break;
      unique.set(view.id, view);
    }
  }
  return [...unique.values()];
}

function label(view: SessionView, sharing: boolean): string {
  if (sharing) {
    // Settings can arrive before a replacement snapshot. Never reuse a title,
    // nickname, custom connector name or delegation target from the old one.
    const agent = Object.hasOwn(AGENT_NAMES, view.event.agent) ? AGENT_NAMES[view.event.agent] : t().page.agent;
    const status = view.needs ? signalLabel(view.needs.signal) : view.long ? t().format.longTurn : stateLabel(view.event.state);
    return `${view.identity.code} · ${agent} · ${status}`;
  }
  const parts = [...new Set([view.name, view.agentName]), statusLine(view)];
  const briefs = view.event.briefs;
  if (briefs?.length) {
    parts.push(`${t().briefs.title} ${briefs.length}`);
    if (briefs[0]!.headline) parts.push(briefs[0]!.headline);
  }
  return parts.join(" · ");
}

/** Update existing buttons in place so stream updates keep keyboard focus and the current tooltip. */
export function createDeskStrip() {
  const targets = byId("strip-targets");
  const tooltip = byId("strip-tooltip");
  const needs = byId<HTMLButtonElement>("strip-needs");
  const buttons = new Map<string, HTMLButtonElement>();
  let hovered: HTMLButtonElement | null = null;
  let focused: HTMLButtonElement | null = null;

  function showTooltip(): void {
    const active = hovered ?? focused;
    setText(tooltip, active?.getAttribute("aria-label") ?? "");
    tooltip.hidden = !active;
  }
  function target(id: string) {
    const button = el("button", "strip-target");
    button.type = "button";
    button.addEventListener("click", () => { location.hash = "#mode=full&session=" + encodeURIComponent(id); });
    button.addEventListener("pointerenter", () => { hovered = button; showTooltip(); });
    button.addEventListener("pointerleave", () => { hovered = null; showTooltip(); });
    button.addEventListener("focus", () => { focused = button; showTooltip(); });
    button.addEventListener("blur", () => { focused = null; showTooltip(); });
    buttons.set(id, button);
    return button;
  }
  function clear() {
    hovered = focused = null;
    showTooltip();
    buttons.clear();
    targets.replaceChildren();
    needs.removeAttribute("aria-label");
    needs.textContent = "";
  }
  function render(office: Office, sharing: boolean, now: number): StripSlot[] {
    const totalNeedsCount = vipQueue(office, sharing).length;
    setText(needs, String(totalNeedsCount));
    setData(needs, "quiet", String(totalNeedsCount === 0));
    needs.setAttribute("aria-label", `${t().page.needs} · ${totalNeedsCount}`);
    const roster = stripColleagues(office);
    byId("strip-quiet").hidden = roster.length !== 0;
    for (const [id, button] of buttons) {
      if (roster.some(view => view.id === id)) continue;
      if (hovered === button) hovered = null;
      if (focused === button) focused = null;
      button.remove();
      buttons.delete(id);
    }
    const slots = roster.map((view, index) => {
      const x = 166 + (index - (roster.length - 1) / 2) * (roster.length === 5 ? 64 : 74);
      const button = buttons.get(view.id) ?? target(view.id);
      button.style.left = `${100 * x / STRIP_WIDTH}%`;
      button.setAttribute("aria-label", label(view, sharing));
      setData(button, "tone", tone(view));
      const mark = markerText(view.marker, now);
      button.replaceChildren();
      if (mark) button.append(el("span", "strip-mark", mark.symbol));
      if (!sharing && view.event.briefs?.length) {
        const chip = el("span", "brief-indicator");
        chip.append(el("span", "brief-icon"));
        button.append(chip);
      }
      const here = targets.children[index];
      if (here !== button) targets.insertBefore(button, here ?? null);
      return { view, x };
    });
    showTooltip();
    return slots;
  }
  return { clear, render };
}
