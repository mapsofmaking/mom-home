/**
 * The shell: login → pod discovery → the home app.
 *
 * No framework, no router. Screens are functions that replace the contents of
 * `#app`. Kit shell (solid-kit f880797): signed out the page onboards,
 * signed in it is the workbench (src/workbench/page.ts); the kit's sign-in
 * and error screens stay.
 */
// The design system first (pinned copy, README.md), so the kit's rules after
// it win on the kit's own screens (the skin colours them); the Workbench
// classes (wb-, hx-) don't collide with the kit's.
import "./styles/mom/tokens.css";
import "./styles/mom/components.css";
import "./styles/mom/workbench.css";
import "./styles/fonts.css";
import "./styles/core.css";
import "./styles/theme.css";
import "./styles/patterns.css";
import "./styles/editorial.css";
import "./styles/home.css";
import "./styles/report.css";
import { completeLogin, discoverOidcIssuer, endAppSession, identities, loginWithIdentifier, logout, switchTo } from "./lib/auth";
import { leavingForProvider, switchTarget } from "./lib/switch";
import { defineSolidAccount, type SwitchChoice } from "solid-kit-core";
import { describePodError, getPrimaryPodUrl, isAuthError } from "./lib/pod";
import { APP_NAME, DEFAULT_IDENTIFIER } from "./config";
import { announce, focusView, trackInputModality } from "./ui/a11y";
import { renderError, renderPending } from "./ui/patterns";
import { loadTree } from "./tree/load";
import { saveLogoAddress, uploadLogo } from "./lib/logo";
import { renderPage, type FoldState, type PageHandle } from "./workbench/page";
import { displayName } from "./workbench/who";
import { changeHomeSettings, ensureSettingsReadme, readHomeSettings, type HomeSettings } from "./settings/home";
import { forgetReads } from "./lib/read";
import { readDone } from "./tiles/done";
import { makeDraftStore } from "./lib/draft";
import { draftFromStore } from "./lib/spacefile";
import { hasForwarded, readForwarded } from "./lib/forwarded";
import { clearPodMade, peekPodMade, takePodMade, type PodMade } from "./lib/handoff";
import { putOnMap, readPublished, type OnMap, rereadOnMap } from "./lib/onmap";
import { saveHours } from "./lib/hours";
import { moveSpace } from "./lib/move";
import { loadProfile, saveProfile } from "./lib/profile";
import { isMapId } from "./lib/map-read";
import { makeSpacePublic, PublishError, readSpaceAt, readSpaceFile, spaceFileUrl, spaceIsPublic, writeSpaceFile } from "./lib/publish";
import { registerSpace, spacesInPublicIndex } from "./lib/typeindex";
import { readCollective, readRoster, type CollectiveState } from "./lib/collective";
import { markMembers, readMembers } from "./lib/members";
import { forKind } from "./tree/kind";
import type { Draft } from "./workbench/previews";
import type { Tree } from "./tree/parse";
import { mountReport, type ReportHandle } from "./report/button";
import { forgetErrors, watchErrors } from "./report/errors";
import { loadSettings } from "./report/settings";

const app = document.querySelector<HTMLDivElement>("#app")!;

/** Escapes text before it goes into innerHTML — WebIDs and errors are inputs. */
function esc(value: string): string {
  const div = document.createElement("div");
  div.textContent = value;
  return div.innerHTML;
}

/**
 * One header row on every screen (Story 14.1 AC1b): the map's wordmark, then
 * the app's name. Signed-in state and sign-out sit on its right.
 */
function appHeader(right = ""): string {
  return `
    <header class="topbar app-head">
      <a class="app-mark" href="https://mapsofmaking.org/">maps of making</a>
      <span class="app-name">home</span>
      <span class="app-head-right">${right}</span>
    </header>`;
}

/** The tile tree, read once at load. The hex view and the workbench draw from it (S3). */
let tree: Tree | null = null;
export const currentTree = (): Tree | null => tree;

/**
 * Signed out, what is done and what was typed live in memory (AC4). In dev,
 * `?done=describe,keep` starts further along, to review the fog by eye.
 */
const done = new Set<string>(
  import.meta.env.DEV ? (new URLSearchParams(location.search).get("done") ?? "").split(",").filter(Boolean) : []
);
/**
 * What was typed signed out, kept in this browser (14.2 AC7) for 30 days: a
 * coordinator who comes back next week finds the form as they left it. Not
 * genjson's `genjson_draft`: that one lives on the map's origin.
 */
