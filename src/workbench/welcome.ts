/**
 * "Welcome your members" (#69), a network's own tile: the network as a Solid collective, ending on the invitation
 * link. The backoffice sets the collective up and answers the requests (docs/decisions.md, 2026-12-15); this tile
 * only reads the pod.
 *
 * The state is read from the pod every time the tile is mounted (lib/collective.ts `readCollective`), never
 * kept: not set up, one link to the backoffice's set-up, filled in from the network's file; something missing,
 * what it is and that the backoffice fixes it; done, the invitation, a Copy button, and where requests arrive. A pod
 * that can't be read, or a session that ended, says so. Not done yet, the pod is read again when the person comes
 * back to the tab or the tile, or presses "Check again".
 *
 * One voice (Bernard's line), no pop-up. The box is the page's: it outlives a redraw (tool.ts's pattern). Its
 * words are the tree's (`onb:uiWelcome*` on `:welcome`).
 */
import type { Tile } from "../tree/parse";
import { BACKOFFICE_URL } from "../config";
import { setupLink, type Collective, type CollectiveState } from "../lib/collective";
import { PublishError } from "../lib/publish";
import { claimLink, memberCard, type Member } from "../lib/members";
import { bernard, esc } from "./html";
import { tileUi } from "./tilewords";

export const WELCOME_UI_KEYS = [
  "uiWelcomeLoading", "uiWelcomeSetupHow", "uiWelcomeSetup", "uiWelcomeCheck", "uiWelcomeNothingNew", "uiWelcomeLinkLabel",
  "uiWelcomeCopy", "uiWelcomeCopied", "uiWelcomeRequests", "uiWelcomeNeedsPod", "uiWelcomeExpired", "uiWelcomeBroken",
  "uiWelcomeUnreachable", "uiWelcomeRefused", "uiWelcomeRetry", "uiWelcomeNoRead", "uiWelcomeMissing", "uiWelcomeMissingRoster",
  "uiWelcomeMissingInbox", "uiWelcomeMissingPublic",
  "uiMembersTitle", "uiMembersTitleOne", "uiMembersShortened", "uiMembersLoading", "uiMembersNone", "uiMembersFailed", "uiMembersOnPod", "uiMembersOnFile",
  "uiMembersNoContact", "uiMembersAsked", "uiMembersIn", "uiMembersCopy", "uiMembersCopied", "uiMembersSee", "uiMembersMessage", "uiMembersMessageClaim",
] as const;
export type WelcomeUiKey = (typeof WELCOME_UI_KEYS)[number];
export const welcomeWords = (tile: Pick<Tile, "ui"> | undefined) => tileUi<WelcomeUiKey>(tile, "the welcome tile");

export interface WelcomeDeps {
  tile: Tile;
  /** The network's pod, and its name and description from its file: what the link to the backoffice carries. */
  podRoot: string;
  name: string;
  description: string;
  load: () => Promise<CollectiveState>;
  /** The spaces the map counts as the network's members (#74), and where each stands, read once the tile is done. Absent: no list. */
  members?: (collective: Collective) => Promise<Member[]>;
  /** The pod says done: the page marks the tile done in this tab. */
  onDone?: () => void;
}

export interface WelcomeHandle {
  /** The tile is on screen again: the pod is read again, quietly, unless it is done. */
  recheck(): void;
  destroy(): void;
}

type Status = "loading" | "none" | "incomplete" | "done" | "failed";

interface State {
  status: Status;
  /** What is missing, or why the read failed, in the tree's words. */
  message: string;
  /** A failed read that reading again may fix. */
  retry: boolean;
  /** Not set up: the backoffice's set-up for this pod. */
  setup: string;
  /** Done: the invitation. */
  link: string;
  copied: boolean;
  /** The members list (#74), apart from the link: a map that can't be read costs the list, never the invitation. */
  members: { status: "idle" | "loading" | "read" | "failed"; list: Member[]; copied: string | null };
}

/** A failed read in the tree's words, and whether reading again may fix it. */
export function welcomeFailure(err: unknown, ui: ReturnType<typeof welcomeWords>): { message: string; retry: boolean } {
  const e = err instanceof PublishError ? err : new PublishError("refused", String(err));
  switch (e.code) {
    case "expired": return { message: ui("uiWelcomeExpired"), retry: false };
    // 403: this account may not; signing in again won't change it (unlike a 401).
    case "no-control": return { message: ui("uiWelcomeNoRead"), retry: false };
    // A collective file that can't be used is the owner's to fix.
    case "unreadable": return { message: ui("uiWelcomeBroken", { why: e.message }), retry: false };
    case "unreachable": return { message: ui("uiWelcomeUnreachable"), retry: true };
    default: return { message: ui("uiWelcomeRefused"), retry: true };
  }
}

