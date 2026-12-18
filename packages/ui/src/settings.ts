// The owner's settings the screen takes from the daemon's `settings` event: when a resting colleague
// starts to wander, which species each session gets, how early a scheduled task's stand-in sits on
// a bench, how long a scheduled thread rests after a run, whose name tags show, when a needs-you
// marker grows stronger and whether a colleague waiting for the owner stands in a warm light. A value
// out of range keeps the one in use; the species cast always follows the event (an older daemon sends
// none: the defaults). The settings dialog (settings-panel.ts) reads the ones the owner can change
// from the screen with `ownerSettings`.
import type { NotificationSound, SettingsPatch, UiLanguage } from "@agent-office/core";
import type { Settings } from "./client.ts";
import type { LabelsShow, NeedsMarker } from "./format.ts";
import { DEFAULT_CAST } from "./model.ts";
import type { Cast } from "./model.ts";

export type SceneChoices = { spaces?: Settings["spaces"]; wanderAfterS: number; cast: Cast; benchBeforeS: number; restAfterS: number; labelsShow: LabelsShow; needsMarker: NeedsMarker; needsYouGlow: boolean };
const SHOWS: readonly LabelsShow[] = ["needs-you", "everyone", "on-hover"];
const minutes = (value: number | null | undefined, current: number | null): number | null => (value === null ? null : value !== undefined && Number.isFinite(value) && value >= 0 ? value : current);

/** The choices after a `settings` event, from the ones in use. */
export function withSettings(current: SceneChoices, settings: Settings): SceneChoices {
  const next: SceneChoices = { ...current, spaces: settings.spaces, cast: { cast: settings.cast ?? DEFAULT_CAST.cast, species: settings.species ?? DEFAULT_CAST.species } };
  if (Number.isFinite(settings.wander_after_s) && settings.wander_after_s >= 0) next.wanderAfterS = settings.wander_after_s;
  const schedule = settings.schedule;
  if (schedule !== undefined) {
    if (Number.isFinite(schedule.bench_before_min) && schedule.bench_before_min >= 0) next.benchBeforeS = schedule.bench_before_min * 60;
    if (schedule.rest_after_min !== undefined && Number.isFinite(schedule.rest_after_min) && schedule.rest_after_min >= 0) next.restAfterS = schedule.rest_after_min * 60;
  }
  if (settings.labels !== undefined && SHOWS.includes(settings.labels.show)) next.labelsShow = settings.labels.show;
  const marker = settings.needs_you_marker;
  if (marker !== undefined) next.needsMarker = { strongerAfterMin: minutes(marker.stronger_after_min, current.needsMarker.strongerAfterMin), strongestAfterMin: minutes(marker.strongest_after_min, current.needsMarker.strongestAfterMin) };
  if (typeof settings.needs_you_glow === "boolean") next.needsYouGlow = settings.needs_you_glow;
  return next;
}

/** The settings the owner changes from the screen, named as PATCH /v1/settings names them. */
export type OwnerSettings = Required<SettingsPatch<"dialog">>;
export type OwnerKey = keyof OwnerSettings;
/** In the order the settings dialog shows them. */
export const OWNER_KEYS: readonly OwnerKey[] = ["language", "cast", "labels_show", "needs_you_glow", "notification_sound", "notifications_ready", "show_briefs", "wander_after_s", "away_after_min"];
/** What the daemon uses for a setting config.json leaves out (packages/daemon/src/config.ts). */
export const OWNER_DEFAULTS: Readonly<OwnerSettings> = { language: "auto", cast: "per-session", labels_show: "needs-you", needs_you_glow: true, notification_sound: "chime", notifications_ready: false, show_briefs: false, wander_after_s: 300, away_after_min: 30 };
/** The values each choice may take (the daemon refuses any other). */
export const OWNER_CHOICES = {
  language: ["auto", "ko", "en"] as readonly UiLanguage[],
  cast: ["per-session", "per-project", "per-agent"] as readonly Cast["cast"][],
  labels_show: SHOWS,
  notification_sound: ["chime", "animal", "off"] as readonly NotificationSound[],
};
/** The largest whole number each timer takes (seconds to wander, minutes to go home). */
export const OWNER_TIMER_MAX = { wander_after_s: 3600, away_after_min: 1440 } as const;

const oneOf = <T extends string>(allowed: readonly T[], value: unknown): value is T => allowed.includes(value as T);
const timer = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && value >= 0;

/**
 * The owner's settings in a `settings` event, only those the daemon sent with a value it could have:
 * an older daemon leaves `away_after_min`, `notifications_ready` and others out, and the dialog shows
 * their defaults without letting them be changed.
 */
export function ownerSettings(settings: Settings): Partial<OwnerSettings> {
  const sent: Partial<OwnerSettings> = {};
  if (oneOf(OWNER_CHOICES.language, settings.language)) sent.language = settings.language;
  if (oneOf(OWNER_CHOICES.cast, settings.cast)) sent.cast = settings.cast;
  if (oneOf(OWNER_CHOICES.labels_show, settings.labels?.show)) sent.labels_show = settings.labels.show;
  if (typeof settings.needs_you_glow === "boolean") sent.needs_you_glow = settings.needs_you_glow;
  if (oneOf(OWNER_CHOICES.notification_sound, settings.notification_sound)) sent.notification_sound = settings.notification_sound;
  if (typeof settings.notifications_ready === "boolean") sent.notifications_ready = settings.notifications_ready;
  if (typeof settings.show_briefs === "boolean") sent.show_briefs = settings.show_briefs;
  if (timer(settings.wander_after_s)) sent.wander_after_s = settings.wander_after_s;
  if (timer(settings.away_after_min)) sent.away_after_min = settings.away_after_min;
  return sent;
}