const DRAFT_DAYS = 30;
const drafts = makeDraftStore<Draft>("mom-home:draft", DRAFT_DAYS * 24 * 60 * 60 * 1000);
const DRAFT_ID = "space";
/** A stored draft, checked (spacefile.ts `draftFromStore`): an older or damaged entry costs the draft, never the page. */
function loadDraft(): Draft {
  return draftFromStore(drafts.load(DRAFT_ID));
}
const draft: Draft = loadDraft();
const keepDraft = (d: Draft) => (Object.keys(d).length ? drafts.save(DRAFT_ID, d) : drafts.clear(DRAFT_ID));
/**
 * A draft forwarded from the old genjson wizard (14.8 AC2) arrives in the
 * fragment. It is taken once, and only when this browser has no draft of its
 * own: what was typed here is newer. The fragment leaves the address either way.
 */
function takeForwarded(): void {
  if (!hasForwarded(location.hash)) return;
  const forwarded = readForwarded(location.hash);
  if (forwarded && !Object.keys(draft).length) {
    Object.assign(draft, forwarded);
    keepDraft(draft);
  }
  history.replaceState(null, "", location.pathname + location.search);
}
takeForwarded();
/**
 * `?from=<url>` (#73): a file to start tile A from, from the invitation a network sends ("claim your spot").
 * Taken off the address at once, whatever it holds; tile A puts it in its import box, and reads it only when
 * this browser has no draft of its own. Only http(s) addresses, and short: it is typed into a box, nothing more.
 */
function takeFrom(): string | null {
  const params = new URLSearchParams(location.search);
  const from = params.get("from");
  if (from === null) return null;
  params.delete("from");
  const rest = params.toString();
  history.replaceState(null, "", location.pathname + (rest ? `?${rest}` : "") + location.hash);
  const url = from.trim().slice(0, 2000);
  return /^https?:\/\/[^\s]+$/i.test(url) ? url : null;
}
/** Used once: a later onboarding view (after Start over, a sign-out) must not read the invitation's file again. */
let importFrom = takeFrom();
/**
 * `?space=<id>`: a listed space to fill tile A from, from the map card's "Register this space". Taken off the
 * address at once, and used once, like `?from=`.
 */
function takeSpace(): string | null {
  const params = new URLSearchParams(location.search);
  const id = params.get("space");
  if (id === null) return null;
  params.delete("space");
  const rest = params.toString();
  history.replaceState(null, "", location.pathname + (rest ? `?${rest}` : "") + location.hash);
  return isMapId(id) ? id : null;
}
let fromMap = takeSpace();
/** The hex panel's fold, one state for the page (page.ts). Signed in, S6 keeps it in settings/mom-home.ttl. */
const fold: FoldState = { folded: null };

/** Signed in: the pod's root, for the done checks (S6). */
let podRoot: string | null = null;
/** Signed in: the WebID, for the account menu and for "Another WebID…", which signs in again at its provider. */
let currentWebId: string | null = null;
export const currentPod = (): string | null => podRoot;

/** The page now drawn: undone before another is drawn into #app, so listeners and observers never stack. */
let page: PageHandle | null = null;
function show(options: Parameters<typeof renderPage>[2]): void {
  page?.destroy();
  page = renderPage(app, tree!, options);
}

function renderOnboardingView(): void {
  show({
    mode: "onboarding",
    done,
    draft,
    importFrom: (() => {
      const once = importFrom;
      importFrom = null;
      return once;
    })(),
    fromMap: (() => {
      const once = fromMap;
      fromMap = null;
      return once;
    })(),
    onDraft: keepDraft,
    fold,
    onSignIn: () => renderLoginView(),
    onSignOut: () => signOut(),
    onSwitch: switchAccount,
    identities,
    // Tile B, after creating the pod (14.3 AC6): straight to the pod server's own page.
    signIn: () => loginWithIdentifier(DEFAULT_IDENTIFIER),
    // A pod this tab made and did not sign in to (the provider's page was abandoned): sign in to it, don't make a second.
    priorPod: peekPodMade(),
  });
  focusView(app);
}

/**
 * Signed in through the pod, the same page is the workbench (AC1b). What is
 * done is read from the pod (src/tiles/done.ts), never carried over from the
 * signed-out tab; the fold comes from settings/mom-home.ttl and goes back there.
 * Without a pod (the dev preview) both stay in the tab.
 */
let writes: Promise<void> = Promise.resolve();

