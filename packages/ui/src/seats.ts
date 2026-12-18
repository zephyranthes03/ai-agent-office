// Seating is independent of list order and camera animation. All clocks are supplied
// by the store. A slot number names a permanent cell, even across grid changes.
import type { Spaces } from "@agent-office/core";
import { cell, grid, levelFor, seatById, slotAt, VIP_SEATS, WAITING_ROW_SEATS, waitingRoom, wing } from "./space.ts";
import type { Seat } from "./space.ts";

export type SeatNeed = "work" | "stay" | "rest" | "wait";
export type Seated = {
  id: string; need: SeatNeed; project: string | null;
  agent?: string; origin?: string; watched?: boolean; parent?: string | null; child_type?: string | null;
  cwd?: string | null; task_name?: string | null; title?: string | null;
};
export type TeamRug = { slot: number; span: 1 | 2; label: string | null; count: number; open: boolean };
export const TIDY_MS = 60_000;
type Tidy = { since: number; from: number; to: number };
export type Seating = {
  seats: Map<string, string>; level: number; waitingRows: number;
  rugs: TeamRug[]; tidy: Map<string, Tidy>; walkReason: Map<string, "tidy-walk">;
};
type Options = {
  spaces?: Spaces | undefined; screenShare?: boolean; nowMs?: number;
  hoverId?: string | null; selectedId?: string | null; tidy?: ReadonlyMap<string, Tidy>;
};
const temporary = (p: Seated) => p.parent != null || !!p.child_type || p.origin === "scheduled";
const assistant = (p: Seated) => p.origin === "external" || p.agent?.startsWith("mcp:") || ["claude-duet", "dots", "muse"].includes(p.agent ?? "");

// Glob matching without compiling configuration into regular expressions.
// A single star stays inside a path component. A double star crosses directories.
function matches(value: string, pattern: string): boolean {
  let reachable = new Set([0]);
  for (let i = 0; i < pattern.length; i++) {
    const token = pattern[i], next = new Set<number>();
    if (token === "*") {
      const deep = pattern[i + 1] === "*";
      if (deep) i++;
      for (const start of reachable) {
        next.add(start);
        for (let j = start; j < value.length && (deep || value[j] !== "/") && !next.has(j + 1); j++) next.add(j + 1);
      }
    } else {
      for (const j of reachable) if (value[j] === token || (token === "?" && j < value.length && value[j] !== "/")) next.add(j + 1);
    }
    reachable = next;
  }
  return reachable.has(value.length);
}

