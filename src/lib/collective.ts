/**
 * A network as a Solid collective (#69), read from its pod: `collective.ttl` that the backoffice reads (public),
 * the inbox where requests to join arrive, and the roster (private). Home only reads it. We set a collective up
 * with its network, in the backoffice (docs/decisions.md, 2026-12-16), where its requests are answered.
 *
 * Copied, not packaged (kit ADR 004), from solid-backoffice @ ea20fad:
 * - `src/lib/collective.ts`: `parseCollectiveConfig` with `explainParseError`, `KNOWN_PREFIXES`, `isFolderPath`
 *   and the `Collective` types, unchanged (the old `hs:` namespace is still read, as there);
 * - `src/invite.ts` `appLink`: the links' encoding (":" and "/" kept, the rest encoded).
 * A fix to the copied parts lands in the backoffice first.
 *
 * Rules this file keeps, each tested in collective.test.ts:
 *
 * 1. **Done is read from the pod, never stored**, and only on proof: `collective.ttl` at the pod root (else
 *    `config.ttl`, the layout before kit ADR 006 §10, which home wrote until 2026-12-15) parses, the roster and the
 *    inbox IT NAMES exist, and a stranger can read it (an invitation opens before sign-in). `sc:roster` is
 *    followed, never assumed.
 * 2. **Only a 404 is "missing".** A 401 (`expired`) or 403 (`no-control`) says nothing about existence
 *    (CLAUDE.md, Auth errors).
 * 3. **Only this pod is asked.** A collective naming a roster or an inbox on another server is refused, so the
 *    session's token never goes there.
 */
import { Parser, type Quad } from "n3";
import { BACKOFFICE_URL } from "../config";
import { authFetch } from "./auth";
import { PublishError, send } from "./publish";
import type { Draft } from "../workbench/previews";

type Fetch = (input: string, init?: RequestInit) => Promise<Response>;
const signedIn: Fetch = (url, init) => authFetch(url, init);

/* ── Copied from solid-backoffice @ ea20fad src/lib/vocab.ts (the terms this file reads) ──────────────── */

export const NS = {
  foaf: "http://xmlns.com/foaf/0.1/",
  org: "http://www.w3.org/ns/org#",
  ldp: "http://www.w3.org/ns/ldp#",
  rdf: "http://www.w3.org/1999/02/22-rdf-syntax-ns#",
  schema: "http://schema.org/",
  sc: "https://w3id.org/solid-collective/vocab#",
  hsLegacy: "https://pod.nicolasdb.eu/hyperscope/vocab#",
} as const;

const FOAF_NAME = NS.foaf + "name";
const INBOX = NS.ldp + "inbox";

/* ── Copied from solid-backoffice @ ea20fad src/lib/collective.ts ────────────────────────────────────── */

interface CollectiveBase {
  configUrl: string;
  /** The IRI members point at with `org:memberOf`, and the roster lists under. */
  group: string;
  name: string;
  /** The document listing `<group> foaf:member <WebID>`. Readable by members only. */
  roster: string;
  /** Where `as:Join` and `as:Announce` go. Signed-in agents may Append. */
  inbox: string;
  suggestedFolder?: string;
  /** The welcome screen's title for people it invites (`schema:slogan`), when it has exactly one. */
  slogan?: string;
  /** The paragraph under it (`schema:description`), when it has exactly one. */
  description?: string;
}

export type Collective = CollectiveBase &
  (
    | { sharing: true; agent: string }
    | { sharing: false; agent?: string }
  );

function parse(turtle: string, base: string): Quad[] {
  return new Parser({ baseIRI: base }).parse(turtle);
}

function objectsOf(quads: Quad[], subject: string, predicate: string): string[] {
  return quads
    .filter((q) => q.subject.value === subject && q.predicate.value === predicate)
    .map((q) => q.object.value);
}

/** The prefix line a config.ttl needs for each namespace it may use. */
const KNOWN_PREFIXES: Record<string, string> = {
  sc: NS.sc,
  hs: NS.hsLegacy,
  foaf: NS.foaf,
  ldp: NS.ldp,
  schema: NS.schema,
  org: NS.org,
  rdf: NS.rdf,
};

/**
 * Parse errors say what the parser saw; for a missing prefix, also say the
 * line that fixes it (typically `schema:` added for the welcome words).
 */
function explainParseError(err: unknown, configUrl: string): Error {
  const message = err instanceof Error ? err.message : String(err);
  const prefix = /Undefined prefix "(\w+):"/.exec(message)?.[1];
  const fix = prefix && KNOWN_PREFIXES[prefix]
    ? ` Add this line at the top of the file: @prefix ${prefix}: <${KNOWN_PREFIXES[prefix]}> .`
    : "";
  return new Error(`${configUrl} is not valid Turtle: ${message}.${fix}`);
}

