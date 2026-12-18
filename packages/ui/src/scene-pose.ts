// Sample one colleague’s upper-body routine, face and planted feet for the current frame.
import { clamp, distance, ease, purposeful, ROUTINE_RELEASE_S, SPEED, supportDuration } from "./colleague-motion.ts";
import type { Colleague } from "./colleague-motion.ts";
import { seedUnit } from "./seed.ts";
import { neutralPose, samplePose, STRIDE } from "./motion.ts";
import type { Behavior } from "./motion.ts";
import type { Rigs } from "./rig.ts";
import { placeFeet } from "./scene-layout.ts";
import type { Seat } from "./space.ts";
import { survey, TEMPERAMENTS } from "./temperament.ts";

/** How long a near paw takes to go up for the owner, or down for a walk. */
const RAISE_S = 0.45;
/** How long a colleague takes to look tired once its turn runs long (and to recover), and its thought cloud to appear or go. */
const FATIGUE_S = 1.4;
const CLOUD_IN_S = 2.6;
const CLOUD_OUT_S = 0.4;
/** The pose values a routine moves (the upper body, the gaze and the eyes); the feet stay with the walk. */
const UPPER_BODY = ["bodyY", "bodyAngle", "headY", "headAngle", "nearArmAngle", "farArmAngle", "lookX", "blink"] as const;

