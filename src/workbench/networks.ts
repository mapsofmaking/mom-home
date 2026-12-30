/**
 * "Join your network", a space's tile: every network it is part of, on the map or not (Jason, 2026-12-23).
 *
 * People pick from the map's list before they can add a name of their own, so one network doesn't become two. A
 * network with its own file on the map is asked through its invitation; any other is named in the space's file at
 * once, and the tile offers the words to invite it onto the map. Copy text only: Maps of Making sends nothing
 * (docs/decisions.md, 2026-11-20).
 *
 * The box is the page's and outlives a redraw, like the welcome tile's. Typing redraws the offers only, so the
 * field keeps its text and its focus. The words are the tree's (`onb:uiNet*` on `:join`).
 */
import { HOME_URL } from "../config";
import { matching, sameNetwork, slugOf, type KnownNetwork } from "../lib/networks";
import { PublishError } from "../lib/publish";
import type { Tile } from "../tree/parse";
import { bernard, esc } from "./html";
import { tileUi } from "./tilewords";

export const NETWORKS_UI_KEYS = [
  "uiNetNeedsPod", "uiNetLoading", "uiNetYours", "uiNetNone", "uiNetOnMap", "uiNetNotYet", "uiNetRemove", "uiNetSearch", "uiNetSearchHint",
  "uiNetAdd", "uiNetAddNew", "uiNetAsk", "uiNetAskHow", "uiNetNoInvite", "uiNetListDown", "uiNetSaving", "uiNetAdded", "uiNetRemoved",
  "uiNetInvite", "uiNetCopied", "uiNetSee", "uiNetMessage", "uiNetExpired", "uiNetConflict", "uiNetUnconfirmed", "uiNetFailed", "uiNetRetry",
] as const;
export type NetworksUiKey = (typeof NETWORKS_UI_KEYS)[number];
export const networksWords = (tile: Pick<Tile, "ui"> | undefined) => tileUi<NetworksUiKey>(tile, "the networks tile");

export interface NetworksDeps {
  tile: Tile;
  /** The space's name, for the message to a network. */
  space: () => string;
  /** The networks the space's file names, read from the pod. */
  load: () => Promise<string[]>;
  /** The networks the map knows. */
  known: () => Promise<KnownNetwork[]>;
  invitation: (network: KnownNetwork) => Promise<string | null>;
  save: (network: string, member: boolean) => Promise<string[]>;
  /** The file names these now: the draft and the tile's done follow. */
  onChange?: (networks: string[]) => void;
}

export interface NetworksHandle {
  destroy(): void;
}

const PREFIX = "urn:mak:network/";