/**
 * Parses a collective's `config.ttl`. Throws, naming what is wrong, rather
 * than filling a default: a guessed agent WebID is a grant to the wrong party.
 *
 * Both namespaces are read (solid-kit ADR 006 §7): `sc:` and the old `hs:`.
 * A collective typed only `hs:Collective` is read exactly as before: its
 * agent and its folder are required, and sharing is on. One typed
 * `sc:Collective` shares only with `sc:feature sc:Sharing`. A term given in
 * both namespaces (`sc:agent` and `hs:agent`) is refused, not merged: which
 * one is meant cannot be told, and for the agent a guess is a grant.
 */
export function parseCollectiveConfig(turtle: string, configUrl: string, expected?: string): Collective {
  let quads: Quad[];
  try {
    quads = parse(turtle, configUrl);
  } catch (err) {
    throw explainParseError(err, configUrl);
  }
  const typed = (type: string) =>
    quads.filter((q) => q.predicate.value === NS.rdf + "type" && q.object.value === type).map((q) => q.subject.value);
  const declared = [...new Set([...typed(NS.sc + "Collective"), ...typed(NS.hsLegacy + "Collective")])];
  const subject = expected ? declared.find((d) => d === expected) : declared[0];
  if (!subject) {
    throw new Error(`${configUrl} declares no sc:Collective${expected ? ` named ${expected}` : ""}.`);
  }
  if (!expected && declared.length > 1) {
    throw new Error(`${configUrl} declares several collectives; use the address of one of them.`);
  }
  // Typed in the old namespace only: read as before §7.
  const legacy = !typed(NS.sc + "Collective").includes(subject);

  /** A term's values, from whichever namespace gives it, and its name in errors. */
  const term = (current: string, old: string): { values: string[]; label: string } => {
    const now = objectsOf(quads, subject, NS.sc + current);
    const before = objectsOf(quads, subject, NS.hsLegacy + old);
    if (now.length && before.length) {
      throw new Error(
        `${configUrl} gives both sc:${current} and hs:${old}: keep sc:${current} only. ` +
          "Which one is meant cannot be guessed (solid-kit ADR 006 §7)."
      );
    }
    return { values: now.length ? now : before, label: before.length || (legacy && !now.length) ? `hs:${old}` : `sc:${current}` };
  };
  const exactlyOne = ({ values, label }: { values: string[]; label: string }, why = ""): string => {
    if (values.length !== 1) throw new Error(`${configUrl}: ${why}expected exactly one ${label}, found ${values.length}.`);
    return values[0];
  };
  const atMostOne = ({ values, label }: { values: string[]; label: string }): string | undefined => {
    if (values.length > 1) throw new Error(`${configUrl}: expected at most one ${label}, found ${values.length}.`);
    return values[0];
  };
  const one = (predicate: string, label: string): string => exactlyOne({ values: objectsOf(quads, subject, predicate), label });

  // `sc:feature` is new with §7: the old namespace never had one.
  const sharing = legacy || objectsOf(quads, subject, NS.sc + "feature").includes(NS.sc + "Sharing");
  const agentTerm = term("agent", "agent");
  const folderTerm = term("suggestedFolder", "bundleFolder");
  const agent = sharing
    ? exactlyOne(agentTerm, legacy ? "" : "sc:feature sc:Sharing needs an agent: ")
    : atMostOne(agentTerm);
  // The old namespace required the folder; it stays required there.
  const suggestedFolder = legacy ? exactlyOne(folderTerm) : atMostOne(folderTerm);
  if (suggestedFolder !== undefined && !isFolderPath(suggestedFolder)) {
    throw new Error(`${configUrl}: ${folderTerm.label} must be a folder path like "output2/hyperscope/".`);
  }

  // Presentation only, so a repeated one is ignored rather than refused:
  // no grant depends on it (docs/reference/collective-files.md#welcome-copy).
  // schema.org is written with http:// or https://; both are read.
  const optional = (term: string): string | undefined => {
    const values = [NS.schema, "https://schema.org/"]
      .flatMap((ns) => objectsOf(quads, subject, ns + term))
      .map((v) => v.trim())
      .filter(Boolean);
    return values.length === 1 ? values[0] : undefined;
  };
  const slogan = optional("slogan");
  const description = optional("description");

  const base: CollectiveBase = {
    configUrl,
    group: subject,
    name: one(FOAF_NAME, "foaf:name"),
    roster: exactlyOne(term("roster", "roster")),
    inbox: one(INBOX, "ldp:inbox"),
    ...(suggestedFolder !== undefined ? { suggestedFolder } : {}),
    ...(slogan ? { slogan } : {}),
    ...(description ? { description } : {}),
  };
  if (sharing && agent !== undefined) return { ...base, sharing: true, agent };
  return { ...base, sharing: false, ...(agent !== undefined ? { agent } : {}) };
}

