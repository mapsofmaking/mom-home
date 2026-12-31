/**
 * "Welcome your members" (#69), a network's own tile: the network as a Solid collective, ending on the invitation
 * link. We set the collective up with the network, in the backoffice, where requests are answered too
 * (docs/decisions.md, 2026-12-16); this tile only reads the pod.
 *
 * The state is read from the pod every time the tile is mounted (lib/collective.ts `readCollective`), never
 * kept: not set up, or something missing, it says who does that; done, the invitation, a Copy button, and where
 * requests arrive. A pod that can't be read, or a session that ended, says so.
 *
 * One voice (Bernard's line), no pop-up. The box is the page's: it outlives a redraw (tool.ts's pattern). Its
 * words are the tree's (`onb:uiWelcome*` on `:welcome`).
 */
import type { Tile } from "../tree/parse";
import { BACKOFFICE_URL } from "../config";
import type { Collective, CollectiveState } from "../lib/collective";
import { PublishError } from "../lib/publish";
import { claimLink, memberCard, type Member } from "../lib/members";
import { bernard, esc } from "./html";
import { mountMemberList, type MemberListDeps, type MemberListHandle } from "./memberlist";
import { tileUi } from "./tilewords";

export const WELCOME_UI_KEYS = [
  "uiWelcomeLoading", "uiWelcomeByUs", "uiWelcomeLinkLabel",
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
  /** The network's name, for the members' messages. */
  name: string;
  load: () => Promise<CollectiveState>;
  /** The spaces the map counts as the network's members (#74), and where each stands, read once the tile is done. Absent: no list. */
  members?: (collective: Collective) => Promise<Member[]>;
  /** The network's own list of members (workbench/memberlist.ts), on the pod. Absent: the tile doesn't offer it. */
  list?: MemberListDeps;
  /** The pod says done: the page marks the tile done in this tab. */
  onDone?: () => void;
}

export interface WelcomeHandle {
  destroy(): void;
}

type Status = "loading" | "none" | "incomplete" | "done" | "failed";

interface State {
  status: Status;
  /** What is missing, or why the read failed, in the tree's words. */
  message: string;
  /** A failed read that reading again may fix. */
  retry: boolean;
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

  // Not a collective yet: we set it up with the network (2026-12-16), so there is nothing to press here.
  if (s.status === "none") return head + bernard(tile.lines.say) + status(ui("uiWelcomeByUs"));
  const said = head + bernard(tile.lines.say) + status(s.message, true);
  return s.retry ? `${said}<div class="wb-out"><button type="button" class="btn" id="welcome-retry">${esc(ui("uiWelcomeRetry"))}</button></div>` : said;
}

/** Mounts the tile's body into the page's box, reads the pod, and answers the coordinator's presses. */
export function mountWelcome(box: HTMLElement, deps: WelcomeDeps): WelcomeHandle {
  const ui = welcomeWords(deps.tile);
  const life = new AbortController();
  const s: State = { status: "loading", message: "", retry: false, link: "", copied: false,
    members: { status: "idle", list: [], copied: null } };
  // The member list has its own box, put back after each drawing, so what is typed in it stays.
  const listBox = document.createElement("section");
  listBox.className = "wb-list";
  listBox.setAttribute("aria-labelledby", "list-title");
  let list: MemberListHandle | null = null;

  /**
   * Draws the state. Focus that was in the box stays in it: on what is said, else on the title. `drawn` runs before
   * that: the page may move the box.
   */
  const paint = (drawn?: () => void) => {
    const had = box.contains(document.activeElement);
    box.innerHTML = renderWelcome(deps.tile, s, deps.name);
    // Once the pod has answered, whether or not the network is a collective yet: the list can be made before.
    if (deps.list && (s.status === "none" || s.status === "incomplete" || s.status === "done")) {
      list ??= mountMemberList(listBox, deps.tile, deps.name, deps.list);
      box.append(listBox);
    }
    drawn?.();
    if (had) (box.querySelector<HTMLElement>("#welcome-status") ?? box.querySelector<HTMLElement>(".wb-step-title"))?.focus();
  };

  const show = (read: CollectiveState) => {
    const part = { roster: ui("uiWelcomeMissingRoster"), inbox: ui("uiWelcomeMissingInbox"), public: ui("uiWelcomeMissingPublic") };
    const message = read.state === "incomplete" ? ui("uiWelcomeMissing", { missing: read.missing.map((m) => part[m]).join("; ") }) : "";
    Object.assign(s, { status: read.state, message });
    if (read.state !== "done") return paint();
    s.link = read.link;
    paint(deps.onDone);
    list?.know({ link: s.link });
    void readMembers(read.collective);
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
      list?.know({ members: new Set(s.members.list.map((m) => m.id)) });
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

  box.addEventListener("click", (event) => {
    const target = (event.target as Element).closest<HTMLElement>("button");
    if (!target) return;
    if (target.id === "welcome-retry") void read();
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
  return {
    destroy() {
      list?.destroy();
      life.abort();
    },
  };
}