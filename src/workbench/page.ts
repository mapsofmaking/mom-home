/**
 * One page, two modes (Story 14.1 AC1b): signed out it onboards, signed in
 * through the pod it is the workbench. A returning coordinator never steps
 * through onboarding again.
 *
 * Full: header, then "What you can do" and the step side by side, 50/50
 * (design system: Workbench, Layout). The hex column holds still; only the
 * step panel scrolls.
 *
 * Folded (AC7): the hex view folds into one row above the step (hexrow.ts);
 * in the workbench the row is the HexRow toolbar, with pictos. Words live in
 * the full view and are hidden with it.
 *
 * Fold is one state of the page, never of a tile (Nicolas, 2026-10-31: the
 * dry run's fold followed the selected tile, and the page seemed to move by
 * itself). Only the coordinator changes it, with the toggle, "Fold" /
 * "Unfold tiles", in the same corner of the hex panel; the page never folds by
 * itself (no planned first fold, 2026-11-03, docs/decisions.md). Picking a tile
 * never moves the layout. The shell keeps the state (`FoldState`): for the
 * tab signed out, in settings/mom-home.ttl signed in (S6). Unset, a desktop
 * arrives unfolded and a phone folded, so the form leads.
 *
 * The hex view scales to its panel, the way the dry run's does: the whole
 * tree is always in sight, larger on a large screen, never a scrollbar.
 *
 * Signed out, what is done lives in memory (AC4): "Show me my card" marks
 * tile A done here, in this tab. What was typed outlives the tab: the shell
 * keeps the draft in this browser for 30 days (14.2 AC7, `onDraft`).
 */
import { tally, tileStates } from "../tree/fog";
import { completableIds } from "../tiles/done";
import { announce } from "../ui/a11y";
import { readOffers, type Offers } from "../lib/provider";
import { AccountError, createAccount, pendingEmail, type NewAccount, type SignUp } from "../lib/register";
import { markPodMade, type PodMade } from "../lib/handoff";
import type { MapReread, OnMap, Pin } from "../lib/onmap";
import { fileNameOf, probeMoveSource, withMovedTo } from "../lib/onmap";
import { PublishError, type FileResult, type PublicResult } from "../lib/publish";
import { IDLE, nameTaken, publishLead, publishWords, renderPublishPanel, type PublishState } from "./publish";
import { hoursIdle, hoursWords, renderHoursPanel, renderMapSteps, type HoursState } from "./hours";
import type { HoursResult } from "../lib/hours";
import type { LogoResult } from "../lib/logo";
import { logoIdle, logoWords, renderLogoPanel, type LogoState } from "./logo";
import { DEFAULT_IDENTIFIER } from "../config";
// Types only: the page never loads the auth library or the element's module; the shell defines the element.
import type { Identities, SolidAccount, SwitchChoice } from "solid-kit-core";
import type { Tree } from "../tree/parse";
import { forKind } from "../tree/kind";
import {
  areaPicked,
  askStartOver,
  describeWords,
  showMore,
  describeCommit,
  describeEdited,
  describeKeydown,
  normalizeUrl,
  describeNormalise,
  fillExample,
  kindOf,
  missing,
  readDescribeForm,
  setKind,
  syncCta,
} from "./describe";
import { locate, meterInto, pickArea, pickAreaAsTyped, pinByHand, pinned, unpin } from "./where";
import { readSpaceFile, type ReadOutcome } from "../lib/spaceapi-read";
import { readMapSpace, type MapReadOutcome } from "../lib/map-read";
import { renderHexRow } from "./hexrow";
import { renderHexView } from "./hexview";
import type { Draft } from "./previews";
import { renderStep } from "./step";
import { dropAllMaps, mountMiniMaps } from "./minimap";
import { suggestPodName } from "../lib/podname";
import {
  checkEmail,
  checkName,
  checkPass,
  checkPodForm,
  clearError,
  hidePassphrase,
  holdEmail,
  sayStatus,
  setCreating,
  showAccountError,
  showAddress,
  togglePassphrase,
  type PodFormState,
} from "./podform";
import { SpaceFileError } from "../lib/spacefile";
import { selfHostFile, showsPodForm, thresholdWords, type Door, type OffersState } from "./threshold";
import { metWords, renderWords } from "./words";
import { swapBrokenLogos } from "./popup";
import { moveIdle, moveWords, renderMovePanel, type MoveState } from "./move";
import { findPlace as geocode, shortPlace } from "./where";
import type { Tile } from "../tree/parse";
import { mountTool, type ToolHandle } from "./tool";
import { mountWelcome, type WelcomeHandle } from "./welcome";
import { mountNetworks, type NetworksDeps, type NetworksHandle } from "./networks";
import type { Collective, CollectiveState } from "../lib/collective";
import type { Member } from "../lib/members";
import type { Edit, Profile, SaveResult } from "../lib/profile";
import type { MoveResult, Place } from "../lib/move";

export interface PageOptions {
  /** The session decides (AC1b). */
  mode: "onboarding" | "workbench";
  /**
   * Signed out, opened with `?from=<url>` (#73, the invitation's "claim your spot" link): tile A's import box holds
   * it, and reads it at once when this browser has no draft of its own. The shell has taken it off the address.
   */
  importFrom?: string | null;
  /** Reads a file through the map (#73); the app uses lib/spaceapi-read.ts, tests pass their own. */
  readFile?: (url: string) => Promise<ReadOutcome>;
  /**
   * Signed out, opened with `?space=<id>` (the map card's "Register this space"): tile A fills from the map's record.
   * A draft of this browser's own is never replaced unasked.
   */
  fromMap?: string | null;
  /** Reads the map's record; the app uses lib/map-read.ts, tests pass their own. */
  readMap?: (id: string) => Promise<MapReadOutcome>;
  /** Signed in: the name the account menu shows (who.ts). */
  who?: string;
  /** Signed in: the WebID, for the account menu. Without it the menu is drawn signed out. */
  webId?: string | null;
  /** The WebIDs remembered on this browser, offered in the account menu; the current one is left out there. */
  identities?: Identities | null;
  /** Mutable: tiles done. Signed out, in this tab only (AC4); signed in, read from the pod (S6). */
  done: Set<string>;
  draft: Draft;
  /** Signed out, the draft changed: the shell keeps it in this browser (14.2 AC7). Empty: it was cleared. */
  onDraft?: (draft: Draft) => void;
  /** Shared with the shell, so the fold outlives a redraw and a sign-in. */
  fold: FoldState;
  /** The coordinator folded or unfolded: the shell keeps it (signed in, in settings/mom-home.ttl). */
  onFold?: (folded: boolean) => void;
  onSignIn: () => void;
  onSignOut: () => void;
  /** The account menu's choice of another WebID or provider; the shell leaves this one, then signs in there. */
  onSwitch?: (choice: SwitchChoice) => void;
  /** What the pod server offers (tile B, 14.3 AC4); the app reads its descriptor, tests pass their own. */
  readOffers?: () => Promise<Offers>;
  /** Creates the account and pod (tile B, 14.3 AC3); the app uses lib/register.ts, tests pass their own. */
  createAccount?: (input: SignUp) => Promise<NewAccount>;
  /** Signs in at the pod server (Solid-OIDC redirect); the shell passes it, so this page never loads the auth library. */
  signIn?: () => Promise<void>;
  /** Back from that sign-in, the first draw (lib/handoff.ts): tile B says the pod is ready (14.3 AC6). Shown once. */
  podReady?: PodMade | null;
  /** Signed out, a pod this tab made and did not sign in to: offered before a form that would make a second account. */
  priorPod?: PodMade | null;
  /** Signed in with a pod: tile B puts the space on the map (Story 14.4). The shell passes it with the pod it knows. */
  publishSpace?: (draft: Draft) => Promise<FileResult>;
  /** Step 2 (S2, #12): anyone can read the space file, the rest of the pod stays private. */
  makePublic?: () => Promise<PublicResult>;
  /** Step 3 (S3, #13): register the file's address on the map, and read the pin back. */
  /** `replaces` (#87): the old file the map moves its record from, once that file names this one in `mom.movedTo`. */
  putOnMap?: (fileUrl: string, replaces?: string) => Promise<OnMap>;
  /** Signed in with the space already on the map (#14): tile B opens on the threshold. */
  published?: { fileUrl: string; onMap: OnMap } | null;
  /**
   * Signed in with the space file on the pod but not yet on the map (S5, #15): what the pod already holds.
   * The steps start from there, so a sign-in after a session that ended continues where it stopped.
   */
  onPod?: { fileUrl: string; open: boolean } | null;
  /** Tile C (Story 14.6 S1, #36): the opening hours, changed in the space's file. Signed in with the space on the pod. */
  saveHours?: (hours: string) => Promise<HoursResult>;
  /** Tile C, after a save (S2, #37): the map reads the file now, and its card is read back until it says the change. */
  mapRead?: (says: string | ((pin: Pin) => boolean)) => Promise<MapReread>;
  /** Tile C's logo (S6, #41), uploaded next to the space file; `current`: what schema:logo says now. */
  uploadLogo?: (file: File, current: string | null) => Promise<LogoResult>;
  /** Tile C's logo given as an address already online (S6): only schema:logo changes. */
  useLogoAddress?: (typed: string) => Promise<LogoResult>;
  /** Tile C's address (S5, #40): the address and the pin, written together in the space file. */
  moveSpace?: (next: Place) => Promise<MoveResult>;
  /**
   * Tile C's tool (S4, #39), on a later visit (the hours are already in the file when the page opens): the profile
   * read from the space file, and saved to it in one patch. Absent: signed out, and the first visit's steps stay.
   */
  profileTool?: { load: () => Promise<{ profile: Profile; etag: string | null; text?: string }>; save: (edit: Edit) => Promise<SaveResult> };
  /** The geocoder (where.ts `findPlace`, tile A's route); tests pass their own. */
  findPlace?: typeof geocode;
  /** The space file's text as the pod held it at sign-in: tile C shows it (14.6, live sources only). */
  spaceText?: string | null;
  /**
   * The welcome tile (#69), signed in with a pod: the collective read from the pod. Absent: signed out, and the
   * tile says it needs the pod.
   */
  welcome?: { load: () => Promise<CollectiveState>; members?: (collective: Collective) => Promise<Member[]> };
  /** "Join your network", signed in with a pod: the networks the space's file names, and the map's list. Absent: signed out. */
  networks?: Pick<NetworksDeps, "load" | "known" | "invitation" | "save">;
}