/**
 * A relative folder path inside the member's pod, such as "output2/hyperscope/":
 * plain segments, ending in "/". No "..", no ".", no absolute path — the config
 * is someone else's file, and it decides where the member's app creates a folder.
 */
function isFolderPath(value: string): boolean {
  if (!value.endsWith("/")) return false;
  const segments = value.slice(0, -1).split("/");
  return segments.every((seg) => /^[A-Za-z0-9_-][A-Za-z0-9._-]*$/.test(seg) && seg !== "." && seg !== "..");
}

/* ── Home's own: the links to the backoffice, and reading the pod ─────────────────────────────────────── */

/** An address in a link to the backoffice, as its `appLink` encodes it: ":" and "/" stay (RFC 3986 allows them in a query). */
const inQuery = (address: string) => encodeURIComponent(address).replace(/%3A/gi, ":").replace(/%2F/gi, "/");

/** The invitation: the backoffice, `?collective=` and the address of the file that describes the collective. */
export function inviteLink(configUrl: string): string {
  return `${BACKOFFICE_URL}/?collective=${inQuery(configUrl)}`;
}

/** What a collective needs besides its file parsing: its roster, its inbox, and that file readable by anyone. */
export type Part = "roster" | "inbox" | "public";

export type CollectiveState =
  /** Neither `collective.ttl` nor `config.ttl` at the pod root (404): the network isn't a collective yet. */
  | { state: "none" }
  /** The file is there and something it needs is missing, whoever wrote it: said, and finished with us. */
  | { state: "incomplete"; configUrl: string; collective: Collective; missing: Part[] }
  /** It parses, its roster and inbox exist, and a stranger can read it: the tile is done. */
  | { state: "done"; configUrl: string; collective: Collective; link: string };

const withRoot = (podRoot: string) => (podRoot.endsWith("/") ? podRoot : podRoot + "/");
/**
 * The files a collective may be described in, in the order a pod root is searched (kit ADR 006 §10, the
 * backoffice's `ENTRY_FILES`): `collective.ttl` first. Once a collective has moved, its old `config.ttl` holds
 * only a note saying where it went, with no collective in it.
 */
const entryUrlsOf = (podRoot: string) => ["collective.ttl", "config.ttl"].map((name) => new URL(name, withRoot(podRoot)).href);
const stranger: Fetch = (u, i) => fetch(u, i);

/** Inside this pod: same origin, under its root. The session's token is never sent anywhere else. */
const inPod = (url: string, root: string) => {
  try {
    const u = new URL(url);
    const r = new URL(root);
    return u.origin === r.origin && u.pathname.startsWith(r.pathname) && !u.hash && !u.search;
  } catch {
    return false;
  }
};

/**
 * A read's failure: 401 is the session (never "missing"); 403 is this account not allowed, which signing in
 * again won't change (as hours.ts `fail`); anything else is the pod saying no.
 */
function readFailure(res: Response, what: string): PublishError {
  if (res.status === 401) return new PublishError("expired", `${what}: the pod refused this session (401).`, 401);
  if (res.status === 403) return new PublishError("no-control", `${what}: this account may not read it (403).`, 403);
  return new PublishError("refused", `${what} (${res.status}).`, res.status);
}

/** Whether a resource is there: true, false on a 404 only; a 401/403 or any other refusal throws. */
async function exists(url: string, fetchImpl: Fetch): Promise<boolean> {
  const res = await send(fetchImpl, url, { method: "HEAD" });
  if (res.status === 404) return false;
  if (!res.ok) throw readFailure(res, `Could not check ${url}`);
  return true;
}

/** What a stranger gets: no session, no cookie, exactly 200 with no redirect, and it reads as a collective. */
async function readableByAnyone(configUrl: string, anonFetch: Fetch): Promise<boolean> {
  try {
    const res = await send(anonFetch, configUrl, { headers: { Accept: "text/turtle" }, credentials: "omit" });
    if (res.status !== 200 || res.redirected) return false;
    parseCollectiveConfig(await res.text(), configUrl);
    return true;
  } catch {
    // No answer (or the browser blocked it) proves nothing public: an invitation would not open either.
    return false;
  }
}

