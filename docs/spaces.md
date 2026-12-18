---
summary: How the studio seats teams, shares open desks, handles breaks and scheduled arrivals, and adjusts the view as teams grow.
read_when: You change seating, the VIP deck, the lounge, team rules, room size or a room pack.
---

# Spaces

One camera fits the whole windowless studio. The raised VIP deck on the left has a glass railing and two desk seats for personal assistants, external connectors and watched sessions. Additional priority sessions use regular desks. The [boards](ui-boards-and-labels.md#boards) face the viewer across the straight rear wall. The pantry and lounge on the right can be folded away.

## Team desks

Each cell in the central Bento-Grid holds four seats at two desks. The grid grows from one to two cells, then to two rows with as many columns as needed. A team of five to eight shares one armchair and a double-width rug across two adjacent cells in one row. Larger teams use extra rugs. Single-person projects share open desks until a second member joins a project. Main sessions prefer inner seats. Subagents and scheduled runs prefer the outside.

The first layout fits immediately. Filling an existing cell leaves the view steady. Animated growth requires 800 ms of sustained demand. Empty outer cells remain for 60 seconds before the grid folds. Each transition takes three seconds. A short break in the armchair keeps the team's double rug in place. If the team shrinks to four, the rug stays joined while someone still occupies its second cell.

**Tidy Walk** moves a colleague inward when a cell has one or two occupants and a compatible inner vacancy has persisted for a minute. A selected or hovered occupant stays put until released. The destination must be in the same team, in the shared open desks for solo projects, or in an eligible vacant cell. A colleague changing desks carries the desk tool. A resting colleague needs a free armchair at the destination.

## Arrivals, breaks and departures

- A newly opened session waits in the lounge for up to ten minutes. Starting work takes it to a desk. A session with no signal (`unknown`) stays in the main office with a `?` until it resumes or goes home.
- During the first three minutes after a turn, a colleague takes a tea break in the team's armchair when available or rests at a desk. At three minutes, the colleague can move to the pantry and lounge for coffee or a snack. A turn with background work still running keeps its desk.
- The lounge adds rows of four seats as needed. A secondary bistro table appears only while a colleague is assigned to or sitting at one of its two stools.
- **Collapse lounge** brings resting colleagues back into the main office. Newly opened sessions and scheduled stand-ins keep their list entries while their figures are hidden. **Expand lounge** restores the space. The device remembers the choice.
- A departing colleague releases the seat and walks straight to the visible door with a satchel. There is no stop at a lounge seat. With reduced motion, the figure leaves immediately.

## Planned room packs

These are examples of future zones within the office.

| Space | Kind of work | Background and animations |
| --- | --- | --- |
| Office | Company work, development | Typing at desks, meeting-room whiteboard |
| Tax team | Tax, accounting, receipts | Calculator, stamping a pile of documents |
| Classroom | School, classes, academy schedules | Blackboard, timetable board, bell and roll call |
| Warehouse / shop | Online sales, inventory, shipping | Carrying boxes, sticking labels |
| Lab | Side projects, experiments | Flasks, several monitors |
| Lounge | Unclassified work, resting | Coffee, sofa |

## Shared state meanings

Every zone uses the same states. Each room pack can choose its own motions and props.

- A `working` colleague can type in the office, use a calculator in the tax team or write in the classroom.
- A colleague in `waiting_user` raises a paw in the office and could hold an approval form in the tax team.
- The [status symbols and text](ui-boards-and-labels.md#head-labels) keep their meanings across rooms.

## Team assignment

The first matching entry in `spaces.rules` wins. A rule can match a working folder (`cwd`), project or task name with a glob, or match keywords in the task name, title or project. When no rule matches, the project name identifies the team. For sessions without a project, a named default groups them together and the default `lounge` uses the open desks. Only metadata is used.

With `privacy.screen_share_mode` on, the local settings API and both local and viewer event streams send only `{"default":"lounge","rules":{}}` for `spaces`. This hides the configured default, all team names and every matching rule. Rugs use generic labels. The saved configuration stays intact.

With screen sharing off, remote viewers never receive `cwd` rules or names and patterns containing path separators. At `remote_view.detail` levels `status` and `targets`, viewers receive only the default, team names and `project` patterns. Only `full` viewers also receive `task_name` patterns and `keywords`.

This example uses the fields in the [configuration schema](../schemas/config.schema.json).

```yaml
spaces:
  default: lounge
  rules:
    office:    { cwd: ["~/dev/**"], project: ["studio-*"] }
    tax:       { keywords: ["세무", "세금", "tax", "1099", "invoice"] }
    school:    { task_name: ["*수업*", "*학원*", "*school*"] }
    warehouse: { keywords: ["amazon", "재고", "inventory", "shipping"] }
```

## Scheduled work

A scheduled task with a known next run normally appears in the lounge 15 minutes before it starts (`schedule.bench_before_min`). A linked thread already in the office carries the task on its own row. A run gets a desk when the session reports work. Active tasks with a missed or unconfirmed run stay visible even without a next run. Only missed runs appear in **Needs you**. Other undated definitions take no seat and remain in **Schedule collection**.

## Related

- [Room packs and Tiled maps](packs.md)
