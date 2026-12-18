// The settings dialog (index.html's #settings-dialog): the owner's office-wide settings — the office's
// language, how sessions get their characters, whose name tags show and the needs-you light, the
// notification sound and finished-turn alerts, and when colleagues stroll and go home. Save sends only
// what changed (PATCH /v1/settings); only the daemon's answer counts as saved, and every open screen
// then follows its `settings` event. A failed save says why and keeps the owner's edits. The viewer
// never shows the dialog: its listener changes nothing. The dialog is the page's own markup; this
// module only sets values and text, never markup.
import type { SettingsPatch } from "@agent-office/core";
import type { Connection, SaveResult, Settings } from "./client.ts";
import { createConnectorsPanel } from "./connectors-panel.ts";
import { byId } from "./dom.ts";
import { messagesOf, t } from "./i18n/index.ts";
import { isLightingMode, type LightingMode } from "./lighting.ts";
import { OWNER_CHOICES, OWNER_DEFAULTS, OWNER_KEYS, OWNER_TIMER_MAX, ownerSettings } from "./settings.ts";
import type { OwnerKey, OwnerSettings } from "./settings.ts";

type Toggle = typeof TOGGLES[number];
type Timer = keyof typeof OWNER_TIMER_MAX;
/** The form as it stands: each box ticked or not, each menu's value and each timer's text as typed. */
export type SettingsDraft = { [K in OwnerKey]: K extends Toggle ? boolean : string };
/** A save to send, or the timer the daemon would refuse as typed. */
export type PatchResult = { patch: SettingsPatch } | { invalid: Timer };

/** The form's controls by setting (index.html). */
export const SETTING_FIELDS: Readonly<Record<OwnerKey, string>> = {
  language: "setting-language",
  cast: "setting-cast",
  labels_show: "setting-labels",
  needs_you_glow: "setting-glow",
  notification_sound: "setting-sound",
  notifications_ready: "setting-ready",
  show_briefs: "setting-briefs",
  wander_after_s: "setting-wander",
  away_after_min: "setting-away",
};
const TOGGLES = ["needs_you_glow", "notifications_ready", "show_briefs"] as const satisfies readonly OwnerKey[];
const TIMERS: readonly Timer[] = ["wander_after_s", "away_after_min"];
const isToggle = (key: OwnerKey): key is Toggle => (TOGGLES as readonly OwnerKey[]).includes(key);
const isTimer = (key: OwnerKey): key is Timer => (TIMERS as readonly OwnerKey[]).includes(key);

/** A timer's text as a whole number from 0 to `max`; undefined for anything else (blank, a fraction, a sign, an exponent). */
function wholeNumber(text: string, max: number): number | undefined {
  const trimmed = text.trim();
  if (!/^\d{1,5}$/.test(trimmed)) return undefined;
  const value = Number(trimmed);
  return value <= max ? value : undefined;
}

/** The form showing `values`. */
export function draftOf(values: OwnerSettings): SettingsDraft {
  return { ...values, wander_after_s: String(values.wander_after_s), away_after_min: String(values.away_after_min) };
}

/**
 * What to send for the form: each setting the daemon told (`changeable`) whose value differs from the
 * saved one, in the daemon's terms. A timer left as it was shown is not checked again; one changed to
 * anything but a whole number in range stops the save. A menu value the daemon would not take is left out.
 */
export function patchOf(saved: OwnerSettings, draft: SettingsDraft, changeable: Iterable<OwnerKey>): PatchResult {
  const patch: Record<string, unknown> = {};
  for (const key of changeable) {
    if (isToggle(key)) {
      if (draft[key] !== saved[key]) patch[key] = draft[key];
    } else if (isTimer(key)) {
      if (draft[key].trim() === String(saved[key])) continue;
      const value = wholeNumber(draft[key], OWNER_TIMER_MAX[key]);
      if (value === undefined) return { invalid: key };
      if (value !== saved[key]) patch[key] = value;
    } else {
      const allowed: readonly string[] = OWNER_CHOICES[key];
      if (draft[key] !== saved[key] && allowed.includes(draft[key])) patch[key] = draft[key];
    }
  }
  return { patch: patch as SettingsPatch };
}

/** Whether the form differs from what is saved (a timer typed wrong counts: Save then says why). */
export const unsaved = (result: PatchResult): boolean => "invalid" in result || Object.keys(result.patch).length > 0;

/**
 * The top bar's Settings button: never on the viewer, hidden until the page has once been connected
 * (the daemon's settings arrive with the stream), and not usable while the stream is down or the page
 * holds no token.
 */