/** What a network named in the file is called: the map's name, else what its address says. */
const nameOf = (iri: string, known: readonly KnownNetwork[], typed: ReadonlyMap<string, string>) =>
  known.find((n) => n.iri === iri)?.name ?? typed.get(iri) ?? iri.replace(PREFIX, "").replace(/^https?:\/\//, "");

export function mountNetworks(box: HTMLElement, deps: NetworksDeps): NetworksHandle {
  const ui = networksWords(deps.tile);
  const life = new AbortController();
  /** null: not read. */
  let mine: string[] | null = null;
  let known: KnownNetwork[] | null = null;
  let query = "";
  let saving = false;
  /** Names typed in this tab: the map only knows them after its next read. */
  const typed = new Map<string, string>();
  /** A network that is on the map, picked: how to ask it (undefined while its invitation is looked for). */
  let asked: { network: KnownNetwork; link?: string | null } | null = null;

  const failure = (err: unknown): string => {
    const code = err instanceof PublishError ? err.code : "refused";
    return ui(code === "expired" ? "uiNetExpired" : code === "conflict" ? "uiNetConflict" : code === "unconfirmed" ? "uiNetUnconfirmed" : "uiNetFailed");
  };
  const status = (text: string, error = false) => {
    const el = box.querySelector<HTMLElement>("#networks-status");
    if (!el) return;
    el.textContent = text;
    el.className = error ? "hint is-error" : "wb-aside";
  };
  const message = (iri: string) => ui("uiNetMessage", { network: nameOf(iri, known ?? [], typed), space: deps.space(), link: HOME_URL });

  const row = (iri: string): string => {
    const name = nameOf(iri, known ?? [], typed);
    const entry = known?.find((n) => n.iri === iri);
    // Known only once the map has answered; an address of its own (https) is a network's file: nothing to invite.
    const missing = known !== null && !entry?.hasFile && iri.startsWith(PREFIX);
    const tag = known === null ? "" : `<span class="wb-member-kind${missing ? "" : " is-pod"}">${esc(ui(missing ? "uiNetNotYet" : "uiNetOnMap"))}</span>`;
    const offer = !missing ? ""
      // The map matches the network that registers to this one by its name (maps_of_making #146), after a person's yes.
      : `<button type="button" class="inline-link" data-net-copy="${esc(iri)}">${esc(ui("uiNetInvite"))}</button>
          <details class="wb-message"><summary>${esc(ui("uiNetSee"))}</summary><div class="wb-message-box">${message(iri).split(/\n\s*\n/).map((p) => `<p>${esc(p)}</p>`).join("")}</div></details>`;
    return `<li class="wb-member" data-network="${esc(iri)}">
        <p class="wb-member-name"><strong>${esc(name)}</strong> ${tag}</p>
        <div class="wb-member-act"><button type="button" class="btn" data-net-remove="${esc(iri)}" aria-label="${esc(ui("uiNetRemove"))}: ${esc(name)}">${esc(ui("uiNetRemove"))}</button></div>
        ${offer ? `<div class="wb-member-reach">${offer}</div>` : ""}
      </li>`;
  };

  const offers = (): string => {
    if (known === null) return "";
    const rest = matching(known, query).filter((n) => !mine?.includes(n.iri));
    const list = rest.map((n) => `<li><button type="button" class="btn" data-net-pick="${esc(n.iri)}">${esc(ui(n.hasFile ? "uiNetAsk" : "uiNetAdd", { name: n.name }))}</button></li>`);
    const name = query.trim();
    // A name of their own only when the map has no such network, under any spelling of it.
    if (slugOf(name) && !sameNetwork(known, name) && !mine?.includes(PREFIX + slugOf(name))) {
      list.push(`<li><button type="button" class="btn" id="network-new">${esc(ui("uiNetAddNew", { name }))}</button></li>`);
    }
    return list.length ? `<ul class="wb-net-offers">${list.join("")}</ul>` : "";
  };

  const askPanel = (): string => {
    if (!asked) return "";
    const { network, link } = asked;
    if (link === undefined) return `<p class="wb-aside">${esc(ui("uiNetLoading"))}</p>`;
    if (link === null) return `<p class="wb-aside">${esc(ui("uiNetNoInvite", { name: network.name }))}</p>`;
    return `<p class="wb-aside">${esc(ui("uiNetAskHow", { name: network.name }))}</p>
      <div class="wb-out"><a class="btn btn-primary" id="network-ask" href="${esc(link)}" target="_blank" rel="noopener">${esc(ui("uiNetAsk", { name: network.name }))} ↗</a></div>`;
  };

  const paint = () => {
    const head = `<div class="wb-step-head"><h2 class="wb-step-title" tabindex="-1">${esc(deps.tile.title)}</h2></div>`;
    if (mine === null) {
      box.innerHTML = `${head}${bernard(deps.tile.lines.say)}<p class="wb-aside" id="networks-status" role="status" tabindex="-1">${esc(ui("uiNetLoading"))}</p>`;
      return;
    }
    box.innerHTML = `${head}${bernard(mine.length ? deps.tile.lines.saidDone : deps.tile.lines.say)}
      <h3 class="wb-members-title" id="networks-yours">${esc(ui("uiNetYours"))}</h3>
      ${mine.length ? `<ul class="wb-members" aria-labelledby="networks-yours">${mine.map(row).join("")}</ul>` : `<p class="wb-aside">${esc(ui("uiNetNone"))}</p>`}
      <p class="wb-aside" id="networks-status" role="status" tabindex="-1"></p>
      ${known === null
        ? `<p class="hint is-error">${esc(ui("uiNetListDown"))}</p><div class="wb-out"><button type="button" class="btn" id="networks-retry">${esc(ui("uiNetRetry"))}</button></div>`
        : `<div class="wb-form"><label class="wb-field" for="network-search">${esc(ui("uiNetSearch"))}
        <input id="network-search" type="text" value="${esc(query)}" autocomplete="off" maxlength="100" aria-describedby="network-search-hint" />
        <span class="hint" id="network-search-hint">${esc(ui("uiNetSearchHint"))}</span></label></div>
      <div id="network-offers">${offers()}</div>
      <div id="network-asked" role="status">${askPanel()}</div>`}`;
  };

  const read = async () => {
    mine = null;
    paint();
    const [file, list] = await Promise.allSettled([deps.load(), deps.known()]);
    if (life.signal.aborted) return;
    known = list.status === "fulfilled" ? list.value : null;
    if (list.status === "rejected") console.warn("The map's networks could not be read:", list.reason);
    if (file.status === "rejected") {
      console.warn("The space's networks could not be read:", file.reason);
      status(failure(file.reason), true);
      box.insertAdjacentHTML("beforeend", `<div class="wb-out"><button type="button" class="btn" id="networks-retry">${esc(ui("uiNetRetry"))}</button></div>`);
      return;
    }
    mine = file.value;
    paint();
  };

  const save = async (iri: string, member: boolean) => {
    if (saving) return;
    saving = true;
    status(ui("uiNetSaving"));
    const name = nameOf(iri, known ?? [], typed);
    let said = "";
    let failed = false;
    try {
      mine = await deps.save(iri, member);
      if (member) query = "";
      asked = null;
      said = ui(member ? "uiNetAdded" : "uiNetRemoved", { name });
      deps.onChange?.(mine);
    } catch (err) {
      console.warn("The networks were not saved:", err);
      said = failure(err);
      failed = true;
    } finally {
      saving = false;
    }
    if (life.signal.aborted) return;
    paint();
    status(said, failed);
    box.querySelector<HTMLElement>("#networks-status")?.focus();
  };

  const pick = async (network: KnownNetwork) => {
    if (!network.hasFile) return save(network.iri, true);
    const mineNow: { network: KnownNetwork; link?: string | null } = { network };
    asked = mineNow;
    const draw = () => {
      const el = box.querySelector<HTMLElement>("#network-asked");
      if (el) el.innerHTML = askPanel();
    };
    draw();
    const link = await deps.invitation(network).catch(() => null);
    if (life.signal.aborted || asked !== mineNow) return;
    mineNow.link = link;
    draw();
    box.querySelector<HTMLElement>("#network-ask")?.focus();
  };

  box.addEventListener("input", (event) => {
    const field = event.target as HTMLInputElement;
    if (field.id !== "network-search") return;
    query = field.value;
    box.querySelector("#network-offers")!.innerHTML = offers();
  }, { signal: life.signal });

  box.addEventListener("click", (event) => {
    const button = (event.target as Element).closest<HTMLElement>("button");
    if (!button) return;
    const { netRemove, netPick, netCopy } = button.dataset;
    if (button.id === "networks-retry") void read();
    else if (netRemove !== undefined) void save(netRemove, false);
    else if (netPick !== undefined) {
      const network = known?.find((n) => n.iri === netPick);
      if (network) void pick(network);
    } else if (button.id === "network-new") {
      const iri = PREFIX + slugOf(query);
      typed.set(iri, query.trim());
      void save(iri, true);
    } else if (netCopy !== undefined) {
      // The message is under its fold either way: a refused clipboard costs the shortcut only.
      void navigator.clipboard?.writeText(message(netCopy)).then(() => status(ui("uiNetCopied"))).catch(() => {});
    }
  }, { signal: life.signal });

  void read();
  return { destroy: () => life.abort() };
}