/**
 * The space, findable by type (#14): listed in the pod's public Type Index. Never in the coordinator's way:
 * sign-in finds the space without it (the pod root), and the next sign-in tries again, so a failure is said
 * in the console only.
 */
function listSpace(webId: string, podRoot: string, fileUrl: string): void {
  void registerSpace(webId, podRoot, fileUrl.split("#")[0] + "#space")
    .then(() => keepReadme(podRoot))
    .catch((err) => console.warn("The space is on the map but not in the public Type Index; the next sign-in tries again:", err));
}

/** settings/README.md says what home keeps on the pod (#48): brought up to date after home writes there, and at sign-in. */
function keepReadme(podRoot: string): Promise<void> {
  return ensureSettingsReadme(podRoot).catch((err) => console.warn("Could not bring the settings README up to date:", err));
}

function renderWorkbenchView(
  name: string,
  pod: { webId: string; root: string; done: Set<string>; settings: HomeSettings; published?: { fileUrl: string; onMap: OnMap } | null; onPod?: { fileUrl: string; open: boolean } | null; spaceText?: string | null } | null = null,
  podReady: PodMade | null = null
): void {
  const wbFold: FoldState = pod ? { folded: pod.settings.folded } : fold;
  show({
    mode: "workbench",
    who: name,
    // The dev preview has no session: a made-up WebID, so the account menu is drawn signed in for review.
    webId: pod?.webId ?? (import.meta.env.DEV ? `https://pod.example/${encodeURIComponent(name)}/profile/card#me` : null),
    identities,
    // Dev: `?done=` applies here too, to review the toolbar further along.
    done: pod ? pod.done : import.meta.env.DEV ? new Set(done) : new Set(),
    // The description typed signed out stays in this browser until 14.4 writes it to the pod: it is not lost at sign-in.
    draft,
    fold: wbFold,
    podReady,
    // Signed in with a pod: tile B puts the space on the map (Story 14.4). Without a pod (the dev preview) there is nothing to write to.
    publishSpace: pod
      ? async (d) => {
          const result = await writeSpaceFile(pod.root, d);
          // Decision 2 (14.4): written and read back, the pod holds it; the browser's copy goes.
          drafts.clear(DRAFT_ID);
          return result;
        }
      : undefined,
    makePublic: pod ? () => makeSpacePublic(spaceFileUrl(pod.root), pod.webId) : undefined,
    putOnMap: pod
      ? async (fileUrl, replaces) => {
          const onMap = await putOnMap(fileUrl, undefined, undefined, replaces);
          // The Type Index goes last (story Dev Notes): the pod says "published" once the map has it.
          listSpace(pod.webId, pod.root, fileUrl);
          return onMap;
        }
      : undefined,
    // Tile C (14.6 S1, #36): the hours, changed in home's own space file at the pod root.
    saveHours: pod ? (hours) => saveHours(spaceFileUrl(pod.root), hours) : undefined,
    // Then the map reads it now (S2, #37): registered again, the card read back until it says the new hours.
    mapRead: pod ? (says) => rereadOnMap(spaceFileUrl(pod.root), says) : undefined,
    // Tile C's logo (S6, #41): uploaded next to the space file, or an address already online.
    uploadLogo: pod ? (file, current) => uploadLogo(pod.root, pod.webId, file, current) : undefined,
    useLogoAddress: pod ? (typed) => saveLogoAddress(pod.root, typed) : undefined,
    moveSpace: pod ? (next) => moveSpace(spaceFileUrl(pod.root), next) : undefined,
    // Tile C on a later visit (S4, #39): the whole profile, read from the space file and saved to it in one patch.
    profileTool: pod ? { load: () => loadProfile(spaceFileUrl(pod.root), tree!.profile), save: (edit) => saveProfile(spaceFileUrl(pod.root), tree!.profile, edit) } : undefined,
    // The welcome tile (#69): the network as a collective, read from the pod root; we set it up. Only a
    // network's tree has the tile (onb:forKind), so a space never reaches these.
    welcome: pod
      ? {
          load: () => readCollective(pod.root),
          // #74: the spaces the map counts as members, by the network's own file address; then who the roster lists.
          members: async (collective) => markMembers(await readMembers(spaceFileUrl(pod.root)), () => readRoster(collective, pod.root)),
        }
      : undefined,
    // The file as the pod held it at sign-in: tile C shows it before the first change (C1).
    spaceText: pod?.spaceText ?? null,
    // Already on the map at sign-in: tile B shows the threshold, read from the pod and the map.
    published: pod?.published ?? null,
    // On the pod, not on the map yet: the steps start from what is there (S5, #15).
    onPod: pod?.onPod ?? null,
    onFold: pod
      ? (folded) => {
          // One write at a time, in the order of the clicks: the pod ends on the last toggle.
          writes = writes
            .then(() => changeHomeSettings(pod.root, pod.webId, (s) => ({ ...s, folded })))
            .catch((err) => {
              console.warn("Could not keep the fold in settings/mom-home.ttl:", err);
              announce(
                err?.name === "SettingsUnreadable"
                  ? "Your settings file on the pod can't be read, so it was left alone. The fold holds for this visit."
                  : "Your pod didn't take that change. It holds for this visit."
              );
            });
        }
      : undefined,
    onSignIn: () => renderLoginView(),
    onSignOut: () => signOut(),
    onSwitch: switchAccount,
  });
  focusView(app);
}