/** null: never set, the width decides. */
export interface FoldState {
  folded: boolean | null;
}

export interface PageHandle {
  /** Removes the page's listeners and observers: call before drawing another page into the same root. */
  destroy(): void;
}

/** Up to a quarter larger than the design system's 104px tile on a big screen. */
const MAX_SCALE = 1.25;
const WIDE = "(min-width: 901px)";

const LEGEND = `
  <div class="hx-legend" aria-hidden="true">
    <span><i class="hx-key done"></i>Done</span>
    <span><i class="hx-key open"></i>You can do it now</span>
    <span><i class="hx-key cue"></i>What comes after</span>
    <span><i class="hx-key fog"></i>Still to discover</span>
  </div>`;

/** Scales the view to its stage; on a phone the stage takes the height it needs. */
/** A draft's content, whatever order its fields were set in and with empty fields left out: "is it the same draft?". */
export function draftKey(draft: Draft): string {
  const d = draft as Record<string, unknown>;
  return JSON.stringify(
    Object.keys(d)
      .filter((k) => d[k] !== undefined && d[k] !== null && d[k] !== "")
      .sort()
      .map((k) => [k, d[k]])
  );
}

function fit(stage: HTMLElement): void {
  const view = stage.querySelector<HTMLElement>(".hx-view");
  if (!view) return;
  const w = parseFloat(view.style.width);
  const h = parseFloat(view.style.height);
  // Bounded: a desktop panel. Unbounded (stacked on a phone): the width
  // decides and the stage takes the height it needs.
  const bounded = matchMedia(WIDE).matches;
  const availW = stage.clientWidth;
  const availH = bounded ? stage.clientHeight : Infinity;
  if (!availW || (bounded && !availH)) return;
  const s = Math.min(availW / w, availH / h, MAX_SCALE);
  stage.style.height = bounded ? "" : `${(h * s).toFixed(0)}px`;
  view.style.transform = `translate(${((availW - w * s) / 2).toFixed(1)}px, ${
    bounded ? ((availH - h * s) / 2).toFixed(1) : 0
  }px) scale(${s.toFixed(3)})`;
}

/**
 * A tile name's tip opens rightward from its hex; in the right half of the
 * row it opens leftward, so it never pushes past the screen's edge (hidden
 * tips still take width).
 */
function alignTips(row: HTMLElement): void {
  const mid = row.getBoundingClientRect().left + row.clientWidth / 2;
  row.querySelectorAll<HTMLElement>(".hx.tool").forEach((hex) => {
    const r = hex.getBoundingClientRect();
    hex.classList.toggle("tip-end", r.left + r.width / 2 > mid);
  });
}

