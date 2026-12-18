// Revocation is immediate, independent of the settings draft. Only the currently
// open, local dialog may show a response, even across a reconnect or privacy change.
import type { McpConnectorListing } from "@agent-office/core";
import { fetchConnectors, revokeConnector } from "./client.ts";
import { byId, el } from "./dom.ts";
import { t } from "./i18n/index.ts";

export function createConnectorsPanel({
  section = byId("settings-connectors"), list = byId("settings-connectors-list"), status = byId("settings-connectors-status"),
} = {}) {
  let readOnly = false;
  let generation = 0;
  const rows = new Map<string, { row: HTMLElement; detail: HTMLElement; button: HTMLButtonElement | null }>();
  let connectors: McpConnectorListing[] | null = null;
  let message: "loading" | "loadFailed" | "revokeFailed" | "revoking" | "immediate" = "loading";
  let revoked: McpConnectorListing | null = null;
  let pending: ReturnType<typeof revokeConnector> | null = null;

  function hide() {
    generation++;
    section.hidden = true;
    rows.clear();
    connectors = revoked = null;
    list.replaceChildren();
    status.textContent = "";
  }

  function render() {
    if (section.hidden) return;
    if (!connectors?.length) rows.clear();
    const words = t().connectors;
    status.dataset["state"] = message.endsWith("Failed") ? "error" : revoked ? "saved" : "idle";
    status.textContent = readOnly ? "" : revoked ? words.revoked(revoked.name) : words[message];
    if (!connectors) return list.replaceChildren();
    if (!connectors.length) {
      if (!revoked) status.textContent = "";
      if (readOnly) return list.replaceChildren(el("p", undefined, t().wall.noConnectors));
      list.replaceChildren(el("p", undefined, words.empty),
        el("code", undefined, 'agent-office mcp-connector create "Workflow" --agent workflow'));
      return;
    }
    // Every server event serializes the entire channel list. Reuse each
    // connector's button, including its keyboard focus, across snapshots.
    const wanted = new Set(connectors.map(item => item.id));
    for (const [id, nodes] of rows) if (!wanted.has(id)) {
      nodes.row.remove();
      rows.delete(id);
    }
    if (!rows.size) list.replaceChildren();
    for (const [index, item] of connectors.entries()) {
      const id = item.id;
      let nodes = rows.get(id);
      if (!nodes) {
        const row = el("div", "connector-row"), detail = el("div");
        const button = readOnly ? null : el("button", "connector-revoke");
        row.append(detail);
        if (button) {
          const current = generation;
          button.type = "button";
          button.addEventListener("click", () => void revoke(id, current));
          row.append(button);
        }
        nodes = { row, detail, button };
        rows.set(id, nodes);
      }
      const { row, detail, button } = nodes;
      const seen = item.last_seen_at === null ? words.never :
        words.lastSeen(new Date(item.last_seen_at).toLocaleString(t().locale, { dateStyle: "medium", timeStyle: "short" }));
      detail.replaceChildren(el("strong", undefined, item.name), el("code", undefined, item.agent), el("small", undefined, seen));
      if (button) {
        button.disabled = pending !== null;
        button.textContent = words.revoke;
      }
      const at = list.children[index] ?? null;
      if (at !== row) list.insertBefore(row, at);
    }
  }

  async function revoke(id: string, current: number) {
    if (readOnly || generation !== current || pending || !connectors) return;
    const item = connectors.find(entry => entry.id === id);
    if (!item) return;
    revoked = null;
    message = "revoking";
    pending = revokeConnector(item.id);
    render();
    const reply = await pending;
    pending = null;
    if (generation !== current) return render();
    if (reply.ok) {
      connectors = connectors.filter(other => other.id !== item.id);
      revoked = item;
      message = "immediate";
    } else message = "revokeFailed";
    render();
  }

  async function refresh() {
    const current = ++generation;
    section.hidden = false;
    connectors = revoked = null;
    message = "loading";
    render();
    // If reopened during a revoke, fetch after it settles to avoid reviving the row.
    if (pending) await pending;
    if (generation !== current) return;
    const reply = await fetchConnectors();
    if (generation !== current) return;
    if (reply.ok) {
      connectors = reply.connectors;
      message = "immediate";
    } else message = "loadFailed";
    render();
  }

  // The wall receives a fresh list via SSE, even for a read-only viewer.
  function sync(items: McpConnectorListing[], onlyRead: boolean) {
    if (section.hidden || onlyRead !== readOnly) {
      generation++;
      rows.clear();
      revoked = null;
      message = "immediate";
    } else if (items === connectors) return;
    readOnly = onlyRead;
    section.hidden = false;
    // A successful POST can precede the stream event removing this ID.
    connectors = revoked ? items.filter(item => item.id !== revoked?.id) : items;
    render();
  }
  return { refresh, sync, hide, relabel: render };
}