export function advancePose(c: Colleague, home: Seat, peer: Colleague | undefined, h: number, rigs: Rigs | null, step: number, still: boolean) {
  const actor = c.data;
  const walkingNow = c.phase === "travel" && c.path !== null;
  const conversation = c.phase === "chat" && peer?.phase === "chat";
  // Paws go on the keys only once it sits at its own laptop; on the way it is not typing.
  const workingPose = c.phase === "work" && distance(c, home) < 0.5 && c.room === "work";
  let behavior: Behavior = workingPose ? "work" : c.mode === "work" ? "wait" : conversation ? "chat" : c.needsHelp ? "help" : c.mode === "unknown" ? "unknown" : c.phase === "loiter" || c.phase === "meeting" || c.phase === "meeting-ready" ? "look" : "rest";
  if (walkingNow) behavior = "walk";
  const speaking = conversation && peer !== undefined && Math.floor(c.phaseTime / 2) % 2 === (c.id < peer.id ? 0 : 1);
  const temperament = TEMPERAMENTS[actor.species];
  // A walk with a destination leans toward it in long steps; a stroll ambles upright in short ones.
  const gait = purposeful(c.intent) ? temperament.purpose : temperament.stroll;
  let pose = samplePose({ time: c.time, seed: c.id, behavior, speaking, distance: c.gaitDistance, movement: walkingNow ? clamp(c.speed / SPEED) : 1, gait });
  // A routine replaces the behaviour's upper-body motion; the feet stay as they are. One cut short
  // (a new turn, a state change) fades out instead, while the new plan already runs.
  let routine = c.routineFrame;
  if (routine !== null) {
    const carrying = routine.kind === "depart-satchel" || routine.kind === "tidy-walk-carry";
    if (!carrying || !walkingNow) {
      const mix = routine.studio?.mix ?? 1;
      for (const key of UPPER_BODY) pose[key] *= 1 - mix;
    } else if (routine.kind === "depart-satchel" && routine.studio) {
      const cycle = Math.PI * 2 * (c.gaitDistance / (STRIDE * gait.stride) + seedUnit(c.id, "gait"));
      const movement = clamp(c.speed / SPEED);
      pose.nearArmAngle = (-.32 + .16 * Math.sin(cycle)) * movement;
      routine.studio.swing = movement * .18 * Math.sin(cycle - .65);
    }
  } else if (c.release !== null) {
    const hold = 1 - ease(c.release.age / ROUTINE_RELEASE_S), { frame, pose: from } = c.release;
    const poseDelta = { ...frame.poseDelta };
    for (const key of UPPER_BODY) {
      pose[key] += ((frame.studio && from ? from[key] : 0) - pose[key]) * hold;
      poseDelta[key] *= hold;
    }
    if (frame.studio) {
      // Retain the original grip and contact targets throughout an interruption.
      routine = { ...frame, poseDelta, studio: { ...frame.studio, mix: frame.studio.mix * hold } };
    } else {
      const prop = frame.prop?.kind === "cup"
        ? c.heldProp === "cup" ? { ...frame.prop, lift: frame.prop.lift * hold, tilt: frame.prop.tilt * hold } : null
        : frame.prop;
      routine = { ...frame, poseDelta, handMix: frame.handMix * hold, progress: Math.max(frame.progress, 1 - .12 * hold), prop };
    }
  }
  if (c.phase === "stop" && c.stop?.stage === "look") {
    // Looking about on a stroll; a colleague holding its paw up looks ahead instead of turning to the viewer.
    const glance = survey(actor.species, c.phaseTime, !c.needsHelp);
    pose.headAngle += glance.headAngle;
    pose.lookX += glance.lookX;
  }
  // A long turn keeps its authored body posture. A readable speech bubble
  // outside the character carries fatigue; the face remains its normal one.
  const tiredTo = actor.long === true && workingPose ? 1 : 0;
  c.fatigue = still ? tiredTo : tiredTo > c.fatigue ? Math.min(tiredTo, c.fatigue + step / FATIGUE_S) : Math.max(tiredTo, c.fatigue - step / FATIGUE_S);
  const fatigue = ease(c.fatigue);
  if (fatigue > 0) {
    const t = temperament.tired;
    pose.bodyAngle += t.body * fatigue;
    pose.headAngle += t.head * fatigue;
    pose.headY += t.drop * fatigue;
    pose.bodyY += t.sink * fatigue;
  }
  // A colleague that needs the owner holds a paw up wherever it stands or sits, a still pose rather
  // than a signal in motion, and lowers it to walk; a still scene shows it at once.
  const raiseTo = c.needsHelp && !walkingNow && !c.carryingTool ? 1 : 0;
  if (c.raise === 0 && raiseTo === 1) c.raiseFrom = routine?.handMode ?? null;
  c.raise = still ? raiseTo : raiseTo > c.raise ? Math.min(raiseTo, c.raise + step / RAISE_S) : Math.max(raiseTo, c.raise - step / RAISE_S);
  if (walkingNow) {
    rigs?.projectGait(pose, actor.species, c.tangent, c.direction);
    for (const key of ["nearFoot", "farFoot"] as const) {
      // A planted paw stays where it touched the floor while the body moves over it.
      const foot = pose[key];
      const hip = rigs === null ? 0 : rigs.footBase(actor.species, key === "nearFoot" ? "nearLeg" : "farLeg") / 110;
      if (rigs === null) {
        const along = foot.x;
        foot.x = (along * c.tangent.x) / c.direction;
        foot.groundY = along * c.tangent.y;
      }
      if (foot.stance) {
        const contact = (c.contacts[key] ??= { x: c.x + c.direction * (hip + foot.x) * h, y: c.y + (foot.groundY ?? 0) * h });
        foot.x = (contact.x - c.x) / (h * c.direction) - hip;
        foot.groundY = (contact.y - c.y) / h;
      } else delete c.contacts[key];
    }
  } else if (c.phase === "stand") {
    const duration = supportDuration(c.support, 0.7);
    const prepared = samplePose({ time: c.time, seed: c.id, behavior: "walk", distance: c.gaitDistance, movement: 0, gait });
    if (rigs !== null) rigs.projectGait(prepared, actor.species, c.tangent, c.direction);
    else for (const key of ["nearFoot", "farFoot"] as const) {
      const along = prepared[key].x;
      prepared[key].x = (along * c.tangent.x) / c.direction;
      prepared[key].groundY = along * c.tangent.y;
    }
    placeFeet(pose, c.fromPose ?? neutralPose(), prepared, c.phaseTime / duration, 0.025);
  } else if (c.phase === "turn") pose = neutralPose();
  else if (c.phase === "turn-settle") placeFeet(pose, c.fromPose ?? neutralPose(), neutralPose(), c.phaseTime / 0.35, 0.018);
  else if (c.phase === "settle" || c.phase === "align-stand") {
    const duration = supportDuration(c.support, 0.55);
    placeFeet(pose, c.fromPose ?? neutralPose(), neutralPose(), c.phaseTime / duration, 0.025);
  } else if (c.phase === "sip-settle" || c.phase === "stop-settle") placeFeet(pose, c.fromPose ?? neutralPose(), neutralPose(), c.phaseTime / 0.55, 0.025);
  else if (c.phase === "portal" || c.phase === "exit") pose = neutralPose();
  // No signal: still in the office, eyes open and gone far off, arms loose.
  const blank = actor.state === "unknown" && (c.phase === "stay" || c.phase === "rest") && c.path === null;
  if (blank) {
    const b = temperament.blank;
    pose = neutralPose();
    pose.headAngle = b.head;
    pose.lookX = b.look;
    pose.bodyAngle = b.body;
    pose.nearArmAngle = b.arms;
    pose.farArmAngle = b.arms * 0.8;
  }
  const cloudTo = blank ? 1 : 0;
  c.cloud = still ? cloudTo : cloudTo > c.cloud ? Math.min(1, c.cloud + step / CLOUD_IN_S) : Math.max(0, c.cloud - step / CLOUD_OUT_S);
  c.lastPose = pose;
  return { pose, walkingNow, workingPose, work: behavior === "work", routine, face: blank ? "blank" as const : c.mode === "hold" ? "puzzled" as const : null, shoulderDrop: temperament.tired.shoulder * fatigue };
}