export function renderPage(root: HTMLElement, base: Tree, opts: PageOptions): PageHandle {
  /** The tree as the picked kind reads it (kind.ts): redrawn from `base` whenever the draft's kind has changed. */
  let tree = forKind(base, opts.draft.kind);
  // Back from the sign-in after creating the pod: tile B speaks first (AC6).
  let selected: string | null = opts.podReady ? (tree.tiles.find((t) => t.act === "threshold")?.id ?? null) : null;
  let editing = false;
  /** Tile A's import box (#73): the address last read or given by `?from=`. */
  let importUrl = opts.importFrom ?? "";
  let carded = false; // workbench: the card is shown from the draft; done stays the pod's to say
  /** Signed in, what this tab has seen done before S4 reads it from the pod (on the map: tile B). Never written anywhere. */
  const doneHere = new Set<string>();
  /** What the screen shows as done: the pod's, plus this tab's card and what this tab put on the map. */
  const doneNow = () => {
    const extra = [...doneHere, ...(carded ? ["describe"] : [])].filter((id) => !opts.done.has(id));
    return extra.length ? new Set([...opts.done, ...extra]) : opts.done;
  };
  /** Tile B (14.3): what the pod server offers (null: not asked yet or being asked), and the door chosen. */
  let offers: OffersState = null;
  let offersAsked = false;
  let door: Door | null = null;
  /** Self-host door: the file was downloaded, or the draft could not make one. */
  let selfDone = false;
  let selfFailed = false;
  /** The pod form's address and email, kept across redraws; the passphrase is never kept (podform.ts). */
  let pod: PodFormState | null = null;
  let podTimer: ReturnType<typeof setTimeout> | undefined;
  /** One "Create it" at a time (the gateway's rate limit counts every attempt). */
  let creating = false;
  /**
   * The pod made in this page. From then on "Create it" only signs in: register.ts
   * forgets the account once it is whole, so another create would make a SECOND
   * account, which CSS 7.2 can never delete.
   */
  let made: NewAccount | null = null;
  /** Signing in to the pod is under way: a second press must not start a second redirect. */
  let signingIn = false;
  /** "Pod ready" is said once: the first draw after the return, until the coordinator goes anywhere else. */
  let podReady: PodMade | null = opts.podReady ?? null;
  /** "Make another one" was chosen over signing in to the pod this tab already made. */
  let makeAnother = false;
  /** Where "Put it on the map" is (Story 14.4); a step in flight holds the screen still, like a create. */
  const pubUi = publishWords(tree.tiles.find((t) => t.act === "threshold"));
  let publish: PublishState = opts.published
    ? { ...IDLE, file: "done", pub: "done", map: "done", fileUrl: opts.published.fileUrl, onMap: opts.published.onMap }
    : opts.onPod
      ? {
          ...IDLE, file: "done", fileLine: pubUi("uiStepFileThere"), fileUrl: opts.onPod.fileUrl,
          ...(opts.onPod.open ? { pub: "done" as const, pubLine: pubUi("uiStepPublicAlready") } : {}),
        }
      : { ...IDLE };
  /**
   * The draft as the file step last saw it on the pod. A done file step is skipped on the next press only while
   * the draft still says this: an edit made since is written, never left behind by a resume.
   */
  let fileSaw: string | null = opts.published || opts.onPod ? draftKey(opts.draft) : null;
  let publishing = false;
  /** Tile C's hours (14.6); a save in flight holds the screen still, like a publish. */
  let hours: HoursState = hoursIdle(opts.draft.hours, opts.spaceText ?? null, opts.published?.onMap ?? null);
  let savingHours = false;
  /** Tile C's logo (S6); one upload at a time, and tiles wait for it. */
  let logo: LogoState = logoIdle();
  let savingLogo = false;
  /** Tile C's address (S5); one move at a time, and tiles wait for it. */
  let move: MoveState = moveIdle(opts.draft.street, opts.draft.city);
  let moving = false;
  const workbench = opts.mode === "workbench";
  /**
   * The tool (S4) replaces the first visit's hours, logo and address panels when the hours are already in the file
   * as the page opens. Its box outlives redraws (typing is kept), and is put back where the step draws it.
   */
  const toolOpen = !!opts.profileTool && !!opts.draft.hours?.trim();
  let toolBox: HTMLElement | null = null;
  let tool: ToolHandle | null = null;
  /** The welcome tile's box (#69), like the tool's: mounted once, put back where the step draws it. */
  let welcomeBox: HTMLElement | null = null;
  let welcome: WelcomeHandle | null = null;
  /** The networks tile's box: the same. */
  let networksBox: HTMLElement | null = null;
  let networks: NetworksHandle | null = null;
  // Everything that outlives the markup (root and media-query listeners,
  // observers) is undone by destroy(), so a redraw never stacks a second set.
  const life = new AbortController();
  const observers: ResizeObserver[] = [];
  const completable = completableIds(tree);
  /** Tile A's words, from the tree (14.2 AC8): one reader for the page, so a missing line warns once. */
  let words = describeWords(tree.tiles.find((t) => t.act === "describe"));

  root.innerHTML = `
    <div class="wb-page">
      <h1 class="visually-hidden" data-view-title tabindex="-1">Maps of Making home</h1>
      <header class="wb-header">
        <div class="wb-mark">
          <a class="logo app-mark" href="https://mapsofmaking.org/">maps of making</a>
          <span class="app">home</span>
        </div>
        <div class="wb-who"><solid-account class="wb-account"></solid-account></div>
      </header>
      <main class="wb-grid">
        <section class="wb-panel wb-row-panel" id="row" hidden></section>
        <section class="wb-panel wb-hex-panel" id="full" aria-labelledby="hex-title">
          <div class="wb-panel-head">
            <h2 id="hex-title">What you can do</h2>
            <span class="tally" id="tally"></span>
            <button type="button" class="btn wb-fold" id="fold" aria-expanded="true">Fold</button>
          </div>
          <div class="wb-panel-body wb-hex-body">
            ${LEGEND}
            <div class="hx-stage" id="hexes"></div>
            <div id="words"></div>
          </div>
        </section>
        <section class="wb-panel wb-step-panel" aria-label="Step">
          <div class="wb-panel-body" id="step"></div>
        </section>
      </main>
    </div>`;

  const page = root.querySelector<HTMLElement>(".wb-page")!;
  const row = root.querySelector<HTMLElement>("#row")!;
  const full = root.querySelector<HTMLElement>("#full")!;
  const hexes = root.querySelector<HTMLElement>("#hexes")!;
  const step = root.querySelector<HTMLElement>("#step")!;
  const tallyEl = root.querySelector<HTMLElement>("#tally")!;
  const wordsEl = root.querySelector<HTMLElement>("#words")!;
  /** The word whose tip a tap pinned open. */
  let openWord: string | null = null;
  let met = metWords(tree, opts.done);

  const drawWords = () => {
    wordsEl.innerHTML = renderWords(tree, doneNow(), openWord);
  };

  const wide = matchMedia(WIDE);
  const folded = () => opts.fold.folded ?? !wide.matches;

  /** Folded: the row above the step. Unfolded: the full view, 50/50 or stacked. */
  const layout = () => {
    const isFolded = folded();
    page.classList.toggle("is-folded", isFolded);
    row.hidden = !isFolded;
    full.hidden = isFolded;
    alignTips(row);
    fit(hexes);
  };

  /** The toggle: the coordinator's choice, kept by the shell. Focus follows to the other control. */
  const setFolded = (value: boolean) => {
    opts.fold.folded = value;
    layout();
    opts.onFold?.(value);
    // Folded, the way back is whichever bar the width shows (hexrow.ts: toolbar or phone strip).
    const back = [...root.querySelectorAll<HTMLElement>("[data-unfold]")].find((b) => b.getClientRects().length);
    (value ? (back ?? root.querySelector<HTMLElement>("#unfold")) : root.querySelector<HTMLElement>("#fold"))?.focus();
  };

  const draw = () => {
    const kinded = forKind(base, opts.draft.kind);
    if (kinded !== tree) {
      tree = kinded;
      words = describeWords(tree.tiles.find((t) => t.act === "describe"));
    }
    // Signed in, a card drawn in this tab opens tile B (the way to put it on the pod) until S4 reads tile A's done
    // from the pod itself. Nothing is added to opts.done: the pod's own record stays untouched.
    const states = tileStates(tree.tiles, doneNow(), completable);
    const { cleared, open } = tally(states);
    tallyEl.innerHTML = `Cleared <b>${cleared}</b> · Open <b>${open}</b>`;
    // A tile this kind's tree doesn't have (the kind changed on tile A) is no selection either.
    if (!selected || !states.has(selected) || states.get(selected) === "fog") {
      // An open tile, else the first one reached, never a fog tile ("Still to discover" reads as a dead page).
      selected = (
        tree.tiles.find((t) => states.get(t.id) === "open") ??
        tree.tiles.find((t) => states.get(t.id) !== "fog") ??
        tree.tiles[0]
      ).id;
    }
    hexes.innerHTML = renderHexView(tree.tiles, states, selected);
    row.innerHTML = renderHexRow(tree.tiles, states, selected);
    if (!row.hidden) alignTips(row);
    // A word unlocks right after its tile (AC5): say so once, politely.
    const nowMet = metWords(tree, doneNow());
    const fresh = tree.words.filter((w) => nowMet.has(w.id) && !met.has(w.id));
    met = nowMet;
    if (fresh.length) announce(`New word: ${fresh.map((w) => w.label).join(", ")}. It's under What you can do.`);
    drawWords();
    fit(hexes);
    const tile = tree.tiles.find((t) => t.id === selected)!;
    // Tile B's form fields follow the description until the coordinator types their own (no second copy that drifts).
    pod ??= { name: "", email: "", nameTouched: false, emailTouched: false, held: null, made: false };
    if (!pod.nameTouched) pod.name = suggestPodName(opts.draft.name);
    if (!pod.emailTouched) pod.email = (opts.draft.email ?? "").trim();
    // What the half-built account holds, and whether the pod exists, survive a redraw: they are the server's facts, not typing.
    pod.held = pendingEmail(DEFAULT_IDENTIFIER);
    pod.made = made !== null;
    clearTimeout(podTimer);
    // Published in this tab: tile C's card is the one the map gave back then.
    // A name refused by the map is tried again once the space is changed: the button comes back, no reload (#82).
    if (publish.map === "failed" && nameTaken(publish) && fileSaw !== draftKey(opts.draft)) publish = { ...IDLE };
    if (!hours.onMap && publish.onMap) hours = { ...hours, onMap: publish.onMap };
    step.innerHTML = renderStep(tile, { tiles: tree.tiles, states, draft: opts.draft, editing, carded, words, offers, door, selfDone, selfFailed, pod, podReady: podReady?.pod ?? null, prior: opts.priorPod ?? null, makeAnother, publish: opts.publishSpace ? publish : null, hours: opts.saveHours ? hours : null, tool: toolOpen, logo: opts.uploadLogo && opts.draft.hours?.trim() ? logo : null, move: opts.moveSpace && opts.draft.hours?.trim() && opts.draft.kind !== "network" ? move : null, welcome: !!opts.welcome, networks: !!opts.networks && opts.draft.kind !== "network", importUrl: workbench ? null : importUrl });
    step.scrollTop = 0;
    if (tile.act === "hours" && toolOpen) placeTool(tile);
    if (tile.act === "welcome") placeWelcome(tile);
    if (tile.act === "network") placeNetworks(tile);
    if (tile.act === "threshold" && !offersAsked) askOffers();
    // The suggested address is checked as soon as the form opens (AC2): a bad one shows before the passphrase is reached.
    const podForm = step.querySelector<HTMLFormElement>("#f-pod");
    if (podForm && pod.name) checkName(podForm, thresholdWords(tile));
    // Tile C's file scrolls inside its frame: the changed line is brought into view, a third from the top.
    const file = step.querySelector<HTMLElement>("pre.wb-file");
    const chg = file?.querySelector<HTMLElement>(".chg");
    if (file && chg) file.scrollTop += chg.getBoundingClientRect().top - file.getBoundingClientRect().top - file.clientHeight / 3;
    // A card with a pin gets its small map, loaded on demand (S6, #16).
    void mountMiniMaps(step);
  };

  /** The tool's box goes where the step left its mount point; the tool is mounted the first time tile C is drawn. */
  const placeTool = (tile: Tile) => {
    const mount = step.querySelector<HTMLElement>("#tool-mount");
    if (!mount || !opts.profileTool) return;
    if (!toolBox) {
      toolBox = document.createElement("div");
      toolBox.className = "wb-tool-box";
      const { load, save } = opts.profileTool;
      tool = mountTool(toolBox, {
        def: tree.profile,
        sections: tree.profile.sections,
        tile,
        working: words.ui("uiPinWorking"),
        load,
        save,
        find: opts.findPlace,
        mapRead: opts.mapRead,
        uploadLogo: opts.uploadLogo,
        onSaved: (result) => keepDraft(result.profile),
        onLogo: (url) => (opts.draft.logo = url),
      });
    }
    mount.replaceWith(toolBox);
  };

  /** The welcome tile's box goes where the step left its mount point; mounted (and the pod read) the first time. */
  const placeWelcome = (tile: Tile) => {
    const mount = step.querySelector<HTMLElement>("#welcome-mount");
    if (!mount || !opts.welcome) return;
    if (!welcomeBox) {
      welcomeBox = document.createElement("div");
      welcomeBox.className = "wb-welcome-box";
      welcome = mountWelcome(welcomeBox, {
        tile,
        name: opts.draft.name ?? "",
        load: opts.welcome.load,
        members: opts.welcome.members,
        // The pod says done: the hexes say so in this tab too, as the next sign-in reads it from the pod.
        onDone: () => {
          if (doneNow().has(tile.id)) return;
          doneHere.add(tile.id);
          draw();
        },
      });
    }
    mount.replaceWith(welcomeBox);
  };

  const placeNetworks = (tile: Tile) => {
    const mount = step.querySelector<HTMLElement>("#networks-mount");
    if (!mount || !opts.networks) return;
    if (!networksBox) {
      networksBox = document.createElement("div");
      networksBox.className = "wb-welcome-box";
      networks = mountNetworks(networksBox, {
        tile,
        space: () => opts.draft.name ?? "",
        ...opts.networks,
        // The hexes say it at once, as the next sign-in reads it from the pod. Not redrawn here: the box is in use.
        onChange: (list) => {
          if (list.length) opts.draft.memberOf = list;
          else delete opts.draft.memberOf;
          if (list.length) doneHere.add(tile.id);
          else {
            doneHere.delete(tile.id);
            opts.done.delete(tile.id);
          }
          draw();
        },
      });
    }
    mount.replaceWith(networksBox);
  };

  /** The draft follows what the file now says, so the other tiles' previews don't show an older space. */
  const keepDraft = (profile: Profile) => {
    const text = (key: string) => profile.values.get(key)?.text || undefined;
    Object.assign(opts.draft, { name: text("name"), description: text("description"), website: text("website"), logo: text("logo"), hours: text("hours") });
    if (profile.place) {
      const p = profile.place;
      Object.assign(opts.draft, {
        street: p.street || undefined, postcode: p.postcode || undefined, city: p.city, country: p.country, lat: String(p.lat), lon: String(p.lon),
      });
    }
  };

  /** Asks the pod server once the first time tile B opens (and again on "Try again"); the answer redraws it. */
  const askOffers = () => {
    offersAsked = true;
    offers = null;
    void (opts.readOffers ?? readOffers)().then((answer) => {
      if (life.signal.aborted) return;
      offers = answer;
      // Only if the coordinator is still looking at tile B, and not while a create is in flight (its form must stay).
      if (!creating && !publishing && tree.tiles.find((t) => t.id === selected)?.act === "threshold") {
        const had = document.activeElement?.getAttribute("data-door");
        draw();
        if (had) step.querySelector<HTMLElement>(`[data-door="${had}"]`)?.focus();
      }
    });
  };

  const select = (id: string) => {
    // A create is in flight: a redraw now would drop its answer (the form is replaced). Tiles wait for it.
    if (creating || publishing || savingHours || savingLogo || moving) return;
    podReady = null;
    selected = id;
    editing = false;
    draw();
  };

  layout();
  draw();
  observers.push(new ResizeObserver(() => fit(hexes)), new ResizeObserver(() => alignTips(row)));
  observers[0].observe(hexes);
  observers[1].observe(row);
  // Only an unset fold follows the width; a chosen one stays chosen.
  wide.addEventListener("change", layout, { signal: life.signal });

  hexes.addEventListener("click", (event) => {
    const button = (event.target as Element).closest<HTMLButtonElement>("button[data-tile]");
    if (!button || button.dataset.tile === selected) return;
    select(button.dataset.tile!);
    // The hexes were redrawn: keep the keyboard where it was.
    hexes.querySelector<HTMLButtonElement>(`button[data-tile="${CSS.escape(selected!)}"]`)?.focus();
  });

  row.addEventListener("click", (event) => {
    const target = (event.target as Element).closest<HTMLButtonElement>("button");
    if (!target) return;
    if (target.hasAttribute("data-unfold")) {
      setFolded(false);
      return;
    }
    if (target.dataset.tile && target.dataset.tile !== selected) {
      select(target.dataset.tile);
      row.querySelector<HTMLButtonElement>(`button[data-tile="${CSS.escape(selected!)}"]`)?.focus();
    }
  });
  root.querySelector("#fold")!.addEventListener("click", () => setFolded(true));
  // A logo the map holds that fails to load shows the map's placeholder (popup.ts).
  swapBrokenLogos(step);

  step.addEventListener("submit", (event) => {
    const form = event.target as HTMLFormElement;
    if (form.id === "f-pod") {
      // Never the browser's own submit: it would put the passphrase in the URL (podform.ts).
      event.preventDefault();
      if (creating) return;
      const ui = thresholdWords(tree.tiles.find((t) => t.act === "threshold"));
      if (made) {
        void signInNow(form, ui, made);
        return;
      }
      sayStatus(form, "");
      const bad = checkPodForm(form, ui);
      if (bad) {
        bad.focus();
        return;
      }
      void create(form, ui);
      return;
    }
    if (form.id === "f-hours") {
      event.preventDefault();
      void runHours(form);
      return;
    }
    if (form.id === "f-move") {
      event.preventDefault();
      const field = (name: string) => form.querySelector<HTMLInputElement>(`[name="${name}"]`)?.value ?? "";
      void runMove(field("street"), field("city"));
      return;
    }
    if (form.id === "f-logo") {
      event.preventDefault();
      void runLogo({ typed: form.querySelector<HTMLInputElement>("#f-logo-url")?.value ?? "" });
      return;
    }
    if (form.id !== "f-describe") return;
    event.preventDefault();
    const empty = missing(form);
    if (empty) {
      empty.focus();
      return;
    }
    // Enter in the last field submits without leaving it: tidy every field first.
    for (const el of [...form.elements]) describeNormalise(form, el, words);
    readDescribeForm(form, opts.draft);
    if (workbench) {
      // Done is read from the pod, never carried here (AC4); tile A is not connected to the pod until 14.2.
      // Done is the pod's to say (AC4), so the card is only shown, never marked done.
      carded = true;
      editing = false;
      draw();
      (step.querySelector<HTMLElement>('[data-go="keep"]') ?? step.querySelector<HTMLElement>(".wb-step-title"))?.focus();
      return;
    }
    opts.done.add("describe");
    editing = false;
    draw();
    // The card's one way on (Nicolas, 14.2 S2): focus lands on "Publish it", the title when there is none.
    (step.querySelector<HTMLElement>('[data-go="keep"]') ?? step.querySelector<HTMLElement>(".wb-step-title"))?.focus();
  });

  /**
   * "Read it" (#73): the map reads the file, the draft becomes what it holds (it replaces what was typed: the line
   * is offered only when nothing is, or by `?from=`), and the form is drawn again from it, with what the file held
   * and the form can't named under the kind. Nothing is written anywhere; the coordinator goes through every beat.
   */
  let importing = false;
  const runImport = async (form: HTMLFormElement): Promise<void> => {
    const box = form.querySelector<HTMLInputElement>("#f-import");
    const status = () => step.querySelector<HTMLElement>("#import-status");
    if (!box || importing || workbench) return;
    const url = normalizeUrl(box.value);
    if (!url) {
      box.focus();
      return;
    }
    box.value = url;
    importUrl = url;
    importing = true;
    const stop = meterInto((text) => {
      const el = status();
      if (el) el.textContent = text;
    }, words.ui("uiImportReading"));
    let out: ReadOutcome;
    try {
      out = await (opts.readFile ?? readSpaceFile)(url);
    } finally {
      stop();
      importing = false;
    }
    if (!form.isConnected) return; // the page moved on meanwhile
    if ("problem" in out) {
      const el = status();
      const line =
        out.problem === "unread" ? words.ui("uiImportNotRead", { error: out.error })
        : words.ui(out.problem === "rate" ? "uiImportRate" : "uiImportUnavailable");
      if (el) el.textContent = line;
      box.focus();
      return;
    }
    // Something typed here (before, or while the file was read): asked first, never replaced unseen.
    if (Object.keys(opts.draft).length) {
      pendingImport = out.draft;
      const el = status();
      if (el) el.textContent = "";
      const ask = step.querySelector<HTMLElement>("#import-confirm");
      if (ask) ask.hidden = false;
      step.querySelector<HTMLElement>("#import-replace")?.focus();
      return;
    }
    applyImport(out.draft);
  };
  /** The import line's place, shown for what the map answered: the line itself (a file's address) is not part of it. */
  const mapLine = (text: string): void => {
    const line = step.querySelector<HTMLElement>("#import");
    const status = step.querySelector<HTMLElement>("#import-status");
    if (!line || !status) return;
    line.hidden = false;
    status.textContent = text;
  };
  /** `?space=<id>`: the same path as a file's, from the map's record. */
  const runFromMap = async (id: string): Promise<void> => {
    importing = true;
    const stop = meterInto(mapLine, words.ui("uiMapReading"));
    let out: MapReadOutcome;
    try {
      out = await (opts.readMap ?? readMapSpace)(id);
    } finally {
      stop();
      importing = false;
    }
    if (!step.querySelector("#f-describe")) return; // the page moved on meanwhile
    if ("problem" in out) {
      mapLine(words.ui(out.problem === "not-listed" ? "uiMapNotListed" : "uiImportUnavailable"));
      return;
    }
    if (!Object.keys(opts.draft).length) {
      applyImport(out.draft);
      return;
    }
    pendingImport = out.draft;
    mapLine("");
    const open = step.querySelector<HTMLElement>("#import-open");
    if (open) open.hidden = true;
    step.querySelector<HTMLElement>("#import-confirm-q")!.textContent = words.ui("uiMapReplaceAsk");
    step.querySelector<HTMLElement>("#import-confirm")!.hidden = false;
    step.querySelector<HTMLElement>("#import-replace")!.focus();
  };
  /** A file read and not yet applied, waiting for "Replace it". */
  let pendingImport: Draft | null = null;
  const applyImport = (next: Draft): void => {
    pendingImport = null;
    for (const k of Object.keys(opts.draft)) delete (opts.draft as Record<string, unknown>)[k];
    Object.assign(opts.draft, next);
    opts.onDraft?.(opts.draft);
    // Read: the line goes (the form now holds the file; Start over brings it back).
    importUrl = "";
    draw();
    const fromMap = next.filledFrom === "map";
    const done = words.ui(fromMap ? "uiMapDone" : "uiImportDone");
    const el = step.querySelector<HTMLElement>("#import-status");
    if (el) el.textContent = done;
    if (fromMap) {
      // Seen, not only announced: the name is what makes it the same space on the map.
      mapLine(done);
      step.querySelector<HTMLElement>("#import-open")!.hidden = true;
    }
    step.querySelector<HTMLInputElement>("#f-name")?.focus();
    announce(done);
  };

  // Tile A's keyboard flow (14.2 AC4); the form is redrawn with the step, so listen here.
  const describeForm = (event: Event) => (event.target as Element).closest<HTMLFormElement>("#f-describe");
  /** What the form holds now goes to the draft, and the shell keeps it (AC7). Never in the workbench: tile A isn't on the pod yet. */
  const keep = (form: HTMLFormElement) => {
    // A geocoder answer can land after the form was cleared or redrawn: a detached form is old news.
    if (workbench || !form.isConnected) return;
    readDescribeForm(form, opts.draft);
    opts.onDraft?.(opts.draft);
  };
  const located = (form: HTMLFormElement) => () => {
    syncCta(form);
    keep(form);
  };
  // A draft with a town and no pin (forwarded from genjson, 14.8; or left before the answer came) asks now.
  const resumed = step.querySelector<HTMLFormElement>("#f-describe");
  const resumedWhere = (form: HTMLFormElement) =>
    kindOf(form) === "network" ? !!form.querySelector<HTMLInputElement>("#f-area")?.value.trim() : !!form.querySelector<HTMLInputElement>("#f-city")?.value.trim();
  if (resumed && !workbench && resumedWhere(resumed) && !pinned(resumed)) {
    void locate(resumed, words, located(resumed));
  }
  // Opened with `?from=<url>` and nothing typed in this browser: read it now (what was typed here is newer).
  if (resumed && !workbench && opts.importFrom && !Object.keys(opts.draft).length) void runImport(resumed);
  else if (resumed && !workbench && opts.fromMap && !opts.importFrom) void runFromMap(opts.fromMap);
  step.addEventListener("keydown", (event) => {
    const form = describeForm(event);
    if (!form) return;
    // Enter in the import box reads the file; it never submits the form.
    if (event.key === "Enter" && (event.target as HTMLInputElement).name === "importUrl") {
      event.preventDefault();
      void runImport(form);
      return;
    }
    describeKeydown(form, event);
    // Enter in a network's area box asks at once, and again after the geocoder was busy or away; the same
    // text already asked, or offered, is not asked twice (where.ts).
    const target = event.target as HTMLInputElement;
    if (event.key === "Enter" && target.name === "areaSearch") {
      void locate(form, words, located(form), true);
    }
  });
  // Leaving street or city asks the geocoder (where.ts); typing in them drops the old pin.
  const where = new Set(["street", "city", "country"]);
  step.addEventListener("focusout", (event) => {
    const form = describeForm(event);
    if (!form) return;
    describeCommit(form, event.target);
    if (describeNormalise(form, event.target, words)) keep(form);
    const name = (event.target as HTMLInputElement).name;
    if (where.has(name)) void locate(form, words, located(form));
  });
  step.addEventListener("input", (event) => {
    const form = describeForm(event);
    if (!form) return;
    const target = event.target as HTMLInputElement;
    // A network's area, typed: the pick and its pin go, and the geocoder is asked once the typing pauses.
    if (target.name === "areaSearch") {
      unpin(form);
      void locate(form, words, located(form));
    }
    if (target.name === "country") target.value = target.value.toUpperCase();
    if (target.name === "street" || target.name === "city") unpin(form);
    if (target.name === "lat" || target.name === "lon") pinByHand(form, words);
    describeEdited(form, target);
    syncCta(form);
    keep(form);
  });

  step.addEventListener("click", (event) => {
    const target = (event.target as Element).closest<HTMLElement>("button");
    if (!target) return;
    if (target.id === "logo-pick") {
      step.querySelector<HTMLInputElement>("#logo-file")?.click();
      return;
    }
    if (target.id === "hours-map-again") {
      void readByMap();
      return;
    }
    if (target.id === "hours-back") {
      // Back to the tiles (C3): tile C stays the shortcut for the next change, opening on the field again.
      hours = hoursIdle(hours.saved ?? opts.draft.hours, hours.file, hours.onMap);
      const states = tileStates(tree.tiles, doneNow(), completable);
      const next = tree.tiles.find((t) => t.act !== "hours" && states.get(t.id) === "open");
      if (next) select(next.id);
      else draw();
      step.querySelector<HTMLElement>(".wb-step-title")?.focus();
      return;
    }
    if (target.dataset.areaTyped) {
      // The text as typed, picked (2026-11-23): the area is its name alone, no pin.
      const form = step.querySelector<HTMLFormElement>("#f-describe");
      if (!form) return;
      pickAreaAsTyped(form, target, words);
      areaPicked(form);
      syncCta(form);
      keep(form);
      return;
    }
    if (target.dataset.areaCode) {
      // An area offered, picked: the area, its pin and the pin line in one go, from the offer.
      const form = step.querySelector<HTMLFormElement>("#f-describe");
      if (!form) return;
      pickArea(form, target, words);
      areaPicked(form);
      syncCta(form);
      keep(form);
      return;
    }
    if (target.dataset.kind) {
      // A space or a network: picked in place, nothing redrawn, so what is typed stays where it is.
      const form = step.querySelector<HTMLFormElement>("#f-describe");
      if (!form || !setKind(form, target.dataset.kind === "network" ? "network" : "space")) return;
      unpin(form);
      syncCta(form);
      keep(form);
      void locate(form, words, located(form));
      return;
    }
    if (target.id === "import-open") {
      const row = step.querySelector<HTMLElement>("#import-row");
      if (!row) return;
      row.hidden = false;
      target.hidden = true;
      target.setAttribute("aria-expanded", "true");
      step.querySelector<HTMLInputElement>("#f-import")?.focus();
      return;
    }
    if (target.id === "import-replace" || target.id === "import-keep") {
      const next = pendingImport;
      pendingImport = null;
      const ask = step.querySelector<HTMLElement>("#import-confirm");
      if (ask) ask.hidden = true;
      if (target.id === "import-replace" && next) applyImport(next);
      else if (next?.filledFrom === "map") {
        step.querySelector<HTMLElement>("#import")!.hidden = true;
        step.querySelector<HTMLInputElement>("#f-name")?.focus();
      } else step.querySelector<HTMLInputElement>("#f-import")?.focus();
      return;
    }
    if (target.id === "from-file-drop") {
      // What tile A has no field for leaves the draft, so it can't reach the file unseen.
      for (const k of ["memberOf", "sdgs", "knowsAbout", "hours", "contacts"] as const) delete opts.draft[k];
      opts.onDraft?.(opts.draft);
      draw();
      step.querySelector<HTMLInputElement>("#f-name")?.focus();
      return;
    }
    if (target.id === "import-go") {
      const form = step.querySelector<HTMLFormElement>("#f-describe");
      if (form) void runImport(form);
      return;
    }
    if (target.id === "example") {
      const form = step.querySelector<HTMLFormElement>("#f-describe")!;
      fillExample(form, words);
      unpin(form);
      keep(form);
      void locate(form, words, located(form));
    } else if (target.id === "more") {
      const form = step.querySelector<HTMLFormElement>("#f-describe")!;
      showMore(form, true);
      // The fold's button goes away with it: focus goes to what it opened.
      form.querySelector<HTMLInputElement>("#f-description")?.focus();
    } else if (target.id === "start-over" || target.id === "clear-no") {
      askStartOver(step.querySelector<HTMLFormElement>("#f-describe")!, target.id === "start-over");
    } else if (target.id === "clear-yes") {
      for (const k of Object.keys(opts.draft)) delete (opts.draft as Record<string, unknown>)[k];
      importUrl = "";
      opts.onDraft?.(opts.draft);
      // Signed out, a card with nothing behind it isn't done either.
      if (!workbench) opts.done.delete("describe");
      editing = false;
      carded = false;
      draw();
      step.querySelector<HTMLInputElement>("#f-name")?.focus();
      announce(words.ui("uiCleared"));
    } else if (target.id === "fix") {
      editing = true;
      draw();
      step.querySelector<HTMLInputElement>("#f-name")?.focus();
    } else if (target.id === "publish-go") {
      void runPublish();
    } else if (target.id === "move-check" && publish.moveFrom) {
      void runPublish(publish.moveFrom);
    } else if (target.id === "move-download" && publish.moveFrom) {
      void downloadMoved(publish.moveFrom, publish.fileUrl);
    } else if (target.id === "copy-address" || target.id === "copy-moved") {
      const said = step.querySelector<HTMLElement>(target.id === "copy-moved" ? "#move-status" : "#copy-status");
      const ui = publishWords(tree.tiles.find((t) => t.act === "threshold"));
      // The address is on screen as text either way: a refused clipboard costs the shortcut, not the address.
      void navigator.clipboard
        ?.writeText(target.dataset.copy ?? "")
        .then(() => { if (said) said.textContent = ui("uiCopied"); })
        .catch(() => {});
    } else if (target.id === "prior-signin" && opts.priorPod) {
      void signInNow(step as unknown as HTMLFormElement, thresholdWords(tree.tiles.find((t) => t.act === "threshold")), opts.priorPod);
    } else if (target.id === "prior-another") {
      makeAnother = true;
      draw();
      step.querySelector<HTMLInputElement>("#p-name")?.focus();
    } else if (target.id === "pod-show") {
      togglePassphrase(step.querySelector<HTMLFormElement>("#f-pod")!, thresholdWords(tree.tiles.find((t) => t.act === "threshold")));
    } else if (target.id === "self-download") {
      try {
        const { filename, json } = selfHostFile(opts.draft);
        const url = URL.createObjectURL(new Blob([json], { type: "application/json" }));
        const link = document.createElement("a");
        link.href = url;
        link.download = filename;
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        selfDone = true;
        selfFailed = false;
      } catch (e) {
        if (!(e instanceof SpaceFileError)) throw e;
        selfFailed = true;
      }
      draw();
      step.querySelector<HTMLElement>("#self-download")?.focus();
      const said = step.querySelector<HTMLElement>(selfFailed ? "#self-failed" : "#reply .bernard-voice");
      if (said) announce(said.textContent?.replace(/\s+/g, " ").trim() ?? "");
    } else if (target.dataset.door || target.id === "not-now" || target.id === "doors-again" || target.id === "offers-retry" || target.id === "pod-other") {
      if (target.id === "offers-retry") {
        askOffers();
        draw();
        step.querySelector<HTMLElement>("#offers-retry, [data-door]")?.focus();
        return;
      }
      selfDone = false;
      selfFailed = false;
      door =
        target.id === "not-now" ? "notnow" : target.id === "doors-again" ? null : target.id === "pod-other" ? "self" : (target.dataset.door as Door);
      draw();
      // The form opened: the keyboard goes to its first field.
      if (showsPodForm({ offers, door })) {
        step.querySelector<HTMLInputElement>("#p-name")?.focus();
        return;
      }
      // Keyboard stays on what was pressed (or on what replaced it); the reply is said once, politely.
      step
        .querySelector<HTMLElement>(door ? `[data-door="${door}"], #doors-again` : "[data-door]")
        ?.focus();
      const reply = step.querySelector<HTMLElement>("#reply");
      if (reply) announce(reply.textContent?.replace(/\s+/g, " ").trim() ?? "");
    } else if (target.dataset.go) {
      select(target.dataset.go);
      step.querySelector<HTMLElement>(".wb-step-title")?.focus();
    }
  });

  /**
   * "Create it" (14.3 AC3): the account, its passphrase login, the pod, and the
   * account-API login, through lib/register.ts. The passphrase goes from its
   * input to that one call and is not kept. Every answer is said in place (AC5).
   */
  const create = async (form: HTMLFormElement, ui: ReturnType<typeof thresholdWords>) => {
    const field = (name: string) => (form.elements.namedItem(name) as HTMLInputElement).value;
    creating = true;
    setCreating(form, ui, true);
    try {
      made = await (opts.createAccount ?? ((i: SignUp) => createAccount(DEFAULT_IDENTIFIER, i)))({
        name: field("name").trim(),
        email: field("email").trim(),
        password: field("pass"),
      });
      if (!form.isConnected) return;
      setCreating(form, ui, false);
      // The passphrase is spent: out of the page before it leaves, so a Back from the provider can't bring it back.
      for (const name of ["pass", "pass2"]) (form.elements.namedItem(name) as HTMLInputElement).value = "";
      hidePassphrase(form, ui);
      markPodMade({ webId: made.webId, pod: made.pod });
      form.querySelector<HTMLButtonElement>('button[type="submit"]')!.textContent = ui("uiSignIn");
      sayStatus(form, ui("uiPodCreated", { address: made.pod }));
      announce(ui("uiPodCreated", { address: made.pod }));
      await signInNow(form, ui, made);
    } catch (err) {
      if (!form.isConnected) return;
      setCreating(form, ui, false);
      const error = err instanceof AccountError ? err : new AccountError("provider", String(err), false);
      // The account may already hold the email: from now on only the address can change.
      const held = pendingEmail(DEFAULT_IDENTIFIER);
      if (held) {
        holdEmail(form, ui, held);
        if (pod) pod.email = held;
      }
      const target = showAccountError(form, ui, error, opts.draft.city);
      target.focus();
    } finally {
      creating = false;
    }
  };

  /**
   * "Put it on the map" (14.4). The panel is redrawn in place, never the screen, so nothing moves under the
   * coordinator while a step runs; one press at a time. Each failure is said with its one way forward (AC5).
   */
  /**
   * The old file with `mom.movedTo` written in, as a download (#87). Read from the browser: a file the browser may
   * not read (no CORS) or that isn't JSON is said once, and the line above is added by hand.
   */
  const downloadMoved = async (from: string, to: string) => {
    const ui = publishWords(tree.tiles.find((t) => t.act === "threshold"));
    const said = () => step.querySelector<HTMLElement>("#move-status");
    try {
      const res = await fetch(from, { cache: "no-store", headers: { Accept: "application/json" } });
      if (!res.ok) throw new Error(String(res.status));
      const json = withMovedTo(await res.text(), to);
      const url = URL.createObjectURL(new Blob([json], { type: "application/json" }));
      const link = document.createElement("a");
      link.href = url;
      link.download = fileNameOf(from);
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 0);
      const el = said();
      if (el) el.textContent = "";
    } catch {
      const el = said();
      if (el) el.textContent = ui("uiMapMoveNoDownload");
    }
  };

  const runPublish = async (replaces?: string) => {
    const tile = tree.tiles.find((t) => t.act === "threshold")!;
    const ui = publishWords(tile);
    const paint = (focus = false) => {
      const box = step.querySelector<HTMLElement>("#publish");
      if (!box) return;
      box.innerHTML = renderPublishPanel(tile, publish);
      // Bernard's line sits outside the box: once the file is written, "nothing is in it yet" stops being true (#82).
      const lead = publishLead(tile, publish, undefined);
      const voice = step.querySelector<HTMLElement>(".bernard-voice");
      if (lead && voice) voice.textContent = `— ${lead}`;
      const finished = publish.file === "done" && publish.pub === "done";
      if (focus) box.querySelector<HTMLElement>(finished ? "#publish-review, #publish-status" : "#publish-go")?.focus();
    };
    // All the steps or none: a panel that could end early would claim what didn't happen.
    if (publishing || !opts.publishSpace || !opts.makePublic || !opts.putOnMap) return;
    const { publishSpace, makePublic, putOnMap } = opts;
    publishing = true;
    // Each failure is said in the words of the step that failed (AC5).
    const say = (e: PublishError, stepName: "file" | "pub" | "map") => {
      const missing = e.missing.map((m) => ui(({ name: "uiMissingName", town: "uiMissingTown", country: "uiMissingCountry", pin: "uiMissingPin", area: "uiMissingArea" } as const)[m]));
      const status = String(e.status ?? "no status");
      // The map's own failures: its silence is not the pod's.
      if (stepName === "map") {
        // name_taken with the old address (#87): the move, from that file; without it, the quiet line as before.
        if (e.code === "map-name-taken" && e.moveFrom) return ui(e.review === "pending" ? "uiMapReviewSkip" : "uiMapMoveFrom", { address: e.moveFrom });
        if (e.code === "map-move-unproven") return ui("uiMapMoveNotYet", { address: e.moveFrom ?? "" });
        return ui(e.code === "map-name-taken" ? "uiMapNameTaken" : e.code === "map-refused" ? "uiMapRefused" : "uiMapDown");
      }
      switch (e.code) {
        case "incomplete": return ui("uiPublishIncomplete", { missing: missing.join(", ") });
        case "expired": return ui("uiPublishExpired");
        case "unreachable": return ui("uiPublishUnreachable");
        case "unreadable": return ui("uiPublishUnreadable");
        case "rules-unknown": return ui("uiPublicUnknown");
        case "rules-wider": return ui("uiPublicWider");
        case "no-control": return ui("uiPublicNoControl");
        case "conflict": return ui("uiPublicConflict");
        case "gone": return ui("uiPublicGone");
        case "no-wac": return ui("uiPublicNoWac");
        // Already public and still unreadable: pressing again won't help, so the line doesn't say to.
        case "not-public": return ui(e.rulesWere === "already-public" ? "uiPublicBlocked" : "uiPublicNotPublic", { status });
        default: return ui("uiPublishRefused", { status });
      }
    };
    const asError = (err: unknown) => (err instanceof PublishError ? err : new PublishError("refused", String(err)));
    let arrived = false;
    try {
      // A retry resumes from the step that failed (AC5): what is done is not done again, except that a
      // file the public step found gone is written anew.
      const fileOk =
        publish.file === "done" &&
        fileSaw === draftKey(opts.draft) &&
        !(publish.pub === "failed" && publish.failedCode === "gone");
      const pubOk = fileOk && publish.pub === "done";
      if (!fileOk) {
        publish = { ...IDLE, file: "working" };
        paint();
        let result: FileResult;
        try {
          result = await publishSpace(opts.draft);
        } catch (err) {
          publish = { ...publish, file: "failed", message: say(asError(err), "file") };
          return;
        }
        const address = result.url;
        const fileLine =
          result.status === "written"
            ? ui("uiStepFileWritten", { address })
            : result.status === "already-there"
              ? ui("uiStepFileThere")
              : ui("uiStepFileKept");
        const dropped = result.dropped.length
          ? ui("uiPublishDropped", { fields: result.dropped.map((k) => words.field(k).label.toLowerCase()).join(", ") })
          : "";
        publish = { ...publish, file: "done", fileLine, dropped, fileUrl: address };
        fileSaw = draftKey(opts.draft);
        // The pod now holds a file with a name, a town and a pin (spaceFile refuses less): tile A is done in
        // this tab too, as it will be read from the pod at the next sign-in (#11).
        doneHere.add("describe");
      }
      if (!pubOk) {
        publish = { ...publish, pub: "working", map: "idle", message: "", failedCode: null };
        paint();
        try {
          const pub = await makePublic();
          publish = { ...publish, pub: "done", pubLine: ui(pub.status === "made-public" ? "uiStepPublicDone" : "uiStepPublicAlready") };
        } catch (err) {
          const e = asError(err);
          publish = { ...publish, pub: "failed", message: say(e, "pub"), failedCode: e.code };
          return;
        }
      }
      publish = { ...publish, map: "working", message: "" };
      paint();
      try {
        const onMap = await (replaces ? putOnMap(publish.fileUrl, replaces) : putOnMap(publish.fileUrl));
        publish = { ...publish, map: "done", onMap };
        arrived = true;
      } catch (err) {
        const e = asError(err);
        publish = { ...publish, map: "failed", message: say(e, "map"), failedCode: e.code, moveFrom: e.moveFrom ?? "", moveSource: "unknown",
          // "Check again" before the line is there doesn't end the wait: that answer says nothing of the check.
          review: e.code === "map-move-unproven" ? publish.review : e.review };
        // The old file must be readable JSON for the move to work: look once, then offer it or say what else to do.
        if (e.code === "map-name-taken" && e.moveFrom) {
          paint();
          const from = e.moveFrom;
          const source = await probeMoveSource(from);
          if (source !== "movable") {
            publish = { ...publish, moveSource: source, message: ui(source === "not-json" ? "uiMapMoveNotJson" : "uiMapMoveUnreadable", { address: from }) };
          } else publish = { ...publish, moveSource: source };
        }
      }
    } finally {
      publishing = false;
      if (arrived) {
        // On the map: tile B is done in this tab (S4 reads it from the pod), its word unlocks, and the
        // threshold replaces the steps. The whole page redraws; focus goes to the one way on.
        doneHere.add("keep");
        if (step.isConnected) {
          draw();
          (step.querySelector<HTMLElement>(".wb-out [data-go]") ?? step.querySelector<HTMLElement>(".wb-step-title"))?.focus();
        }
      } else if (step.isConnected) paint(true);
    }
  };

  /**
   * Tile C, the first time (14.6 S1): the hours go into the space's file. The panel is redrawn in place while
   * it runs; what was typed is kept whatever happens. Each failure says its one way forward.
   */
  const runHours = async (form: HTMLFormElement) => {
    // One write to the space file at a time: a logo upload patches it too.
    if (savingHours || savingLogo || moving || !opts.saveHours) return;
    const tile = tree.tiles.find((t) => t.act === "hours")!;
    const ui = hoursWords(tile);
    const typed = form.querySelector<HTMLInputElement>("#f-hours-value")?.value ?? "";
    const paint = (focus: "status" | "field" | null = null) => {
      const box = step.querySelector<HTMLElement>("#hours");
      if (!box) return;
      box.innerHTML = renderHoursPanel(tile, hours);
      if (focus) box.querySelector<HTMLElement>(focus === "status" ? "#hours-status" : "#f-hours-value")?.focus();
    };
    if (!typed.trim()) {
      hours = { ...hours, status: "failed", typed, message: ui("uiHoursEmpty") };
      paint("field");
      return;
    }
    savingHours = true;
    hours = { ...hours, status: "saving", typed, message: "" };
    paint();
    let result: HoursResult | null = null;
    try {
      result = await opts.saveHours(typed);
    } catch (err) {
      const code = err instanceof PublishError ? err.code : "refused";
      const keys = {
        expired: "uiHoursExpired", "no-control": "uiHoursNoAccess", gone: "uiHoursGone", conflict: "uiHoursConflict",
        unreachable: "uiHoursUnreachable", unreadable: "uiHoursUnreadable", unconfirmed: "uiHoursUnconfirmed",
      } as const;
      const key = keys[code as keyof typeof keys] ?? "uiHoursRefused";
      hours = { ...hours, status: "failed", message: ui(key) };
    } finally {
      savingHours = false;
    }
    if (!step.isConnected) return;
    // Something redrew the step meanwhile (a resize): draw it again from the state, so the answer still shows.
    if (!step.querySelector("#hours")) draw();
    if (!result) {
      paint("status");
      return;
    }
    if (result.status === "same") {
      // Nothing to write: said plainly, not as an error (AC0).
      hours = { ...hours, status: "idle", message: ui("uiHoursSame"), file: result.text };
      paint("status");
      return;
    }
    opts.draft.hours = result.hours;
    // The file read back says the new hours; the card keeps the old ones until the map has read it (C2).
    hours = { ...hoursIdle(result.hours, result.text, hours.onMap), status: "saved", was: result.was, saved: result.hours, map: opts.mapRead ? "working" : "idle" };
    // The file says the hours now: tile C is done in this tab, as the next sign-in reads it from the pod (AC5).
    doneHere.add("change");
    draw();
    step.querySelector<HTMLElement>(".wb-step-title")?.focus();
    void readByMap();
  };

  /**
   * The map reads the changed file (S2, #37). The tiles don't wait for it: the file is written, and the answer
   * only redraws tile C if tile C is still the one on screen (a redraw elsewhere would lose what's being typed).
   */
  let mapAsked = 0;
  const readByMap = async () => {
    const saved = hours.saved;
    if (!opts.mapRead || hours.status !== "saved" || !saved) return;
    const asked = ++mapAsked;
    const tile = tree.tiles.find((t) => t.act === "hours")!;
    const ui = hoursWords(tile);
    hours = { ...hours, map: "working", mapMessage: "" };
    const box = step.querySelector<HTMLElement>("#hours-map");
    if (box) box.innerHTML = renderMapSteps(tile, hours);
    try {
      const read = await opts.mapRead(saved);
      if (asked !== mapAsked) return;
      hours = { ...hours, map: read.caughtUp ? "done" : "late", onMap: read.onMap };
    } catch (err) {
      if (asked !== mapAsked) return;
      // A known address is registered again here, so the map's name clash (map-name-taken) can't happen.
      const refused = err instanceof PublishError && err.code === "map-refused";
      hours = { ...hours, map: "failed", mapMessage: ui(refused ? "uiMapRefusedFile" : "uiMapDidntRead") };
    }
    if (!step.isConnected || selected !== tile.id || hours.status !== "saved") return;
    const had = document.activeElement?.id;
    draw();
    step.querySelector<HTMLElement>(hours.map === "failed" ? "#hours-map-status" : had ? `#${had}` : ".wb-step-title")?.focus();
  };

  // The picked image goes up at once: one choice, one upload (S6). The input is emptied so the same file can be picked again.
  step.addEventListener("change", (event) => {
    const input = event.target as HTMLInputElement;
    if (input.id !== "logo-file") return;
    const file = input.files?.[0];
    input.value = "";
    if (file) void runLogo({ file });
  });

  /**
   * Tile C's logo (14.6 S6, #41): uploaded (lib/logo.ts: checked, written, opened, proved, pointed at), or an address
   * already online. The panel is redrawn in place while it runs; the file then shows its logo line. When the address
   * in the file changed, the map reads it now, as for the hours; a replacement at the same address has nothing new
   * for the map to read, so the browser's copy of the image is refreshed instead.
   */
  const runLogo = async (what: { file: File } | { typed: string }) => {
    if (savingLogo || savingHours || moving || !opts.uploadLogo || !opts.useLogoAddress) return;
    const { uploadLogo, useLogoAddress } = opts;
    const tile = tree.tiles.find((t) => t.act === "hours")!;
    const ui = logoWords(tile);
    const uploading = "file" in what;
    const paint = (focus = false) => {
      const box = step.querySelector<HTMLElement>("#logo");
      if (!box) return;
      box.innerHTML = renderLogoPanel(tile, logo);
      if (focus) box.querySelector<HTMLElement>("#logo-status")?.focus();
    };
    savingLogo = true;
    logo = { ...logo, status: "saving", typed: uploading ? logo.typed : what.typed, message: "", map: "idle" };
    paint();
    let result: LogoResult | null = null;
    try {
      result = uploading ? await uploadLogo(what.file, opts.draft.logo ?? null) : await useLogoAddress(what.typed);
    } catch (err) {
      const code = err instanceof PublishError ? err.code : "refused";
      const keys = {
        "too-large": "uiLogoTooLarge", "not-image": uploading ? "uiLogoNotImage" : "uiLogoBadAddress", taken: "uiLogoTaken",
        "not-public": "uiLogoNotPublic", expired: "uiLogoExpired", "no-control": "uiLogoNoAccess", conflict: "uiLogoConflict",
        unreachable: "uiLogoUnreachable", unconfirmed: "uiLogoUnconfirmed",
      } as const;
      logo = { ...logo, status: "failed", message: ui(keys[code as keyof typeof keys] ?? "uiLogoRefused") };
      console.warn("The logo was not saved:", err);
    } finally {
      savingLogo = false;
    }
    if (!step.isConnected) return;
    if (!result) {
      if (!step.querySelector("#logo")) draw();
      paint(true);
      return;
    }
    opts.draft.logo = result.url;
    const changed = result.status === "saved";
    logo = {
      ...logo, status: "done", typed: uploading ? logo.typed : "",
      message: ui(changed ? "uiLogoSaved" : uploading ? "uiLogoReplaced" : "uiLogoSame"),
      map: changed && opts.mapRead ? "working" : "idle",
    };
    // Replaced at the same address: the browser's copy is refreshed, so the card shows the new image.
    if (uploading && !changed) await fetch(result.url, { cache: "reload", credentials: "omit" }).catch(() => {});
    hours = { ...hours, file: result.text, mark: "logo" };
    if (selected === tile.id && hours.status !== "saved") {
      draw();
      step.querySelector<HTMLElement>("#logo-status")?.focus();
    }
    if (changed) void readLogoByMap(result.url);
  };

  /** The map reads the new logo address (S6), as it reads new hours; its card is read back until it shows it. */
  const readLogoByMap = async (url: string) => {
    if (!opts.mapRead) return;
    const tile = tree.tiles.find((t) => t.act === "hours")!;
    let read: MapReread | null = null;
    try {
      read = await opts.mapRead((pin) => pin.logo === url);
    } catch (err) {
      console.warn("The map didn't read the logo:", err);
    }
    // A newer logo since: this answer is about an older one, and is dropped.
    if (opts.draft.logo !== url || savingLogo) return;
    logo = { ...logo, map: read ? (read.caughtUp ? "done" : "late") : "failed" };
    if (read) hours = { ...hours, onMap: read.onMap };
    if (!step.isConnected || selected !== tile.id || hours.status === "saved" || savingHours || savingLogo || moving) return;
    const had = document.activeElement?.id;
    draw();
    step.querySelector<HTMLElement>(had ? `#${had}` : "#logo-status")?.focus();
  };

  /**
   * Tile C's address (14.6 S5, #40): the new address placed by the geocoder first (tile A's route), then the address
   * and the pin written together (lib/move.ts), then the map reads it. The panel is redrawn in place while it runs;
   * an address the geocoder can't place is refused before anything is written, and what was typed stays.
   */
  let moves = 0;
  const runMove = async (typedStreet: string, typedCity: string) => {
    if (moving || savingHours || savingLogo || !opts.moveSpace) return;
    const { moveSpace } = opts;
    const tile = tree.tiles.find((t) => t.act === "hours")!;
    const ui = moveWords(tile);
    const paint = (focus?: "status" | "city") => {
      const box = step.querySelector<HTMLElement>("#move");
      if (!box) return;
      box.innerHTML = renderMovePanel(tile, move);
      if (focus) box.querySelector<HTMLElement>(focus === "status" ? "#move-status" : "#f-move-city")?.focus();
    };
    const street = typedStreet.trim();
    const city = typedCity.trim();
    if (!city) {
      move = { ...moveIdle(typedStreet, typedCity), status: "failed", message: ui("uiMoveEmpty") };
      paint("city");
      return;
    }
    moving = true;
    const asked = ++moves;
    move = { ...moveIdle(typedStreet, typedCity), status: "finding" };
    paint();
    let result: MoveResult | null = null;
    try {
      const found = await (opts.findPlace ?? geocode)(street, city);
      const country = typeof found === "object" ? (found.answer.country_code ?? "").toUpperCase() : "";
      if (typeof found !== "object" || !/^[A-Z]{2}$/.test(country)) {
        const key = found === "rate" ? "uiMoveRate" : found === "unavailable" ? "uiMoveUnavailable" : "uiMoveNoPlace";
        move = { ...move, status: "failed", message: ui(key) };
      } else {
        const { answer, missed } = found;
        move = { ...move, status: "writing", place: shortPlace(answer.display_name) || city, missed };
        paint();
        result = await moveSpace({ street, postcode: answer.postcode ?? "", city, country, lat: answer.lat, lon: answer.lon });
      }
    } catch (err) {
      const code = err instanceof PublishError ? err.code : "refused";
      const keys = {
        incomplete: "uiMoveNoPlace", expired: "uiMoveExpired", "no-control": "uiMoveNoAccess", conflict: "uiMoveConflict", gone: "uiMoveGone",
        unreachable: "uiMoveUnreachable", unreadable: "uiMoveUnreadable", unconfirmed: "uiMoveUnconfirmed",
      } as const;
      move = { ...move, status: "failed", message: ui(keys[code as keyof typeof keys] ?? "uiMoveRefused") };
      console.warn("The space was not moved:", err);
    } finally {
      moving = false;
    }
    if (!step.isConnected) return;
    if (!step.querySelector("#move")) draw();
    if (!result) {
      paint("status");
      return;
    }
    if (result.status === "same") {
      move = { ...move, status: "idle", place: "", missed: false, message: ui("uiMoveSame") };
      hours = { ...hours, file: result.text };
      paint("status");
      return;
    }
    const { now, was } = result;
    Object.assign(opts.draft, {
      street: now.street || undefined, postcode: now.postcode || undefined, city: now.city, country: now.country,
      lat: String(now.lat), lon: String(now.lon),
    });
    move = {
      ...move, status: "done", map: opts.mapRead ? "working" : "idle",
      message: ui("uiMoveDone", { was: was.street || [was.city, was.country].filter(Boolean).join(", ") }),
    };
    hours = { ...hours, file: result.text, mark: "address" };
    if (selected === tile.id && hours.status !== "saved") {
      draw();
      step.querySelector<HTMLElement>("#move-status")?.focus();
    }
    void readMoveByMap(asked, now);
  };

  const fieldOf = (name: string) => step.querySelector<HTMLInputElement>(`#f-move [name="${name}"]`)?.value ?? "";

  /** The map reads the moved file (S5), as it reads new hours; its card is read back until its pin is the new one. */
  const readMoveByMap = async (asked: number, now: Place) => {
    if (!opts.mapRead) return;
    const tile = tree.tiles.find((t) => t.act === "hours")!;
    let read: MapReread | null = null;
    try {
      // The map's pin, not its address line: the map formats the address its own way. ~1 m.
      read = await opts.mapRead((pin) => Math.abs(pin.lat - now.lat) < 1e-5 && Math.abs(pin.lon - now.lon) < 1e-5);
    } catch (err) {
      console.warn("The map didn't read the move:", err);
    }
    // A newer move since: this answer is about an older one, and is dropped.
    if (asked !== moves || moving) return;
    move = { ...move, map: read ? (read.caughtUp ? "done" : "late") : "failed" };
    if (read) hours = { ...hours, onMap: read.onMap };
    if (!step.isConnected || selected !== tile.id || hours.status === "saved" || savingHours || savingLogo || moving) return;
    // A second address being typed meanwhile is kept: only the steps tick, the card catches up at the next draw.
    if (document.activeElement?.closest("#f-move")) {
      move = { ...move, street: fieldOf("street"), city: fieldOf("city") };
      const steps = step.querySelector("#move-steps");
      const fresh = document.createElement("div");
      fresh.innerHTML = renderMovePanel(tile, move);
      const next = fresh.querySelector("#move-steps");
      if (steps && next) steps.replaceWith(next);
      return;
    }
    const had = document.activeElement?.id;
    draw();
    step.querySelector<HTMLElement>(had ? `#${had}` : "#move-status")?.focus();
  };

  /** To the pod's own page (Solid-OIDC). If it doesn't start, the pod still exists: say so, and the button signs in again. */
  const signInNow = async (form: HTMLFormElement, ui: ReturnType<typeof thresholdWords>, pod: { pod: string }) => {
    if (signingIn) return;
    signingIn = true;
    try {
      if (!opts.signIn) throw new Error("no sign-in available");
      await opts.signIn();
    } catch (err) {
      console.warn("Sign-in after creating the pod did not start:", err);
      if (!form.isConnected) return;
      sayStatus(form, ui("uiSignInFailed", { address: pod.pod }));
      form.querySelector<HTMLElement>('button[type="submit"], #prior-signin')?.focus();
    } finally {
      // A redirect that did start leaves the page; one that didn't can be tried again.
      signingIn = false;
    }
  };

  // The pod form (14.3 AC2): messages update in place, never by redrawing, so no error clears a field.
  const podForm = (event: Event) => (event.target as Element).closest<HTMLFormElement>("#f-pod");
  const podUi = () => thresholdWords(tree.tiles.find((t) => t.act === "threshold"));
  step.addEventListener("input", (event) => {
    const form = podForm(event);
    if (!form || !pod) return;
    const target = event.target as HTMLInputElement;
    if (target.name === "name") {
      pod.name = target.value.trim();
      pod.nameTouched = true;
      showAddress(form);
      clearError(form, "name");
      // A short pause after typing stops, then the format is checked (AC2).
      clearTimeout(podTimer);
      podTimer = setTimeout(() => form.isConnected && checkName(form, podUi()), 600);
    } else if (target.name === "email") {
      pod.email = target.value.trim();
      pod.emailTouched = true;
      clearError(form, "email");
    } else if (target.name === "pass" || target.name === "pass2") {
      clearError(form, target.name);
    }
  });
  step.addEventListener("focusout", (event) => {
    const form = podForm(event);
    if (!form) return;
    const name = (event.target as HTMLInputElement).name;
    // Leaving a field says what is wrong with it; leaving the first passphrase field says nothing about "Same again" yet.
    if (name === "name") {
      clearTimeout(podTimer);
      checkName(form, podUi());
    } else if (name === "email") checkEmail(form, podUi());
    else if (name === "pass") checkPass(form, podUi(), "pass");
    else if (name === "pass2") checkPass(form, podUi(), "pass2");
  });

  // A tap pins a word's tip open (and closes the one before); Escape or a
  // tap anywhere else closes it. Hover and focus need no script (workbench.css).
  wordsEl.addEventListener("click", (event) => {
    const chip = (event.target as Element).closest<HTMLButtonElement>("button[data-word]");
    if (!chip) return;
    openWord = openWord === chip.dataset.word ? null : chip.dataset.word!;
    drawWords();
    wordsEl.querySelector<HTMLButtonElement>(`button[data-word="${CSS.escape(chip.dataset.word!)}"]`)?.focus();
  });
  root.addEventListener(
    "keydown",
    (event) => {
      if (event.key === "Escape" && openWord) {
        openWord = null;
        drawWords();
      }
    },
    { signal: life.signal }
  );
  root.addEventListener(
    "click",
    (event) => {
      // The path, not target.closest: a tap on a chip redraws the strip first,
      // and the detached target would read as a tap outside.
      if (openWord && !event.composedPath().includes(wordsEl)) {
        openWord = null;
        drawWords();
      }
    },
    { signal: life.signal }
  );

  // The account menu (solid-kit-core's <solid-account>) only says what was chosen; the shell does it, since it has
  // this tab's state to clear first. Each property set redraws it, all before the page is first painted.
  const account = root.querySelector<SolidAccount>("solid-account")!;
  account.webId = workbench ? (opts.webId ?? null) : null;
  account.name = workbench ? (opts.who ?? null) : null;
  account.identities = opts.identities ?? null;
  account.prompt = "On the map already?";
  account.signInLabel = "Sign in";
  account.addEventListener("solid-account-signin", () => opts.onSignIn(), { signal: life.signal });
  account.addEventListener("solid-account-signout", () => opts.onSignOut(), { signal: life.signal });
  account.addEventListener("solid-account-switch", (event: Event) => opts.onSwitch?.((event as CustomEvent<SwitchChoice>).detail), { signal: life.signal });

  return {
    destroy() {
      tool?.destroy();
      welcome?.destroy();
      networks?.destroy();
      life.abort();
      clearTimeout(podTimer);
      dropAllMaps();
      observers.forEach((o) => o.disconnect());
    },
  };
}
