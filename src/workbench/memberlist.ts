/**
 * The network's own list of members, under its invitation in "Welcome your members": a CSV or pasted lines, looked
 * over before anything is kept, then one row each: on the map or not yet, and the message to send.
 *
 * It works before the collective is set up (the list can wait there); the messages need the invitation, so they
 * come with it. The rows name nobody a member: that is the roster's to say (lib/memberlist.ts).
 *
 * Three parts drawn apart, so an answer from the map never wipes what is being typed. Its words are the tree's
 * (`onb:uiList*` on `:welcome`). Copy text only: Maps of Making sends nothing (2026-11-20).
 */
import type { Tile } from "../tree/parse";
import { HOME_URL } from "../config";
import { matchMembers, type MapSpace } from "../lib/map-match";
import { keyOf, MAX_MEMBERS, MemberListError, mergeMembers, parseMembers, readListFile, type Listed, type ParsedMembers } from "../lib/memberlist";
import { mapLink } from "../lib/onmap";
import { PublishError } from "../lib/publish";
import { esc } from "./html";
import { tileUi } from "./tilewords";

export const LIST_UI_KEYS = [
  "uiListTitle", "uiListLead", "uiListPrivate", "uiListLabel", "uiListPlaceholder", "uiListRead", "uiListFile", "uiListLoading",
  "uiListFound", "uiListFoundOne", "uiListSkipped", "uiListPartial", "uiListMore", "uiListAdd", "uiListCancel", "uiListSaving", "uiListSaved",
  "uiListEmpty", "uiListTooBig", "uiListNotText", "uiListPublic", "uiListUnreadable", "uiListExpired", "uiListRefused", "uiListUnreachable",
  "uiListSummary", "uiListMapLoading", "uiListMapFailed", "uiListOnMap", "uiListNotOnMap", "uiListSaysSo", "uiListNoLink", "uiListShowAll",
  "uiListCopy", "uiListCopied", "uiListCopyFailed", "uiListRemove", "uiListClear", "uiListRemoved", "uiListUndo", "uiListRetry",
  "uiListMessageNew", "uiListMessageUnclaimed", "uiListMessageOnMap",
] as const;
export type ListUiKey = (typeof LIST_UI_KEYS)[number];
export const listWords = (tile: Pick<Tile, "ui"> | undefined) => tileUi<ListUiKey>(tile, "the member list");

export interface MemberListDeps {
  read: () => Promise<Listed[]>;
  /** Writes one change to the list on the pod, and gives back what it holds after. */
  change: (change: (now: Listed[]) => Listed[]) => Promise<Listed[]>;
  spaces: () => Promise<MapSpace[]>;
}

export interface MemberListHandle {
  /** What the tile learns after: the invitation, and the ids of the spaces the map already counts as the network's. */
  know(facts: { link?: string; members?: ReadonlySet<string> }): void;
  destroy(): void;
}

/** Rows shown before "Show all": a long list is not read on a phone, it is searched or worked through from the top. */
const SHOWN = 20;
const PREVIEWED = 5;

/** The message for one listed member, by where it stands on the map. */
export function listMessage(ui: ReturnType<typeof listWords>, m: Listed, on: MapSpace | null, network: string, link: string): string {
  const vars = { member: m.name, network, link };
  if (!on) return ui("uiListMessageNew", { ...vars, home: HOME_URL });
  return on.unclaimed
    ? ui("uiListMessageUnclaimed", { ...vars, claim: `${HOME_URL}?space=${encodeURIComponent(on.id)}` })
    : ui("uiListMessageOnMap", { ...vars, card: mapLink(on.id) });
}

function failure(err: unknown, ui: ReturnType<typeof listWords>): string {
  if (err instanceof MemberListError) {
    const said = { "too-big": "uiListTooBig", "not-text": "uiListNotText", public: "uiListPublic", unreadable: "uiListUnreadable" } as const;
    return ui(said[err.code], { max: String(MAX_MEMBERS) });
  }
  if (err instanceof PublishError && err.code === "expired") return ui("uiListExpired");
  if (err instanceof PublishError && err.code === "unreachable") return ui("uiListUnreachable");
  return ui("uiListRefused");
}