/** Who was signed in, what was read from their pod, and their half-written report. */
function forgetPerson(): void {
  report?.forget();
  forgetErrors();
  podRoot = null;
  currentWebId = null;
  clearPodMade();
  forgetReads();
}

/**
 * This tab forgets the person, before the session ends either way (sign-out or a switch): pod data must not
 * outlive the session. A settings write still in flight needs the session, so it lands (or fails) first.
 */
async function leave(): Promise<void> {
  await writes.catch(() => {});
  forgetPerson();
  done.clear();
  for (const k of Object.keys(draft)) delete (draft as Record<string, unknown>)[k];
  drafts.clear(DRAFT_ID);
  fold.folded = null;
  writes = Promise.resolve();
}

/** Signs out, at the provider too; `next` draws what follows (the onboarding page, or the sign-in form). */
async function signOut(next: () => void = renderOnboardingView): Promise<void> {
  try {
    await leave();
    await logout();
  } catch (err) {
    console.warn("Sign-out did not complete at the provider:", err);
  } finally {
    next();
  }
}

/**
 * The account menu's other WebIDs, signed in or (in the header, signed out) remembered on this browser. A
 * remembered one goes as itself (lib/switch.ts): silent when its provider is another one that still knows the
 * person, a normal sign-in otherwise. "Another WebID…" at the current provider keeps the provider's own session
 * (switchTo ends this app's only), so the provider can offer its accounts; "Another provider…" signs out and
 * asks where. A switch that does not start leaves the person signed out here.
 */
async function switchAccount(choice: SwitchChoice): Promise<void> {
  // Read before leave(), which forgets the current WebID.
  const target = switchTarget(choice, identities.list(), currentWebId);
  const signedIn = currentWebId !== null;
  if (!target) {
    // "Another provider…", or the current provider is not known yet: the sign-in form asks.
    await signOut(() => renderLoginView());
    return;
  }
  // Signed out, a WebID picked in the header: no one to forget here, and what was typed signed out goes along to
  // the sign-in, as with the Sign in button (leave() would throw the draft away).
  if (signedIn) await leave();
  try {
    await switchTo(target);
  } catch (err) {
    console.warn("Switching WebID did not start:", err);
    // A silent switch keeps the session until the provider answers: end it, so "signed out here" is true.
    if (signedIn) await endAppSession().catch(() => {});
    renderOnboardingView();
    announce(
      signedIn
        ? "The switch did not start, so you are signed out here. Sign in again from the top of the page."
        : "That sign-in did not start. Try again from the top of the page."
    );
  }
}

/** Remembered on this browser for the account menu: the WebID now, its provider once its profile names it. */
function rememberIdentity(webId: string): void {
  identities.remember({ webId });
  discoverOidcIssuer(webId).then(
    (issuer) => identities.remember({ webId, issuer }),
    // No provider found: the WebID itself still signs in (switchTo takes either).
    () => {}
  );
}

