// Live fields follow a successful save. A privacy change replaces both screens'
// lists together with their settings, even when the cached attention list is unchanged.
import type { AttentionTracker } from "./attention.ts";
import type { BriefReader } from "./briefs.ts";
import { saveSettingsPatch } from "./config.ts";
import type { DaemonConfig, SceneSettings, SettingsPatch } from "./config.ts";
import type { Ingestor } from "./ingest.ts";
import type { Notifier } from "./notifier.ts";
import type { Validators } from "./validate.ts";

type Screen = { refreshScreens(): void; broadcastSettings(settings: SceneSettings): void };

export function updateLiveSettings(patch: SettingsPatch, deps: {
  path: string;
  validators: Validators;
  config: DaemonConfig;
  settings: () => SceneSettings;
  notifier: Notifier;
  attention: AttentionTracker;
  publishAttention: () => void;
  ingestor: Ingestor;
  readBriefs: BriefReader;
  api: Screen;
  viewer: Screen | null;
  guarded: (name: string, work: () => void) => () => void;
}) {
  const { path, validators, config, notifier, attention, ingestor, readBriefs, api, viewer, guarded } = deps;
  const saved = saveSettingsPatch(path, patch, validators);
  if (!saved.ok) return { status: 500, error: saved.code };
  const { language, cast, notificationSound, notify, labelsShow, needsYouGlow, wanderAfterS, awayAfterS, problem } = saved.config;
  const awayChanged = awayAfterS !== config.awayAfterS;
  const screenShare = patch.screen_share_mode ?? config.notify.screenShare;
  const showBriefs = saved.config.showBriefs === true;
  const privacyChanged = screenShare !== config.notify.screenShare || showBriefs !== config.showBriefs;
  Object.assign(config, { language, cast, notificationSound, labelsShow, needsYouGlow, wanderAfterS, awayAfterS, problem, showBriefs });
  config.notify = { ...config.notify, ready: notify.ready, screenShare };
  if (screenShare) ingestor.decisions.clearAll();
  notifier.updateSettings(config.notify);
  attention.setAwayAfterS(awayAfterS);
  if (patch.trusted_open_hosts !== undefined) config.trustedOpenHosts = saved.config.trustedOpenHosts;
  const settings = deps.settings();
  if (privacyChanged) {
    // Evict or re-read before sending replacements. Neither a read failure nor a
    // failed local connection may keep an old unmasked list on another screen.
    guarded("brief_refresh", () => ingestor.refreshBriefs(readBriefs, false))();
    try {
      guarded("local_refresh", () => api.refreshScreens())();
    } finally {
      guarded("viewer_refresh", () => viewer?.refreshScreens())();
    }
  } else {
    api.broadcastSettings(settings);
    viewer?.broadcastSettings(settings);
    if (awayChanged) guarded("attention", deps.publishAttention)();
  }
  return { settings };
}
