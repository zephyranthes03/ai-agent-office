// The stack belongs to a single selection. Only the browser clipboard sees the draft.
// Neither the draft nor the original URL belongs in a control request.
import type { BriefDecision, SessionBrief, SettingsPatch } from "@agent-office/core";
import { briefUrlTarget, normalizeTrustedHost } from "../../core/src/briefs.ts";
import { currentToken, saveSettings, viewerMode, type SaveResult, type Settings } from "./client.ts";
import { byId, el } from "./dom.ts";
import { ago } from "./format.ts";
import { t } from "./i18n/index.ts";
import { agentLabel, NO_CONTROLS, type ControlsState, type ControlRequest } from "./model.ts";
import { postControl } from "./process-controls.ts";

export type Dismissed = (session: string, removed: readonly SessionBrief[]) => void;
type Feedback = "copyFailed" | "copied" | "starting" | "started" | "startFailed" | "opened" | "openedSession" | "openFailed" | "trustFailed" | "dismissFailed" | "replyFailed";
type Operation = "copy" | "start" | "open" | "dismiss" | { choiceId: string };
type SaveTrust = (patch: SettingsPatch<"api">, signal: AbortSignal) => Promise<SaveResult>;
type BriefSettings = Pick<Settings, "trusted_open_hosts" | "allowed_url_schemes" | "agent_names" | "screen_share_mode">;
type Result = { id: string | null; message: Feedback; request?: string };

function sameBrief(a: SessionBrief, b: SessionBrief | undefined): boolean {
  return a === b || (a.id === b?.id && a.at === b.at && a.source === b.source && a.text === b.text &&
    a.headline === b.headline && a.open_url === b.open_url && a.task?.prompt === b.task?.prompt &&
    a.task?.agent === b.task?.agent && a.task?.cwd === b.task?.cwd &&
    a.choices?.length === b.choices?.length && !a.choices?.some((choice, i) =>
      choice.id !== b.choices?.[i]?.id || choice.label !== b.choices[i]?.label) &&
    a.decided?.choice_id === b.decided?.choice_id && a.decided?.label === b.decided?.label && a.decided?.at === b.decided?.at);
}

function action(label: string, className: string, run: () => void): HTMLButtonElement {
  const button = el("button", className, label);
  button.type = "button";
  button.addEventListener("click", run);
  return button;
}

async function post(session: string, path: string, id: string | null, signal: AbortSignal, choiceId?: string) {
  const reply = await fetch(`/v1/sessions/${encodeURIComponent(session)}/${path}`, {
    method: "POST", signal, cache: "no-store",
    headers: { authorization: `Bearer ${currentToken() ?? ""}`, "content-type": "application/json" },
    body: JSON.stringify(id === null ? {} : { brief_id: id, choice_id: choiceId }),
  });
  if (!reply.ok) throw new Error(`Brief action HTTP ${reply.status}`);
  return await reply.json() as { ok?: boolean; means?: string | null; decision?: BriefDecision & { brief_id: string } };
}

function outcome(request: ControlRequest): Feedback {
  if (request.status === "requested" || request.status === "sent") return "starting";
  return request.status === "confirmed" ? "started" : "startFailed";
}