/**
 * What the pod says about the network as a collective, read now, signed in, from `collective.ttl` or, when there is
 * none (a 404, nothing else), `config.ttl`; then that file once more as a stranger (an invitation is opened
 * before sign-in). Throws a PublishError: `expired` on a 401, `no-control` on a 403 (never read as
 * "missing"), `unreadable` when the file is there and can't be used (it doesn't parse, or names a roster
 * or an inbox outside this pod), `unreachable`, `refused`.
 */
export async function readCollective(podRoot: string, fetchImpl: Fetch = signedIn, anonFetch: Fetch = stranger): Promise<CollectiveState> {
  const root = withRoot(podRoot);
  let found: { configUrl: string; res: Response } | null = null;
  for (const url of entryUrlsOf(root)) {
    const answer = await send(fetchImpl, url, { headers: { Accept: "text/turtle" } });
    if (answer.status === 404) continue;
    if (!answer.ok) throw readFailure(answer, `Could not read ${url.slice(root.length)}`);
    found = { configUrl: url, res: answer };
    break;
  }
  if (!found) return { state: "none" };
  const { configUrl, res } = found;
  let collective: Collective;
  try {
    collective = parseCollectiveConfig(await res.text(), configUrl);
  } catch (err) {
    throw new PublishError("unreadable", (err as Error).message);
  }
  for (const [part, url] of [["roster", collective.roster], ["inbox", collective.inbox]] as const) {
    if (!inPod(url, root)) throw new PublishError("unreadable", `${configUrl} names a ${part} outside this pod (${url}): left alone.`);
  }
  const [roster, inbox, open] = await Promise.all([
    exists(collective.roster, fetchImpl),
    exists(collective.inbox, fetchImpl),
    readableByAnyone(configUrl, anonFetch),
  ]);
  const missing: Part[] = [...(roster ? [] : ["roster" as const]), ...(inbox ? [] : ["inbox" as const]), ...(open ? [] : ["public" as const])];
  if (missing.length) return { state: "incomplete", configUrl, collective, missing };
  return { state: "done", configUrl, collective, link: inviteLink(configUrl) };
}

/**
 * The WebIDs the roster lists, read now with the owner's session, or null when it can't be read (refused, no
 * answer, not Turtle): the caller then says less, never "not a member". Listed under the collective's IRI, or
 * the one it had before its move, `config.ttl` with the same fragment (solid-backoffice v0.6.1 `parseRoster`,
 * `movedFrom`).
 *
 * The roster is private. Only this pod is asked, a redirect is not followed, no copy is kept (`send` is no-store),
 * and the warnings say nothing it holds: a Turtle error quotes the file, so it isn't passed on.
 */
export async function readRoster(collective: Collective, podRoot: string, fetchImpl: Fetch = signedIn): Promise<ReadonlySet<string> | null> {
  const root = withRoot(podRoot);
  if (!inPod(collective.roster, root)) return null;
  const names = [collective.group];
  const [now, before] = entryUrlsOf(root);
  if (collective.configUrl === now) names.push(before + new URL(collective.group).hash);
  try {
    const res = await send(fetchImpl, collective.roster, { headers: { Accept: "text/turtle" }, redirect: "error" });
    if (!res.ok) {
      console.warn(`The network's roster could not be read (${res.status}).`);
      return null;
    }
    const quads = parse(await res.text(), collective.roster);
    return new Set(names.flatMap((name) => objectsOf(quads, name, NS.foaf + "member")));
  } catch {
    console.warn("The network's roster could not be read.");
    return null;
  }
}

/** The description written in the backoffice, on one line as tile A's field; "" when there is none. */
export const collectiveDescription = (read: CollectiveState | null): string =>
  !read || read.state === "none" ? "" : (read.collective.description?.replace(/\s+/g, " ").trim() ?? "");

/**
 * A network that signs in with no space file yet: tile A's empty description is filled from its collective's, the
 * one written in the backoffice (docs/decisions.md, 2026-12-23). True when it was.
 *
 * Only a network's draft, or an empty one (which then becomes a network's: this pod holds a collective). A space
 * being described on this pod keeps its words, and so does a description already typed. On one line, as the field.
 */
export function describeFromCollective(draft: Draft, read: CollectiveState | null): boolean {
  if (draft.description?.trim()) return false;
  if (draft.kind !== "network" && Object.keys(draft).length) return false;
  const description = collectiveDescription(read);
  if (!description) return false;
  draft.kind = "network";
  draft.description = description;
  return true;
}