function teamOf(p: Seated, spaces?: Spaces): string | null {
  const cwd = p.cwd?.replaceAll("\\", "/");
  const names = [p.task_name, p.title, p.project].filter((s): s is string => !!s);
  for (const [team, rule] of Object.entries(spaces?.rules ?? {})) {
    if (cwd && rule.cwd?.some(glob => matches(glob.startsWith("~/") ? cwd.replace(/^\/(?:Users|home)\/[^/]+\//, "~/") : cwd, glob.replaceAll("\\", "/")))) return team;
    if (p.project && rule.project?.some(glob => matches(p.project!, glob))) return team;
    const task = p.task_name ?? p.title;
    if (task && rule.task_name?.some(glob => matches(task, glob))) return team;
    if (rule.keywords?.some(word => !!word && names.some(s => s.toLowerCase().includes(word.toLowerCase())))) return team;
  }
  return p.project || (spaces?.default && spaces.default !== "lounge" ? spaces.default : null);
}

type Team = { name: string | null; members: Seated[]; slots: number[]; paired: number; needed: number };
function teamsOf(people: Seated[], assistants: Map<string, Seated>, spaces?: Spaces): Team[] {
  // An assistant with several projectless workers gets its own team. Keep
  // parent identity separate from project names, even if the labels match.
  const grouped = new Map<string | Seated, Seated[]>();
  const singles: Seated[] = [];
  for (const p of people) {
    const name = teamOf(p, spaces) ?? (p.parent && assistants.get(p.parent));
    if (!name) singles.push(p);
    else {
      const group = grouped.get(name) ?? [];
      group.push(p);
      grouped.set(name, group);
    }
  }
  const teams: Team[] = [];
  const add = (name: string | null, members: Seated[]) => {
    members.sort((a, b) => Number(temporary(a)) - Number(temporary(b)));
    teams.push({ name, members, slots: [], paired: 0, needed: Math.ceil(members.length / 4) });
  };
  for (const [name, group] of grouped) {
    if (group.length === 1) singles.push(group[0]!);
    else add(typeof name === "string" ? name : name.agent ?? "MCP", group);
  }
  if (singles.length) add(null, singles);
  return teams.sort((a, b) => Number(temporary(a.members[0]!)) - Number(temporary(b.members[0]!)));
}

// Assign same-row pairs before singles. Prefer the old slots, including a
// sparsely occupied outer slot until its Tidy Walk has actually run.
function placeTeams(teams: Team[], old: Map<string, Seat>): number {
  const previous = (team: Team) => [...new Set(team.members.flatMap(p => {
    const s = old.get(p.id);
    return s ? [s.wing] : [];
  }))].sort((a, b) => a - b);
  const prior = new Map(teams.map(team => [team, previous(team)]));
  const demand = teams.reduce((n, team) => n + team.needed, 0);
  let level = levelFor(Math.max(demand, ...[...old.values()].map(s => s.wing + 1)));
  for (;; level++) {
    const { columns, slots } = grid(level);
    const free = new Set(Array.from({ length: slots }, (_, i) => i));
    for (const team of teams) {
      team.slots = [];
      team.paired = 0;
    }
    const take = (team: Team, slot: number) => {
      free.delete(slot);
      team.slots.push(slot);
    };
    // Reserve every team's primary double first. Overflow can also merge
    // where possible, but a lone column of a 3x2 or 5x2 grid is usable.
    for (const primary of [true, false]) for (const team of teams) {
      if (team.name === null) continue;
      const known = prior.get(team)!;
      while (team.slots.length + 1 < team.needed) {
        const pairs = [...free].flatMap(i => {
          const { row, col } = cell(i);
          const j = slotAt(col + 1, row);
          return col + 1 < columns && free.has(j) ? [[i, j] as const] : [];
        });
        if (!pairs.length) break;
        const score = (pair: readonly number[]) => pair.filter(i => known.includes(i)).length;
        if (temporary(team.members[0]!)) pairs.reverse();
        const [a, b] = pairs.sort((a, b) => score(b) - score(a))[0]!;
        take(team, a);
        take(team, b);
        team.paired += 2;
        if (primary) break;
      }
    }
    if (teams.some(t => t.name !== null && t.needed > 1 && !t.paired)) continue;
    // A graduation can split a previously shared rug. Retain the larger cohort.
    const claims = teams.flatMap(t => prior.get(t)!.map(slot => ({ t, slot, count: t.members.filter(p => old.get(p.id)?.wing === slot).length })));
    let spare = slots - demand;
    for (const { t, slot } of claims.sort((a, b) => b.count - a.count)) {
      if (!free.has(slot)) continue;
      if (t.slots.length >= t.needed) {
        if (!spare) continue;
        spare--;
      }
      take(t, slot);
    }
    for (const team of teams) {
      while (team.slots.length < team.needed) {
        const topLevel = team.members.filter(p => !temporary(p)).length;
        const outside = team.slots.length * 4 >= topLevel;
        take(team, outside ? [...free].at(-1)! : [...free][0]!);
      }
    }
    return level;
  }
}

export function allocateSeats(previous: ReadonlyMap<string, string>, people: readonly Seated[], options: Options = {}): Seating {
  const seats = new Map<string, string>();
  const used = new Set<string>();
  const assign = (p: Seated, s: Seat) => {
    const last = seats.get(p.id);
    if (last) used.delete(last);
    seats.set(p.id, s.id);
    used.add(s.id);
  };
  const waiting = people.filter(p => p.need === "wait");
  const office = people.filter(p => p.need !== "wait");
  const prior = (p: Seated) => seatById(previous.get(p.id) ?? "");
  let waitingRows = Math.max(1, Math.ceil(waiting.length / WAITING_ROW_SEATS));
  for (const p of waiting) {
    const seat = prior(p);
    if (seat?.kind === "wait" && !used.has(seat.id)) {
      assign(p, seat);
      waitingRows = Math.max(waitingRows, seat.waitingRow! + 1);
    }
  }
  const lounge = waitingRoom(waitingRows);
  for (const p of waiting) if (!seats.has(p.id)) assign(p, lounge.seats.find(s => !used.has(s.id))!);

  const assistants = new Map(people.filter(p => assistant(p) && !p.parent).map(p => [p.id, p]));
  const priority = office.filter(p => p.watched || assistants.has(p.id));
  for (const p of priority) {
    const seat = prior(p);
    if (seat && VIP_SEATS.includes(seat) && !used.has(seat.id)) assign(p, seat);
  }
  for (const p of priority) {
    const seat = VIP_SEATS.find(s => !used.has(s.id));
    if (!seats.has(p.id) && seat) assign(p, seat);
  }
  const main = office.filter(p => !seats.has(p.id));
  const old = new Map<string, Seat>();
  for (const p of main) {
    const s = prior(p);
    if (s && s.kind !== "wait" && !VIP_SEATS.includes(s)) old.set(p.id, s);
  }
  const teams = teamsOf(main, assistants, options.spaces);
  const level = placeTeams(teams, old);
  const owner = new Map<number, Team>();
  const doubles = new Map<number, number>();
  for (const team of teams) {
    for (const slot of team.slots) owner.set(slot, team);
    if (team.name !== null) for (let i = 0; i < team.paired; i += 2) doubles.set(team.slots[i]!, team.slots[i + 1]!);
    // A team that now fits in one cell can still occupy both halves until Tidy Walk.
    // Claims are ordered by occupancy, so the leading slot need not come first.
    if (team.name !== null && team.needed === 1 && team.slots.length === 2) {
      const a = Math.min(...team.slots), b = Math.max(...team.slots);
      const { col, row } = cell(a);
      if (slotAt(col + 1, row) === b) doubles.set(a, b);
    }
    // Only the leading cell of a merged island has an armchair.
    const ends = new Set(doubles.values());
    const choices = [...team.slots].sort((a, b) => a - b).flatMap(slot => wing(slot).seats.filter(s => s.kind === "desk" || !ends.has(slot)));
    for (const p of team.members) {
      const s = old.get(p.id);
      if (s && choices.includes(s) && !used.has(s.id) && (s.kind === "desk" || p.need !== "work")) assign(p, s);
    }
    for (const p of team.members) if (p.need === "rest") {
      const available = choices.filter(s => s.kind === "rest" && !used.has(s.id));
      const chair = available.find(s => s.wing === old.get(p.id)?.wing) ?? available[0];
      if (chair && seatById(seats.get(p.id) ?? "")?.kind !== "rest") assign(p, chair);
    }
    for (const p of team.members) {
      if (seats.has(p.id)) continue;
      const desks = choices.filter(s => s.kind === "desk" && !used.has(s.id));
      assign(p, temporary(p) ? desks.at(-1)! : desks[0]!);
    }
  }
  const tidy = new Map<string, Tidy>(), walkReason = new Map<string, "tidy-walk">();
  const occupants = (slot: number) => wing(slot).seats.filter(s => used.has(s.id)).length;
  const now = options.nowMs;
  if (now !== undefined) {
    const ends = new Set(doubles.values());
    for (const p of main) {
      const seat = seatById(seats.get(p.id)!)!;
      const from = seat.wing;
      if (from === 0 || occupants(from) > 2) continue;
      const team = owner.get(from)!;
      const vacancy = Array.from({ length: from }, (_, i) => i)
        .filter(i => owner.get(i) === team || (!owner.has(i) && !ends.has(from) && !doubles.has(from)))
        .flatMap(i => wing(i).seats).find(s => s.kind === "desk" && !used.has(s.id));
      if (!vacancy) continue;
      const to = vacancy.wing;
      // Preserve a short break when the rug contracts. A detour to a desk
      // here would be cancelled on the very next seat allocation.
      const target = seat.kind === "rest"
        ? wing(to).seats.find(s => s.kind === "rest" && !ends.has(to) && !used.has(s.id))
        : vacancy;
      if (!target) continue;
      const last = options.tidy?.get(p.id);
      const since = last?.from === from && last.to === to ? last.since : now;
      if (now - since < TIDY_MS || p.id === options.hoverId || p.id === options.selectedId) {
        tidy.set(p.id, { since, from, to });
        continue;
      }
      assign(p, target);
      owner.set(to, team);
      if (target.kind === "desk") walkReason.set(p.id, "tidy-walk");
    }
  }
  const rugs: TeamRug[] = [];
  // A short break can empty the second cell even while the team still needs it.
  for (const [a, b] of doubles) if (owner.get(a)!.needed === 1 && !occupants(b)) doubles.delete(a);
  const ends = new Set(doubles.values());
  let lastSlot = 0;
  for (const [slot, team] of owner) {
    if (ends.has(slot)) continue;
    const end = doubles.get(slot);
    const count = occupants(slot) + (end === undefined ? 0 : occupants(end));
    if (!count) continue;
    lastSlot = Math.max(lastSlot, end ?? slot);
    rugs.push({ slot, count, span: end === undefined ? 1 : 2, open: team.name === null, label: options.screenShare ? null : team.name });
  }
  return { seats, level: Math.min(level, levelFor(lastSlot + 1)), waitingRows, rugs, tidy, walkReason };
}