async function main(): Promise<void> {
  // Before any page is drawn: properties set on a <solid-account> not yet upgraded would hide the element's own.
  defineSolidAccount();
  // The return from the provider first: its ?code=&state= are spent on the
  // first look, so a tree that fails to load must not lose them. A retry
  // then finds the session already restored.
  const state = await completeLogin().catch((err) => {
    console.warn("Sign-in could not be completed:", err);
    return null;
  });
  // A silent switch the provider refused (or that came back as another WebID): core has started a normal
  // sign-in there, once. The page is leaving: nothing is drawn and nothing announced, #app stays as it is.
  // Inrupt still emits EVENTS.ERROR for the refusal; this shell listens to no session event, so it shows nothing.
  if (leavingForProvider(state)) return;

  try {
    tree = await loadTree();
  } catch (err) {
    renderTreeErrorView(err);
    return;
  }

  // Dev only: `?workbench=<name>` draws the signed-in page without a session,
  // to review the workbench by eye. Production ignores it.
  const devWorkbench = import.meta.env.DEV ? new URLSearchParams(location.search).get("workbench") : null;
  if (devWorkbench) {
    renderWorkbenchView(devWorkbench);
    return;
  }

  if (!state) {
    renderLoginView("Signing in did not complete. Try again.");
    return;
  }

  if (!state.loggedIn) {
    // Signed out, the page is onboarding (AC1b); a failed restore still says why.
    if (state.offline) {
      renderLoginView(
        "Could not reach the identity layer from here — check the connection, or try again from the app's own address."
      );
    } else {
      renderOnboardingView();
    }
    return;
  }

  const webId = state.webId!;
  currentWebId = webId;
  // Before the pod is looked for: a pod that can't be reached still leaves the WebID offered in the menu.
  rememberIdentity(webId);
  renderLoadingView(webId);

  try {
    podRoot = await getPrimaryPodUrl(webId);
    const root = podRoot;
    // The space, read back from the pod (#11): the pod is the source, so the form and the card are filled from it.
    // A session refused here is the error view's "sign in again"; a file that can't be read costs the card, not the page.
    // Where the space is: the pod's public Type Index first (#14), each entry in turn, then the pod root's
    // space.ttl: a stale entry never hides a space that is there.
    const listed = await spacesInPublicIndex(webId, root).catch(() => [] as string[]);
    const firstReadable = async () => {
      for (const at of listed) {
        const read = await readSpaceAt(at).catch((err) => {
          if (err instanceof PublishError && err.code === "expired") throw err;
          return null;
        });
        if (read) return read;
      }
      return readSpaceFile(root);
    };
    const found = await firstReadable().catch((err) => {
      if (err instanceof PublishError && err.code === "expired") throw err;
      console.warn("Could not read space.ttl:", err);
      return null;
    });
    if (found) {
      for (const k of Object.keys(draft)) delete (draft as Record<string, unknown>)[k];
      Object.assign(draft, found.draft);
    }
    // On the map is read too (#14): the map holds the file's address, and a stranger can read the file.
    // Readable by anyone, asked once: on the map needs it, and a space not on the map yet resumes from it (S5, #15).
    const readable = found ? await spaceIsPublic(found.url).catch(() => false) : false;
    const published = found ? await readPublished(found.url, async () => readable) : null;
    // Public and on the map but not in the index (a registration that failed before): list it now, quietly.
    if (found && published && !listed.includes(found.space)) listSpace(webId, root, found.url);
    // Home has written to this pod: its README section says what (#48). Quietly, and only if it changed.
    else if (found) void keepReadme(root);
    // The tree as the space's kind reads it: a tile of another kind is neither drawn nor checked.
    const kinded = forKind(tree!, found?.draft.kind);
    // A network's collective (#69), read once here for its tile's done check. A 401 there is the error view's "sign in
    // again", like the space file's; anything else (a 403 included) costs the tile's done, and the tile says why.
    const collective: CollectiveState | null = kinded.tiles.some((t) => t.act === "welcome")
      ? await readCollective(root).catch((err) => {
          if (err instanceof PublishError && err.code === "expired") throw err;
          console.warn("Could not read the network's collective:", err);
          return null;
        })
      : null;
    // Settings that can't be read cost the remembered fold, not the page.
    const [name, doneOnPod, settings] = await Promise.all([
      displayName(webId),
      readDone(kinded, { webId, podRoot: root, space: found?.space ?? null, spaceData: found?.draft ?? null, onMap: published !== null, collective }),
      readHomeSettings(root).catch((err): HomeSettings => {
        console.warn("Could not read settings/mom-home.ttl:", err);
        return { folded: null, seen: [] };
      }),
    ]);
    // The name the header shows, so the menu lists this WebID by it once another is signed in.
    identities.remember({ webId, name });
    // Just made in this tab (14.3 AC6): tile B says the pod is ready, once.
    // The one-shot "pod ready" panel is for an empty pod: once the space file is there, the pod speaks for itself.
    const made = takePodMade(webId);
    renderWorkbenchView(name, { webId, root, done: doneOnPod, settings, published: published && found ? { fileUrl: found.url, onMap: published } : null, onPod: found && !published && found.url === spaceFileUrl(root) ? { fileUrl: found.url, open: readable } : null, spaceText: found?.text ?? null }, found ? null : made);
  } catch (err) {
    renderErrorView(webId, err);
  }
}