export function triggerState(viewer: boolean, connection: Connection, connected: boolean, token: boolean): { hidden: boolean; disabled: boolean } {
  return { hidden: viewer || !connected, disabled: viewer || !token || connection !== "live" };
}

/** What a failed save says. */
export function saveError(result: Extract<SaveResult, { ok: false }>): string {
  const words = t().settings;
  return Object.hasOwn(words.errors, result.error) ? words.errors[result.error]! : words.failed(result.status);
}

type Status = { kind: "idle" } | { kind: "saving" } | { kind: "saved" } | { kind: "error"; text: () => string };
type On = (target: EventTarget, type: string, listener: EventListener) => void;
export type SettingsPanelDeps = {
  /** Local to the display. Never part of the owner's draft or PATCH. */
  lighting?: { getLighting: () => LightingMode; setLighting: (mode: LightingMode) => void };
  /** Sends the changed settings to the daemon (client.ts saveSettings). */
  save: (patch: SettingsPatch) => Promise<SaveResult>;
  /** The daemon's settings after a save, for the rest of the page to follow at once. */
  applied: (settings: Settings) => void;
};
export type SettingsPanel = ReturnType<typeof createSettingsPanel>;

export function createSettingsPanel({ save, applied, lighting }: SettingsPanelDeps) {
  const trigger = byId<HTMLButtonElement>("settings-button");
  const dialog = byId<HTMLDialogElement>("settings-dialog");
  const connectorsPanel = createConnectorsPanel();
  let sharing = false;
  function refreshConnectors() {
    if (dialog.open && !trigger.hidden && !trigger.disabled && !sharing) void connectorsPanel.refresh();
    else connectorsPanel.hide();
  }
  const status = byId("settings-status");
  const saveButton = byId<HTMLButtonElement>("settings-save");
  const cancelButton = byId<HTMLButtonElement>("settings-cancel");
  const field = (key: OwnerKey) => byId<HTMLInputElement | HTMLSelectElement>(SETTING_FIELDS[key]);
  const lightingMenu = byId<HTMLSelectElement>("setting-lighting");
  function syncLighting(): void {
    if (lighting) lightingMenu.value = lighting.getLighting();
  }
  syncLighting();

  /** What the daemon last said (its defaults for what it did not say), and which settings it said. */
  let saved: OwnerSettings = { ...OWNER_DEFAULTS };
  let known = new Set<OwnerKey>();
  let state: Status = { kind: "idle" };
  let invalid: Timer | null = null;
  /**
   * Saves sent and not yet answered, and the changes the latest one sends. Save waits for the answer
   * even across closing and reopening the dialog: until then the form stays locked, showing what is
   * being sent, and the dialog says it is saving.
   */
  let inFlight = 0;
  let sending: SettingsPatch = {};
  /** Whether the stream has been live once (the daemon's settings come with it). */
  let connected = false;
  let backdropPress = false;

  function read(): SettingsDraft {
    const draft: Record<string, string | boolean> = {};
    for (const key of OWNER_KEYS) draft[key] = isToggle(key) ? (field(key) as HTMLInputElement).checked : field(key).value;
    return draft as SettingsDraft;
  }
  function write(key: OwnerKey, draft: SettingsDraft): void {
    if (isToggle(key)) (field(key) as HTMLInputElement).checked = draft[key];
    else field(key).value = draft[key];
  }
  const pending = () => patchOf(saved, read(), known);

  /** Writes the open dialog's state (a closed one is written afresh when it opens). */
  function render(): void {
    if (!dialog.open) return;
    const saving = state.kind === "saving";
    for (const key of OWNER_KEYS) {
      const control = field(key);
      control.disabled = saving || !known.has(key);
      if (isTimer(key)) control.setAttribute("aria-invalid", String(invalid === key));
    }
    const changed = unsaved(pending());
    saveButton.disabled = saving || !changed;
    cancelButton.textContent = changed ? t().settings.cancel : t().settings.close;
    dialog.setAttribute("aria-busy", String(saving));
    status.dataset["state"] = state.kind;
    status.textContent = state.kind === "saving" ? t().settings.saving : state.kind === "saved" ? t().settings.saved : state.kind === "error" ? state.text() : "";
  }

  /** The daemon's settings: the form follows them, except where the owner has changed a value and not saved it yet. */
  function sync(settings: Settings): void {
    if (sharing !== (settings.screen_share_mode === true)) {
      sharing = settings.screen_share_mode === true;
      refreshConnectors();
    }
    const sent = ownerSettings(settings);
    const next: OwnerSettings = { ...OWNER_DEFAULTS, ...sent };
    if (dialog.open) {
      const before = draftOf(saved);
      const draft = read();
      const shown = draftOf(next);
      for (const key of OWNER_KEYS) if (draft[key] === before[key]) write(key, shown);
    }
    saved = next;
    known = new Set(OWNER_KEYS.filter((key) => sent[key] !== undefined));
    render();
  }

  function open(): void {
    if (trigger.hidden || trigger.disabled || dialog.open) return;
    // Reopened while a save is on its way: the form shows the changes being sent and stays saving.
    const shown = draftOf(inFlight > 0 ? { ...saved, ...sending } : saved);
    for (const key of OWNER_KEYS) write(key, shown);
    if (inFlight === 0) state = { kind: "idle" };
    invalid = null;
    dialog.showModal();
    refreshConnectors();
    render();
  }
  const close = () => dialog.close();

  async function submit(): Promise<void> {
    if (inFlight > 0) return;
    const result = pending();
    if ("invalid" in result) {
      invalid = result.invalid;
      // Worded when shown, so a language changed meanwhile (relabel) rewords it.
      state = { kind: "error", text: () => (result.invalid === "away_after_min" ? t().settings.invalidAway : t().settings.invalidWander) };
      render();
      field(result.invalid).focus();
      return;
    }
    invalid = null;
    if (!unsaved(result)) return render();
    inFlight += 1;
    sending = result.patch;
    state = { kind: "saving" };
    render();
    let reply: SaveResult;
    try {
      reply = await save(result.patch);
    } catch (error) {
      console.error("agent-office: settings not saved", error);
      reply = { ok: false, error: "network", status: 0 };
    } finally {
      inFlight -= 1;
    }
    if (!reply.ok) {
      const failure = reply;
      if (inFlight === 0) state = { kind: "error", text: () => saveError(failure) };
      return render();
    }
    if (inFlight === 0) state = { kind: "saved" };
    // The answer is the daemon's settings with every change in it: the form shows them as saved
    // (once no other save is on its way, whose changes the form would still be showing).
    sync(reply.settings);
    if (inFlight === 0 && dialog.open) {
      const shown = draftOf(saved);
      for (const key of OWNER_KEYS) write(key, shown);
      render();
    }
    applied(reply.settings);
  }

  /** The language menu names each language in its own words; the dialog's other fixed words are the page's (data-i18n). */
  function relabel(): void {
    byId("setting-language-ko").textContent = messagesOf("ko").languageName;
    byId("setting-language-en").textContent = messagesOf("en").languageName;
    connectorsPanel.relabel();
    render();
  }
  relabel();

  return {
    sync,
    syncLighting,
    open,
    close,
    relabel,
    isOpen: () => dialog.open,
    /** Whether this page may change settings: shown on the main screen once connected, usable while live with a token. */
    setAccess(viewer: boolean, connection: Connection, token: boolean): void {
      if (connection === "live") connected = true;
      const next = triggerState(viewer, connection, connected, token);
      const changed = trigger.disabled !== next.disabled || trigger.hidden !== next.hidden;
      trigger.hidden = next.hidden;
      trigger.disabled = next.disabled;
      if (changed && dialog.open) refreshConnectors();
      if (next.hidden && dialog.open) close();
    },
    wire(on: On): void {
      on(trigger, "click", open);
      on(byId("settings-form"), "submit", (event) => {
        event.preventDefault();
        void submit();
      });
      if (lighting) on(lightingMenu, "change", () => {
        if (isLightingMode(lightingMenu.value)) lighting.setLighting(lightingMenu.value);
      });
      // Only edits to the owner's draft clear a previous "saved" or error.
      const edited = (event: Event) => {
        if (event.target === lightingMenu || inFlight > 0) return;
        state = { kind: "idle" };
        invalid = null;
        render();
      };
      on(dialog, "input", edited);
      on(dialog, "change", edited);
      on(byId("settings-close"), "click", close);
      on(cancelButton, "click", close);
      // A click on the backdrop (outside the dialog's box) closes it, unless it started inside (a drag out of a box).
      on(dialog, "pointerdown", (event) => (backdropPress = event.target === dialog));
      on(dialog, "click", (event) => {
        if (event.target === dialog && backdropPress) close();
        backdropPress = false;
      });
      on(dialog, "close", () => {
        if (dialog.open) return;
        connectorsPanel.hide();
        if (!trigger.hidden && !trigger.disabled) trigger.focus({ preventScroll: true });
      });
    },
  };
}