/** The message a member is sent (#74), in the tree's words: the invitation, and for a file a claim link too. */
export function memberMessage(ui: ReturnType<typeof welcomeWords>, m: Member, network: string, link: string): string {
  const claim = claimLink(m);
  return claim
    ? ui("uiMembersMessageClaim", { member: m.name, network, link, claim })
    : ui("uiMembersMessage", { member: m.name, network, link });
}

/** A long address as it is shown, not as it is copied: no scheme, read as typed, cut with an ellipsis. */
export function shortLink(url: string, max = 52): string {
  let shown = url.replace(/^https?:\/\//i, "");
  try {
    shown = decodeURIComponent(shown).replace(/^https?:\/\//i, "");
  } catch {
    // a malformed escape: shown as it is
  }
  shown = shown.replace(/=https?:\/\//gi, "=");
  return shown.length > max ? shown.slice(0, max - 1) + "…" : shown;
}

/** The message as the preview shows it: one paragraph per block, its links shortened (the copy keeps them whole). */
function messagePreview(text: string): string {
  return text
    .split(/\n\s*\n/)
    .map((block) => {
      const html = esc(block)
        .split("\n")
        .map((line) => (/^https?:\/\/\S+$/i.test(line.trim()) ? `<span class="wb-message-link">${esc(shortLink(line.trim()))}</span>` : line))
        .join("<br>");
      return `<p>${html}</p>`;
    })
    .join("");
}

/**
 * The members under the invitation (#74, design N1/N2 on the onboarding canvas, 2026-11-21): one row each (the
 * name to its card, a file/pod tag, its copy button, how to reach them), then one folded preview of the message
 * for the whole list: the row last copied, else the first one to invite. A space that asked to join, or is in the
 * roster, has nothing to be sent: its row says so where the others say how to reach them, with no button.
 */
export function renderMembers(tile: Tile, s: State, name: string): string {
  const ui = welcomeWords(tile);
  const m = s.members;
  if (m.status === "idle") return "";
  const said = (text: string, error = false) => `<p class="${error ? "hint is-error" : "wb-aside"}" id="welcome-members-status" role="status">${esc(text)}</p>`;
  if (m.status === "loading") return said(ui("uiMembersLoading"));
  if (m.status === "failed") return said(ui("uiMembersFailed"), true);
  if (!m.list.length) return said(ui("uiMembersNone", { name }));
  const count = String(m.list.length);
  const title = `<h3 class="wb-members-title" id="welcome-members-title">${esc(ui(m.list.length === 1 ? "uiMembersTitleOne" : "uiMembersTitle", { count, name }))}</h3>`;
  const toInvite = m.list.filter((x) => x.standing === "invite");
  const rows = m.list.map((member, i) => {
    const invite = member.standing === "invite";
    const reach = member.standing === "member" ? esc(ui("uiMembersIn", { name }))
      : member.standing === "asked" ? esc(ui("uiMembersAsked"))
      : member.contact.length ? member.contact.map((c) => esc(c.value)).join(" · ") : esc(ui("uiMembersNoContact"));
    return `<li class="wb-member" data-member="${esc(member.id)}">
        <p class="wb-member-name"><a class="inline-link" href="${esc(memberCard(member))}" target="_blank" rel="noopener">${esc(member.name)} ↗</a>
          <span class="wb-member-kind${member.onPod ? " is-pod" : ""}">${esc(ui(member.onPod ? "uiMembersOnPod" : "uiMembersOnFile"))}</span></p>${invite ? `
        <div class="wb-member-act">
          <button type="button" class="btn" data-member-copy="${i}">${esc(ui("uiMembersCopy"))}</button>
          <span class="wb-member-copied" role="status">${m.copied === member.id ? esc(ui("uiMembersCopied")) : ""}</span>
        </div>` : ""}
        <p class="wb-member-reach">${reach}</p>
      </li>`;
  });
  const list = `${title}<ul class="wb-members" aria-labelledby="welcome-members-title">${rows.join("")}</ul>`;
  const shown = toInvite.find((x) => x.id === m.copied) ?? toInvite[0];
  if (!shown) return list;
  return `${list}
    <details class="wb-message" id="welcome-message"><summary>${esc(ui("uiMembersSee"))}</summary>
      <div class="wb-message-box" id="welcome-message-box">${messagePreview(memberMessage(ui, shown, name, s.link))}</div>
      <p class="wb-aside">${esc(ui("uiMembersShortened"))}</p>
    </details>`;
}

/** The tile's body for a state: pure, so it is tested without a pod. */
export function renderWelcome(tile: Tile, s: State, name: string): string {
  const ui = welcomeWords(tile);
  const head = `<div class="wb-step-head"><h2 class="wb-step-title" tabindex="-1">${esc(tile.title)}</h2></div>`;
  const status = (text: string, error = false) =>
    `<p class="${error ? "hint is-error" : "wb-aside"}" id="welcome-status" role="status" tabindex="-1">${esc(text)}</p>`;
  if (s.status === "loading") return head + bernard(tile.lines.say) + status(ui("uiWelcomeLoading"));
  if (s.status === "done") {
    return `${head}${bernard(tile.lines.saidDone)}
      <div class="wb-invite">
        <p class="wf-label" id="welcome-link-label">${esc(ui("uiWelcomeLinkLabel"))}</p>
        <div class="wb-invite-row">
          <a class="wb-invite-link" id="welcome-link" href="${esc(s.link)}" title="${esc(s.link)}" target="_blank" rel="noopener" aria-labelledby="welcome-link-label welcome-link">${esc(shortLink(s.link))}</a>
          <button type="button" class="btn btn-primary" id="welcome-copy" data-copy="${esc(s.link)}">${esc(ui("uiWelcomeCopy"))}</button>
        </div>
        <span class="wb-aside" id="welcome-copied" role="status">${s.copied ? esc(ui("uiWelcomeCopied")) : ""}</span>
        <a class="inline-link" id="welcome-backoffice" href="${esc(BACKOFFICE_URL)}" target="_blank" rel="noopener">${esc(ui("uiWelcomeRequests"))}</a>
      </div>
      <section class="wb-welcome-members" id="welcome-members">${renderMembers(tile, s, name)}</section>`;
  }

  const check = `<button type="button" class="btn" id="welcome-check">${esc(ui("uiWelcomeCheck"))}</button>`;
  // What a later read says: last, so a line that appears there moves nothing above it.
  const note = `<p class="wb-aside" id="welcome-note" role="status"></p>`;
  if (s.status === "none") {
    return `${head}${bernard(tile.lines.say)}
      <div class="wb-form">
        <p class="wb-aside">${esc(ui("uiWelcomeSetupHow"))}</p>
        <div class="wb-form-actions">
          <a class="btn btn-primary wb-cta" id="welcome-setup" href="${esc(s.setup)}" target="_blank" rel="noopener">${esc(ui("uiWelcomeSetup"))}</a>
          ${check}
        </div>
        ${note}
      </div>`;
  }
  const said = head + bernard(tile.lines.say) + status(s.message, true);
  if (s.status === "incomplete") return `${said}<div class="wb-form"><div class="wb-out">${check}</div>${note}</div>`;
  return s.retry ? `${said}<div class="wb-out"><button type="button" class="btn" id="welcome-retry">${esc(ui("uiWelcomeRetry"))}</button></div>` : said;
}

/** Mounts the tile's body into the page's box, reads the pod, and answers the coordinator's presses. */
export function mountWelcome(box: HTMLElement, deps: WelcomeDeps): WelcomeHandle {
  const ui = welcomeWords(deps.tile);
  const life = new AbortController();
  const s: State = { status: "loading", message: "", retry: false, setup: setupLink(deps.podRoot, deps.name, deps.description), link: "", copied: false,
    members: { status: "idle", list: [], copied: null } };

  /**
   * Draws the state. Focus that was in the box stays in it: on what is said, else on the title. `drawn` runs before
   * that: the page may move the box.
   */
  const paint = (drawn?: () => void) => {
    const had = box.contains(document.activeElement);
    box.innerHTML = renderWelcome(deps.tile, s, deps.name);
    drawn?.();
    if (had) (box.querySelector<HTMLElement>("#welcome-status") ?? box.querySelector<HTMLElement>(".wb-step-title"))?.focus();
  };

  /** The pod's answer, drawn only if it says something else than the screen does; false: nothing new. */
  const show = (read: CollectiveState): boolean => {
    const part = { roster: ui("uiWelcomeMissingRoster"), inbox: ui("uiWelcomeMissingInbox"), public: ui("uiWelcomeMissingPublic") };
    const message = read.state === "incomplete" ? ui("uiWelcomeMissing", { missing: read.missing.map((m) => part[m]).join("; ") }) : "";
    if (read.state === s.status && message === s.message) return false;
    Object.assign(s, { status: read.state, message });
    if (read.state !== "done") {
      paint();
      return true;
    }
    s.link = read.link;
    paint(deps.onDone);
    void readMembers(read.collective);
    return true;
  };

  /** Once, when done: only the members' part is drawn again, so the link and its focus stay. */
  const readMembers = async (collective: Collective) => {
    if (!deps.members || s.members.status !== "idle") return;
    s.members.status = "loading";
    const draw = () => {
      const part = box.querySelector<HTMLElement>("#welcome-members");
      if (part && !life.signal.aborted) part.innerHTML = renderMembers(deps.tile, s, deps.name);
    };
    draw();
    try {
      s.members.list = await deps.members(collective);
      s.members.status = "read";
    } catch (err) {
      console.warn("The network's members could not be read from the map:", err);
      s.members.status = "failed";
    }
    draw();
  };

  /** The first read, and "Try again" after one that failed: the screen waits for it. */
  const read = async () => {
    Object.assign(s, { status: "loading", message: "" });
    paint();
    try {
      const found = await deps.load();
      if (!life.signal.aborted) show(found);
    } catch (err) {
      if (life.signal.aborted) return;
      console.warn("The collective could not be read:", err);
      Object.assign(s, { status: "failed" }, welcomeFailure(err, ui));
      paint();
    }
  };

  const note = (text: string, error = false) => {
    const line = box.querySelector<HTMLElement>("#welcome-note");
    if (!line) return;
    line.className = error ? "hint is-error" : "wb-aside";
    line.textContent = text;
  };

  let checking = false;
  let asked = false;
  /**
   * Reads the pod again while it isn't done, one read at a time. Quiet: the screen changes only if the pod says
   * something new. Nothing new is said only to someone who pressed; a read that failed is said, and the screen stays.
   */
  const recheck = async (pressed = false) => {
    if ((s.status !== "none" && s.status !== "incomplete") || !box.isConnected) return;
    if (pressed) {
      asked = true;
      note(ui("uiWelcomeLoading"));
    }
    if (checking) return;
    checking = true;
    try {
      const found = await deps.load();
      // Another tile is open by now: drawing would redraw that one. This one is read again when it is opened.
      if (life.signal.aborted || !box.isConnected) return;
      if (!show(found)) note(asked ? ui("uiWelcomeNothingNew") : "");
    } catch (err) {
      if (life.signal.aborted) return;
      console.warn("The collective could not be read again:", err);
      note(welcomeFailure(err, ui).message, true);
    } finally {
      checking = false;
      asked = false;
    }
  };

  // Back from the backoffice's tab.
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") void recheck();
  }, { signal: life.signal });
  box.addEventListener("click", (event) => {
    const target = (event.target as Element).closest<HTMLElement>("button");
    if (!target) return;
    if (target.id === "welcome-check") void recheck(true);
    else if (target.id === "welcome-retry") void read();
    else if (target.dataset.memberCopy !== undefined) {
      const member = s.members.list[Number(target.dataset.memberCopy)];
      if (!member) return;
      // The message is on screen behind its fold either way: a refused clipboard costs the shortcut only.
      void navigator.clipboard
        ?.writeText(memberMessage(ui, member, deps.name, s.link))
        .then(() => {
          // Said under the button, and the preview shows this one's message; nothing redraws, so an open preview stays open.
          s.members.copied = member.id;
          box.querySelectorAll<HTMLElement>("#welcome-members .wb-member-copied").forEach((said) => (said.textContent = ""));
          const said = target.parentElement?.querySelector<HTMLElement>(".wb-member-copied");
          if (said) said.textContent = ui("uiMembersCopied");
          const preview = box.querySelector<HTMLElement>("#welcome-message-box");
          if (preview) preview.innerHTML = messagePreview(memberMessage(ui, member, deps.name, s.link));
        })
        .catch(() => {});
    }
    else if (target.id === "welcome-copy") {
      // The link is on screen as text either way: a refused clipboard costs the shortcut, not the link.
      void navigator.clipboard
        ?.writeText(target.dataset.copy ?? "")
        .then(() => {
          s.copied = true;
          const said = box.querySelector<HTMLElement>("#welcome-copied");
          if (said) said.textContent = ui("uiWelcomeCopied");
        })
        .catch(() => {});
    }
  }, { signal: life.signal });

  void read();
  return { recheck: () => void recheck(), destroy: () => life.abort() };
}