export function createBriefs(now: () => number, dismissed?: Dismissed,
  save: SaveTrust = (patch, signal) => saveSettings(patch, currentToken(), signal)) {
  const root = byId("detail-briefs");
  let settings: BriefSettings = {};
  let confirmation: { slot: HTMLElement; panel: HTMLElement } | null = null;
  let confirmLatest: (() => void) | null = null;
  const targetOf = (brief: SessionBrief) => briefUrlTarget(brief.open_url, settings.trusted_open_hosts, settings.allowed_url_schemes);
  let agents = NO_CONTROLS.start.agents;
  let requests = NO_CONTROLS.requests;
  let session: string | null = null;
  let stack: SessionBrief[] = [];
  let canReply = false;
  // Bridge an HTTP acknowledgement arriving before the next authoritative session frame.
  const confirmed = new Map<SessionBrief, BriefDecision>();
  let generation = new AbortController();
  let busy = false;
  let activeId: string | null = null;
  let result: Result | null = null;
  let language = "";
  const times = new Map<SessionBrief, HTMLElement>();
  const messages = new Map<string | null, HTMLElement>();
  const buttons: HTMLButtonElement[] = [];

  function clear() {
    generation.abort();
    generation = new AbortController();
    confirmation = confirmLatest = null;
    session = null;
    stack = [];
    canReply = false;
    confirmed.clear();
    busy = false;
    activeId = null;
    result = null;
    times.clear();
    messages.clear();
    buttons.length = 0;
    root.hidden = true;
    root.replaceChildren();
  }

  function status(id: string | null) {
    const node = el("p", "brief-feedback");
    node.setAttribute("role", "status");
    messages.set(id, node);
    return node;
  }

  function feedback() {
    for (const [id, node] of messages) {
      const message = result?.id === id ? result.message : null;
      node.textContent = message === null ? "" : message === "copyFailed" ? t().app.copyFailed : t().briefs[message];
      node.hidden = message === null;
      node.classList.toggle("is-failed", message?.endsWith("Failed") === true);
    }
    for (const button of buttons) button.disabled = busy || result?.message === "starting";
  }

  // One operation at a time. An in-progress clipboard write cannot be cancelled, so
  // check the generation again before asking the daemon to open a terminal.
  async function run(id: string | null, operation: Operation, trust = false) {
    if (session === null || busy || result?.message === "starting" || (viewerMode && operation !== "copy")) return;
    const brief = stack.find(item => item.id === id);
    const { signal } = generation;
    const removed = brief ? [brief] : stack;
    const target = session;
    closeConfirmation();
    busy = true;
    activeId = id;
    result = null;
    feedback();
    let failure: Feedback = "copyFailed";
    try {
      if (typeof operation === "object") {
        if (!canReply || settings.screen_share_mode || brief?.source !== "explicit" || brief.decided || confirmed.has(brief)) return;
        const choice = brief.choices?.find(item => item.id === operation.choiceId);
        if (!choice) return;
        failure = "replyFailed";
        const { ok, decision } = await post(target, "briefs/decide", brief.id, signal, choice.id);
        if (signal.aborted) return;
        if (!ok || decision?.brief_id !== brief.id || decision.choice_id !== choice.id) throw new Error("Reply not acknowledged");
        confirmed.set(brief, decision);
        paint();
        updateTimes();
      } else if (operation === "dismiss") {
        failure = "dismissFailed";
        const reply = await post(target, "briefs/dismiss", id, signal);
        if (!reply.ok) throw new Error("Dismissal not acknowledged");
        if (!signal.aborted) dismissed?.(target, removed);
      } else if (operation === "open") {
        failure = "openFailed";
        if (!brief) return;
        const link = targetOf(brief);
        if (!link) return;
        if (trust && !link.trusted) {
          failure = "trustFailed";
          const host = normalizeTrustedHost(link.host);
          if (!host) {
            result = { id, message: failure };
            return;
          }
          const hosts = [...new Set([...(settings.trusted_open_hosts ?? []), host])];
          const saved = await save({ trusted_open_hosts: hosts }, signal);
          if (signal.aborted) return;
          if (!saved.ok || saved.settings.screen_share_mode || !Array.isArray(saved.settings.trusted_open_hosts) ||
            !saved.settings.trusted_open_hosts.includes(host)) {
            result = { id, message: failure };
            return;
          }
          setSettings({ ...settings, trusted_open_hosts: saved.settings.trusted_open_hosts });
          failure = "openFailed";
        }
        const reply = await post(target, "open", brief.id, signal);
        if (!signal.aborted) result = { id, message: reply.means === "link" ? "opened" :
          typeof reply.means === "string" ? "openedSession" : "openFailed" };
      } else {
        const task = brief?.task;
        if (!task) return;
        await navigator.clipboard.writeText(task.prompt);
        if (signal.aborted) return;
        const agent = task.agent ?? "claude-code";
        if (operation === "copy" || !task.cwd || !agents.includes(agent)) {
          result = { id, message: "copied" };
          return;
        }
        failure = "startFailed";
        result = { id, message: "starting" };
        feedback();
        const { request } = await postControl("/v1/controls/start", { agent, cwd: task.cwd }, signal);
        if (signal.aborted) return;
        if (!request) result = { id, message: "startFailed" };
        else {
          // A controls event can precede the HTTP answer.
          const latest = requests.find(item => item.id === request.id) ?? request;
          result = { id, message: outcome(latest), request: request.id };
        }
      }
    } catch (error) {
      if (!signal.aborted) {
        console.warn("agent-office: brief action failed", typeof operation === "string" ? operation : "decide", error instanceof Error ? error.name : "unknown");
        result = { id, message: failure };
      }
    } finally {
      if (!signal.aborted) {
        busy = false;
        feedback();
      }
    }
  }

  function button(label: string, className: string, id: string | null, operation: Operation) {
    const signal = generation.signal;
    const control = action(label, className, () => {
      if (!signal.aborted && buttons.includes(control)) void run(id, operation);
    });
    buttons.push(control);
    return control;
  }

  function closeConfirmation() {
    confirmation?.slot.replaceChildren();
    confirmation = null;
  }

  function addLink(card: HTMLElement, brief: SessionBrief) {
    const link = targetOf(brief);
    if (!link || viewerMode) return;
    const words = t().briefs;
    if (link.trusted) {
      card.append(button(words.open, "brief-open", brief.id, "open"));
      return;
    }
    const { host, url } = link;
    const slot = el("div");
    const opener = action(words.openExternal(host), "brief-open", show);
    buttons.push(opener);
    card.append(opener, slot);
    // An empty session-open request also opens the newest explicit note.
    if (stack[0] === brief) confirmLatest = show;
    function show() {
      if (opener.disabled || !buttons.includes(opener)) return;
      closeConfirmation();
      result = null;
      feedback();
      const panel = el("div", "brief-confirm");
      panel.setAttribute("role", "alertdialog");
      panel.setAttribute("aria-label", words.openExternal(host));
      const warning = el("p", undefined, words.warning);
      warning.id = "brief-confirm-warning";
      panel.setAttribute("aria-describedby", warning.id);
      const cancel = () => {
        if (confirmation?.panel !== panel) return;
        closeConfirmation();
        opener.focus();
      };
      panel.addEventListener("keydown", event => {
        if (event.key !== "Escape") return;
        event.stopPropagation();
        cancel();
      });
      const cancelButton = action(t().settings.cancel, "brief-cancel", cancel);
      const open = (trust: boolean) => {
        if (confirmation?.panel === panel) void run(brief.id, "open", trust);
      };
      panel.append(el("strong", "brief-host", host), el("code", "brief-url", url),
        warning, cancelButton, action(words.trust, "brief-trust", () => open(true)),
        action(words.once, "brief-once", () => open(false)));
      slot.replaceChildren(panel);
      confirmation = { slot, panel };
      cancelButton.focus();
    }
  }

  function addChoices(card: HTMLElement, brief: SessionBrief) {
    if (brief.source !== "explicit") return;
    const decision = brief.decided ?? confirmed.get(brief);
    const choices = canReply ? brief.choices : undefined;
    if (!choices?.length && !decision) return;
    const group = el("div", "brief-choices");
    for (const { id, label } of choices ?? []) {
      const selected = decision?.choice_id === id;
      if (!viewerMode && !decision) {
        group.append(button(label, "brief-choice", brief.id, { choiceId: id }));
      } else {
        // Inert chips have no click listener and are never enabled by feedback().
        const chip = el("button", selected ? "brief-choice is-chosen" : "brief-choice", selected ? "✓ " + label : label);
        chip.type = "button";
        chip.disabled = true;
        group.append(chip);
      }
    }
    if (choices?.length) card.append(group);
    if (decision || viewerMode) {
      const note = el("p", "brief-reply", decision ? t().briefs.queued(decision.label) : t().briefs.replyOnComputer);
      note.setAttribute("role", "status");
      card.append(note);
    }
  }

  function note(brief: SessionBrief) {
    const words = t().briefs;
    const card = el("article", "brief-note");
    const head = el("div", "brief-header");
    const time = el("span", "brief-time");
    times.set(brief, time);
    head.append(time);
    if (!viewerMode) head.append(button(words.dismiss, "brief-dismiss", brief.id, "dismiss"));
    card.append(head);
    if (brief.headline) card.append(el("h4", "brief-title", brief.headline));
    card.append(el("p", "brief-text", brief.text));
    addChoices(card, brief);
    addLink(card, brief);
    const task = brief.task;
    if (task) {
      const agent = task.agent ?? "claude-code";
      const start = !viewerMode && Boolean(task.cwd) && agents.includes(agent);
      const dispatch = el("section", "brief-dispatch");
      dispatch.append(el("h5", undefined, words.dispatch), el("strong", "dispatch-agent", agentLabel(agent, settings.agent_names)));
      if (task.cwd) dispatch.append(el("code", "dispatch-cwd", task.cwd));
      const prompt = el("pre", "dispatch-prompt", task.prompt);
      prompt.setAttribute("aria-label", words.draft);
      dispatch.append(prompt, el("p", "dispatch-review", words.review),
        button(start ? words.start : words.copy, "dispatch-action", brief.id, start ? "start" : "copy"));
      card.append(dispatch);
    }
    card.append(status(brief.id));
    return card;
  }

  function paint() {
    confirmation = confirmLatest = null;
    times.clear();
    messages.clear();
    buttons.length = 0;
    language = t().locale;
    const head = el("div", "brief-header");
    head.append(el("h3", undefined, `${t().briefs.title} · ${stack.length}`));
    if (!viewerMode) head.append(button(t().briefs.clear, "brief-clear", null, "dismiss"));
    root.replaceChildren(head, status(null), ...stack.map(note));
    root.hidden = false;
    feedback();
  }

  function updateTimes() {
    for (const [brief, time] of times) time.textContent = `${t().briefs[brief.source]} · ${ago(brief.at, now())}`;
  }

  function setSettings(next: BriefSettings) {
    settings = next;
    if (next.screen_share_mode) clear();
    else if (session !== null) {
      paint();
      updateTimes();
    }
  }

  return {
    clear,
    setSettings,
    confirmSessionLink() {
      if (!confirmLatest) return false;
      confirmLatest();
      return true;
    },
    render(id: string, briefs: SessionBrief[], allowReplies: boolean) {
      if (settings.screen_share_mode || !briefs.length) {
        if (session !== null) clear();
        return;
      }
      const changed = stack !== briefs && (confirmed.size > 0 || stack.length !== briefs.length || stack.some((item, i) => !sameBrief(item, briefs[i])));
      if (id !== session || changed || canReply !== allowReplies) {
        // A new note must not cancel a launch still being confirmed for another note.
        // Editing or removing the action's own target invalidates the old continuation.
        const active = stack.find(item => item.id === activeId);
        if (id !== session || (canReply && !allowReplies) || (active && !briefs.some(item => sameBrief(active, item)))) clear();
        session = id;
        canReply = allowReplies;
        confirmed.clear();
        stack = briefs;
        paint();
      } else {
        stack = briefs;
        if (language !== t().locale) paint();
      }
      updateTimes();
    },
    setControls(next: ControlsState) {
      const changed = agents.join() !== next.start.agents.join();
      agents = next.start.agents;
      requests = next.requests;
      if (session === null) return;
      const request = result?.request;
      if (request && result) {
        const latest = next.requests.find(item => item.id === request);
        if (latest) result.message = outcome(latest);
      }
      if (changed) {
        paint();
        updateTimes();
      } else feedback();
    },
  };
}