function renderLoginView(message?: string): void {
  app.innerHTML = `
    <main class="screen stack">
      ${appHeader()}
      <h1>${esc(APP_NAME)}</h1>
      <p class="lead">
        Sign in with your pod's address, or with your WebID if you don't know
        which provider hosts it — it will be discovered from your profile.
      </p>
      <form id="login-form" class="stack">
        <div class="field">
          <label for="identifier">Pod or WebID</label>
          <input id="identifier" name="identifier" type="url"
                 value="${esc(DEFAULT_IDENTIFIER)}" required />
        </div>
        <div><button type="submit">Sign in</button></div>
      </form>
      ${message ? `<p class="error">${esc(message)}</p>` : ""}
      <p><button type="button" class="ghost" id="not-yet">Not on the map yet? Start here</button></p>
    </main>
  `;
  document.querySelector("#not-yet")!.addEventListener("click", () => renderOnboardingView());

  const form = document.querySelector<HTMLFormElement>("#login-form")!;
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const input = document.querySelector<HTMLInputElement>("#identifier")!;
    const button = form.querySelector("button")!;
    button.disabled = true;
    button.textContent = "Redirecting…";
    try {
      await loginWithIdentifier(input.value.trim());
    } catch (err) {
      renderLoginView(err instanceof Error ? err.message : String(err));
    }
  });

  focusView(app);
}

function renderLoadingView(webId: string): void {
  app.innerHTML = `
    <main class="screen stack">
      <h1 class="visually-hidden" data-view-title>Connecting</h1>
      <p class="lead">Signed in as <code>${esc(webId)}</code>.</p>
      ${renderPending("Looking for your pod…")}
    </main>
  `;
  focusView(app);
}

/**
 * Pod discovery failed — which, on a pod app, is a routine outcome rather than
 * an exceptional one, and never the user's mistake.
 *
 * Rendered by `renderError` rather than by hand so it cannot become a dead end:
 * the component refuses an error state that offers no way forward. An expired
 * session is the common case here and it has a real answer — sign in again —
 * so the copy says that rather than leaving someone staring at a status code.
 */
function renderErrorView(webId: string, err: unknown): void {
  // The space-file read (#11) says "expired" in its own words; same answer as the kit's 401/403.
  const ended = isAuthError(err) || (err instanceof PublishError && err.code === "expired");
  app.innerHTML = `
    <main class="screen stack">
      ${renderError({
        title: ended ? "Your session ended" : "Could not reach your pod",
        detail: describePodError(err),
        recovery: ended
          ? "Nothing was lost — your work is in the pod, not in this tab. Signing in again brings it back."
          : "Your pod is unaffected. This is about reaching it from here, not about what is in it.",
        action: { label: "Sign in again", id: "logout" },
        technical: err instanceof Error ? err.message : String(err),
      })}
      <p class="meta">Signed in as <code>${esc(webId)}</code>.</p>
    </main>
  `;
  document.querySelector<HTMLButtonElement>("#logout")!.addEventListener("click", async () => {
    // Not leave(): what was typed before signing in was never published, and goes along to the next sign-in.
    forgetPerson();
    await logout();
    renderLoginView();
  });

  focusView(app);
}

/**
 * The tree didn't load or didn't parse (AC2): never a blank map. Nothing the
 * coordinator typed is at stake yet; the tree is ours, so the copy says so.
 */
function renderTreeErrorView(err: unknown): void {
  app.innerHTML = `
    <main class="screen stack">
      ${appHeader()}
      ${renderError({
        title: "This page didn't load properly",
        detail: "The list of what you can do here didn't come through. That's on our side, not yours.",
        recovery: "Nothing you typed is lost. Try again in a minute; if it keeps happening, the map at mapsofmaking.org still works.",
        action: { label: "Try again", id: "retry" },
        technical: err instanceof Error ? err.message : String(err),
      })}
    </main>
  `;
  document.querySelector<HTMLButtonElement>("#retry")!.addEventListener("click", () => {
    void main();
  });
  focusView(app);
}

/**
 * "Report a problem" (src/report/): beside `#app`, so it is there on every screen, the ones that failed included.
 * Its settings are read apart from the rest: a report must not wait for the tree or the pod.
 */
let report: ReportHandle | null = null;
watchErrors();
void loadSettings().then((settings) => (report = mountReport({ settings, webId: () => currentWebId })));

trackInputModality();
main();