const place = (m: Listed) => [m.city, m.country].filter(Boolean).join(", ");

export function mountMemberList(box: HTMLElement, tile: Tile, network: string, deps: MemberListDeps): MemberListHandle {
  const ui = listWords(tile);
  const life = new AbortController();
  let status: "loading" | "ready" | "failed" = "loading";
  let list: Listed[] = [];
  let spaces: MapSpace[] | "loading" | "failed" | null = null;
  let link = "";
  let members: ReadonlySet<string> = new Set();
  let found: ParsedMembers | null = null;
  let busy = false;
  let all = false;
  let removed: Listed[] = [];
  /** What was pasted, back in the box after "Cancel". */
  let typed = "";

  box.innerHTML = `<h3 class="wb-members-title" id="list-title">${esc(ui("uiListTitle"))}</h3>
    <p class="wb-aside">${esc(ui("uiListLead"))} ${esc(ui("uiListPrivate"))}</p>
    <div id="list-add"></div>
    <p class="wb-aside" id="list-status" role="status" tabindex="-1"></p>
    <div id="list-rows"></div>`;
  const part = (id: string) => box.querySelector<HTMLElement>(`#${id}`)!;

  const say = (text: string, error = false) => {
    const line = part("list-status");
    line.className = error ? "hint is-error" : "wb-aside";
    line.textContent = text;
  };

  const drawAdd = () => {
    const off = busy ? " disabled" : "";
    if (status !== "ready") {
      part("list-add").innerHTML = status === "failed" ? `<button type="button" class="btn" id="list-retry">${esc(ui("uiListRetry"))}</button>` : "";
      return;
    }
    if (!found) {
      part("list-add").innerHTML = `<form class="wb-form" id="f-list" novalidate>
          <label class="wb-field" for="f-list-text">${esc(ui("uiListLabel"))}
            <textarea id="f-list-text" rows="4" placeholder="${esc(ui("uiListPlaceholder"))}">${esc(typed)}</textarea>
          </label>
          <div class="wb-form-actions">
            <button type="submit" class="btn">${esc(ui("uiListRead"))}</button>
            <button type="button" class="btn" id="list-pick">${esc(ui("uiListFile"))}</button>
            <input type="file" id="list-file" accept=".csv,.tsv,.txt,text/csv,text/plain" hidden />
          </div>
        </form>`;
      return;
    }
    const n = found.entries.length;
    const lines = (at: number[]) => at.slice(0, 10).join(", ") + (at.length > 10 ? "…" : "");
    part("list-add").innerHTML = `<div class="wb-list-found">
        <p class="wb-list-count">${esc(ui(n === 1 ? "uiListFoundOne" : "uiListFound", { count: String(n) }))}</p>
        <ul class="wb-list-preview">${found.entries.slice(0, PREVIEWED).map((m) =>
          `<li><b>${esc(m.name)}</b>${[place(m), m.website, m.email].filter(Boolean).map((x) => ` · ${esc(x)}`).join("")}</li>`).join("")}</ul>
        ${n > PREVIEWED ? `<p class="wb-aside">${esc(ui("uiListMore", { count: String(n - PREVIEWED) }))}</p>` : ""}
        ${found.skipped.length ? `<p class="wb-aside">${esc(ui("uiListSkipped", { lines: lines(found.skipped) }))}</p>` : ""}
        ${found.partial.length ? `<p class="wb-aside">${esc(ui("uiListPartial", { lines: lines(found.partial) }))}</p>` : ""}
        <div class="wb-form-actions">
          <button type="button" class="btn" id="list-add-all"${off}>${esc(ui("uiListAdd"))}</button>
          <button type="button" class="btn" id="list-cancel"${off}>${esc(ui("uiListCancel"))}</button>
        </div>
      </div>`;
  };

  /** Where each one stands; null while the map hasn't said. */
  const standings = () => (Array.isArray(spaces) ? matchMembers(list, spaces) : null);

  const drawRows = () => {
    const undo = removed.length
      ? `<p class="wb-list-undo">${esc(ui("uiListRemoved", { count: String(removed.length) }))} <button type="button" class="btn" id="list-undo"${busy ? " disabled" : ""}>${esc(ui("uiListUndo"))}</button></p>`
      : "";
    if (!list.length) {
      part("list-rows").innerHTML = undo;
      return;
    }
    const on = standings();
    const summary = on
      ? ui("uiListSummary", { count: String(list.length), on: String(on.filter(Boolean).length), off: String(on.filter((s) => !s).length) })
      : ui(spaces === "failed" ? "uiListMapFailed" : "uiListMapLoading");
    const rows = (all ? list : list.slice(0, SHOWN)).map((m, i) => {
      const s = on?.[i] ?? null;
      const saysSo = !!s && members.has(s.id);
      const name = s
        ? `<a class="inline-link" href="${esc(mapLink(s.id))}" target="_blank" rel="noopener">${esc(m.name)} ↗</a>`
        : `<b>${esc(m.name)}</b>`;
      const tag = on ? `<span class="wb-member-kind${s ? " is-pod" : ""}">${esc(ui(s ? "uiListOnMap" : "uiListNotOnMap"))}</span>` : "";
      const reach = saysSo ? ui("uiListSaysSo", { name: network }) : [place(m), m.email || m.website].filter(Boolean).join(" · ");
      return `<li class="wb-member" data-listed="${i}">
          <p class="wb-member-name">${name} ${tag}</p>
          <div class="wb-member-act">
            ${on && link && !saysSo ? `<button type="button" class="btn" data-list-copy="${i}" aria-label="${esc(`${ui("uiListCopy")}: ${m.name}`)}">${esc(ui("uiListCopy"))}</button>` : ""}
            <button type="button" class="inline-link wb-list-remove" data-list-remove="${i}" aria-label="${esc(`${ui("uiListRemove")}: ${m.name}`)}"${busy ? " disabled" : ""}>${esc(ui("uiListRemove"))}</button>
            <span class="wb-member-copied" role="status"></span>
          </div>
          <p class="wb-member-reach">${esc(reach)}</p>
        </li>`;
    });
    part("list-rows").innerHTML = `<p class="wb-list-count">${esc(summary)}</p>
      ${link ? "" : `<p class="wb-aside">${esc(ui("uiListNoLink"))}</p>`}${undo}
      <ul class="wb-members" aria-labelledby="list-title">${rows.join("")}</ul>
      <div class="wb-form-actions">
        ${!all && list.length > SHOWN ? `<button type="button" class="btn" id="list-all">${esc(ui("uiListShowAll", { count: String(list.length) }))}</button>` : ""}
        <button type="button" class="btn" id="list-clear"${busy ? " disabled" : ""}>${esc(ui("uiListClear"))}</button>
      </div>`;
  };

  /** Asked once, and only when there is a list to compare. */
  const askMap = async () => {
    if (spaces !== null || !list.length) return;
    spaces = "loading";
    drawRows();
    try {
      spaces = await deps.spaces();
    } catch (err) {
      console.warn("The map's spaces could not be read:", err);
      spaces = "failed";
    }
    if (!life.signal.aborted) drawRows();
  };

  const load = async () => {
    status = "loading";
    drawAdd();
    say(ui("uiListLoading"));
    try {
      list = await deps.read();
      status = "ready";
      if (!life.signal.aborted) say("");
    } catch (err) {
      console.warn("The member list could not be read:", err);
      status = "failed";
      if (!life.signal.aborted) say(failure(err, ui), true);
    }
    if (life.signal.aborted) return;
    drawAdd();
    drawRows();
    void askMap();
  };

  /** One write at a time. A refusal changes nothing on screen but the line that says so. */
  const write = async (change: (now: Listed[]) => Listed[], done: () => void) => {
    if (busy) return;
    busy = true;
    // The form is left alone when it is open: something may be typed in it.
    const looking = !!found;
    drawRows();
    if (looking) drawAdd();
    say(ui("uiListSaving"));
    try {
      list = await deps.change(change);
      if (life.signal.aborted) return;
      done();
      say(ui("uiListSaved"));
    } catch (err) {
      console.warn("The member list could not be saved:", err);
      if (!life.signal.aborted) say(failure(err, ui), true);
    } finally {
      busy = false;
      if (!life.signal.aborted) {
        if (looking) drawAdd();
        drawRows();
        // The pressed button was drawn again: focus stays in this part of the page.
        part("list-status").focus({ preventScroll: true });
        void askMap();
      }
    }
  };

  const look = (text: string) => {
    try {
      const read = parseMembers(text);
      if (!read.entries.length) return say(ui("uiListEmpty"), true);
      found = read;
      say("");
      drawAdd();
      box.querySelector<HTMLElement>("#list-add-all")?.focus();
    } catch (err) {
      say(failure(err, ui), true);
    }
  };

  const remove = (gone: Listed[]) => {
    const keys = new Set(gone.map(keyOf));
    void write((now) => now.filter((m) => !keys.has(keyOf(m))), () => (removed = gone));
  };

  box.addEventListener("submit", (event) => {
    event.preventDefault();
    typed = box.querySelector<HTMLTextAreaElement>("#f-list-text")?.value ?? "";
    look(typed);
  }, { signal: life.signal });

  box.addEventListener("change", (event) => {
    const input = event.target as HTMLInputElement;
    if (input.id !== "list-file" || !input.files?.[0]) return;
    const file = input.files[0];
    input.value = "";
    void readListFile(file).then(
      (text) => !life.signal.aborted && look(text),
      (err) => !life.signal.aborted && say(failure(err, ui), true)
    );
  }, { signal: life.signal });

  box.addEventListener("click", (event) => {
    const target = (event.target as Element).closest<HTMLButtonElement>("button");
    if (!target || target.disabled) return;
    if (target.id === "list-pick") box.querySelector<HTMLInputElement>("#list-file")?.click();
    else if (target.id === "list-retry") void load();
    else if (target.id === "list-cancel") {
      found = null;
      drawAdd();
      box.querySelector<HTMLElement>("#f-list-text")?.focus();
    } else if (target.id === "list-add-all" && found) {
      const { entries } = found;
      void write((now) => mergeMembers(now, entries), () => {
        found = null;
        removed = [];
        typed = "";
      });
    } else if (target.id === "list-clear") remove(list);
    else if (target.id === "list-undo") {
      const back = removed;
      void write((now) => mergeMembers(now, back), () => (removed = []));
    } else if (target.id === "list-all") {
      all = true;
      drawRows();
      box.querySelector<HTMLElement>(`[data-listed="${SHOWN}"] button`)?.focus();
    } else if (target.dataset.listRemove !== undefined) {
      const m = list[Number(target.dataset.listRemove)];
      if (m) remove([m]);
    } else if (target.dataset.listCopy !== undefined) {
      const i = Number(target.dataset.listCopy);
      if (!list[i]) return;
      const said = target.parentElement?.querySelector<HTMLElement>(".wb-member-copied");
      const message = listMessage(ui, list[i], standings()?.[i] ?? null, network, link);
      const copied = navigator.clipboard ? navigator.clipboard.writeText(message) : Promise.reject(new Error("no clipboard"));
      void copied.then(
        () => {
          box.querySelectorAll<HTMLElement>(".wb-member-copied").forEach((x) => (x.textContent = ""));
          if (said) said.textContent = ui("uiListCopied");
        },
        () => said && (said.textContent = ui("uiListCopyFailed"))
      );
    }
  }, { signal: life.signal });

  void load();
  return {
    know(facts) {
      if (facts.link !== undefined) link = facts.link;
      if (facts.members) members = facts.members;
      if (status === "ready") drawRows();
    },
    destroy: () => life.abort(),
  };
}
