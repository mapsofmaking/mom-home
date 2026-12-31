/**
 * A network's own list of its members: read from a CSV or pasted text, kept in the network's pod.
 *
 * It is a working list, not a membership: nobody is a member until they ask to join and the network says yes (the
 * roster, collective.ts). It holds other people's addresses, so it is private, and that is checked rather than
 * assumed: the file is made empty, read back as a stranger, and filled only when the stranger is refused. Every
 * later write checks again first. Nothing here is sent to the map.
 *
 * No line is dropped unseen: `parseMembers` names the lines it left out, and those it read only in part.
 */
import { DataFactory, Parser, Writer } from "n3";
import { SESSION_ID } from "../config";
import { authFetch } from "./auth";
import { updateDocument } from "./conditional";
import { NS } from "./collective";
import { PublishError, send } from "./publish";

const { literal, namedNode, quad } = DataFactory;
type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

export interface Listed {
  name: string;
  city: string;
  country: string;
  website: string;
  email: string;
}

export interface ParsedMembers {
  entries: Listed[];
  /** Lines with no name, left out (1 is the first line of the file). */
  skipped: number[];
  /** Lines kept without a website or an email that couldn't be read. */
  partial: number[];
}

/** Refused whole rather than cut: a list missing its end looks complete. */
export const MAX_MEMBERS = 2000;
export const MAX_BYTES = 1024 * 1024;

export type ListProblem = "too-big" | "not-text" | "public" | "unreadable";
export class MemberListError extends Error {
  readonly code: ListProblem;
  constructor(code: ListProblem, message: string) {
    super(message);
    this.code = code;
    this.name = "MemberListError";
  }
}

/** Without case, accents or punctuation: "Fab-Lab Genève" and "fab lab geneve" are the same. */
export const fold = (text: string) =>
  text.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

/** Two lines about the same member: same name, same town. */
export const keyOf = (m: Pick<Listed, "name" | "city">) => `${fold(m.name)}|${fold(m.city)}`;

/** Column names people use (English, French, Dutch, German), and the team's import script (`seed_csv.py`). */
const COLUMNS: Record<keyof Listed, string[]> = {
  name: ["name", "nom", "naam", "space", "space name", "makerspace", "fablab", "fab lab", "lab", "member", "membre", "lid", "organisation", "organization", "title"],
  city: ["city", "town", "ville", "stad", "gemeente", "plaats", "stadt", "ort", "locality", "commune"],
  country: ["country", "country code", "pays", "land"],
  website: ["website", "url", "web", "site", "site web", "web site", "homepage", "link", "webseite"],
  email: ["email", "e mail", "mail", "contact email", "courriel", "email address", "contact"],
};

/** The cells of each line, quotes and line breaks inside quotes read as a spreadsheet writes them. */
function cellsOf(text: string): { line: number; cells: string[] }[] {
  const first = text.split(/\r\n|\r|\n/).find((l) => l.trim()) ?? "";
  const unquoted = first.replace(/"[^"]*"/g, "");
  const count = (d: string) => unquoted.split(d).length;
  const delimiter = ["\t", ";", ","].reduce((best, d) => (count(d) > count(best) ? d : best), ",");
  const rows: { line: number; cells: string[] }[] = [];
  let cells: string[] = [];
  let cell = "";
  let quoted = false;
  let line = 1;
  let started = 1;
  const endRow = () => {
    cells.push(cell.trim());
    if (cells.some(Boolean)) rows.push({ line: started, cells });
    cells = [];
    cell = "";
  };
  const source = text.replace(/\r\n?/g, "\n");
  for (let i = 0; i < source.length; i++) {
    const c = source[i];
    if (c === "\n") line++;
    if (quoted) {
      if (c !== '"') cell += c;
      else if (source[i + 1] === '"') cell += source[++i];
      else quoted = false;
    } else if (c === '"' && !cell.trim()) {
      quoted = true;
      cell = "";
    } else if (c === delimiter) {
      cells.push(cell.trim());
      cell = "";
    } else if (c === "\n") {
      endRow();
      started = line;
    } else cell += c;
  }
  endRow();
  return rows;
}

const looksEmail = (s: string) => /^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/.test(s);
const looksWeb = (s: string) => /^(https?:\/\/|www\.)\S+$/i.test(s);

function website(typed: string): string | null {
  try {
    const u = new URL(/^[a-z][a-z0-9+.-]*:/i.test(typed) ? typed : `https://${typed}`);
    return /^https?:$/.test(u.protocol) && u.hostname.includes(".") && !u.username ? u.href : null;
  } catch {
    return null;
  }
}

/** The columns a first line names, or null when it is already a member. */
function headerOf(cells: string[]): Partial<Record<keyof Listed, number>> | null {
  const found: Partial<Record<keyof Listed, number>> = {};
  if (cells.some((c) => looksEmail(c) || looksWeb(c))) return null;
  cells.forEach((c, i) => {
    const field = (Object.keys(COLUMNS) as (keyof Listed)[]).find((f) => COLUMNS[f].includes(fold(c)));
    if (field && found[field] === undefined) found[field] = i;
  });
  if (!Object.keys(found).length) return null;
  // A heading this doesn't know ("Lab or group"), beside ones it does: the first column left is the name.
  if (found.name === undefined) {
    const taken = new Set(Object.values(found));
    const free = cells.findIndex((c, i) => c && !taken.has(i));
    if (free >= 0) found.name = free;
  }
  return found.name === undefined ? null : found;
}

/** A line with no heading above it: the name first, then what each cell looks like. */
function guess(cells: string[]): Listed {
  const [name = "", ...rest] = cells;
  const words = rest.filter((c) => c && !looksEmail(c) && !looksWeb(c) && !/^[\d\s.,+-]+$/.test(c));
  return { name, city: words[0] ?? "", country: words[1] ?? "", website: rest.find(looksWeb) ?? "", email: rest.find(looksEmail) ?? "" };
}

export function parseMembers(text: string): ParsedMembers {
  if (text.startsWith("PK\u0003\u0004") || text.includes("\u0000")) throw new MemberListError("not-text", "This is not a text file.");
  const rows = cellsOf(text.replace(/^\uFEFF/, ""));
  const header = rows.length ? headerOf(rows[0].cells) : null;
  const out: ParsedMembers = { entries: [], skipped: [], partial: [] };
  const read: Listed[] = [];
  for (const { line, cells } of header ? rows.slice(1) : rows) {
    const at = (f: keyof Listed) => (header?.[f] !== undefined ? cells[header[f]!] ?? "" : "");
    const raw = header ? { name: at("name"), city: at("city"), country: at("country"), website: at("website"), email: at("email") } : guess(cells);
    if (!fold(raw.name)) {
      out.skipped.push(line);
      continue;
    }
    const web = raw.website ? website(raw.website) : "";
    const mail = raw.email.replace(/^mailto:/i, "");
    const mailOk = !mail || looksEmail(mail);
    if (web === null || !mailOk) out.partial.push(line);
    read.push({ ...raw, website: web ?? "", email: mailOk ? mail : "" });
  }
  out.entries = mergeMembers([], read);
  if (out.entries.length > MAX_MEMBERS) throw new MemberListError("too-big", `More than ${MAX_MEMBERS} members.`);
  return out;
}

/** The text of a chosen file: UTF-8, else what Excel on Windows writes. */
export async function readListFile(file: Blob): Promise<string> {
  if (file.size > MAX_BYTES) throw new MemberListError("too-big", `More than ${MAX_BYTES} bytes.`);
  const bytes = await file.arrayBuffer();
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("windows-1252").decode(bytes);
  }
}

/** `next` added to `now`: a member already there gains what the new line says, and loses nothing. */
export function mergeMembers(now: readonly Listed[], next: readonly Listed[]): Listed[] {
  const byKey = new Map(now.map((m) => [keyOf(m), m]));
  for (const m of next) {
    const before = byKey.get(keyOf(m));
    byKey.set(keyOf(m), before
      ? { ...before, country: m.country || before.country, website: m.website || before.website, email: m.email || before.email }
      : m);
  }
  return [...byKey.values()];
}

/* ── On the pod ───────────────────────────────────────────────────────────────────────────────────────── */

const LISTED = NS.schema + "Organization";
const FIELDS: Record<keyof Listed, string> = {
  name: NS.schema + "name",
  city: NS.schema + "addressLocality",
  country: NS.schema + "addressCountry",
  website: NS.schema + "url",
  email: NS.schema + "email",
};
const FIELD_NAMES = Object.keys(FIELDS) as (keyof Listed)[];

export const memberListUrl = (podRoot: string) =>
  new URL(`settings/${SESSION_ID}-members.ttl`, podRoot.endsWith("/") ? podRoot : podRoot + "/").href;

export function serializeList(list: readonly Listed[], url: string): string {
  const writer = new Writer({ prefixes: { schema: NS.schema } });
  list.forEach((m, i) => {
    const s = namedNode(`${url}#m${i + 1}`);
    writer.addQuad(quad(s, namedNode(NS.rdf + "type"), namedNode(LISTED)));
    for (const f of FIELD_NAMES) {
      if (m[f]) writer.addQuad(quad(s, namedNode(FIELDS[f]), f === "website" ? namedNode(m[f]) : literal(m[f])));
    }
  });
  let out = "";
  writer.end((_err, result) => (out = result ?? ""));
  return "# The members you listed in Maps of Making home. Private to you. Change it from the app.\n" + out;
}

export function parseList(turtle: string, url: string): Listed[] {
  let quads;
  try {
    quads = new Parser({ baseIRI: url }).parse(turtle);
  } catch (err) {
    throw new MemberListError("unreadable", `${url} is not valid Turtle: ${(err as Error).message}`);
  }
  const subjects = quads.filter((q) => q.predicate.value === NS.rdf + "type" && q.object.value === LISTED).map((q) => q.subject.value);
  // Something is there, but no list of ours: rewriting it would destroy it.
  if (quads.length && !subjects.length) throw new MemberListError("unreadable", `${url} holds no list; left as it is.`);
  const value = (s: string, f: keyof Listed) => quads.find((q) => q.subject.value === s && q.predicate.value === FIELDS[f])?.object.value ?? "";
  return [...new Set(subjects)]
    .map((s) => Object.fromEntries(FIELD_NAMES.map((f) => [f, value(s, f)])) as unknown as Listed)
    .filter((m) => m.name)
    // Shown as a link: only a web address, whoever wrote the file.
    .map((m) => ({ ...m, website: m.website ? website(m.website) ?? "" : "" }));
}

const refused = (res: Response, what: string) =>
  res.status === 401 ? new PublishError("expired", `${what} (401).`, 401)
    : res.status === 403 ? new PublishError("no-control", `${what} (403).`, 403)
      : new PublishError("refused", `${what} (${res.status}).`, res.status);

/** The list as the pod holds it now; none yet: empty. */
export async function readMemberList(podRoot: string): Promise<Listed[]> {
  const url = memberListUrl(podRoot);
  const res = await send((u, i) => authFetch(u, i), url, { headers: { Accept: "text/turtle" } });
  if (res.status === 404) return [];
  if (!res.ok) throw refused(res, `Could not read ${url}`);
  return parseList(await res.text(), url);
}

/** Throws unless a stranger is refused the file. No answer proves nothing, so it throws too. */
async function assertPrivate(url: string, anonFetch: Fetch): Promise<void> {
  const res = await send(anonFetch, url, { credentials: "omit" });
  if (res.ok) throw new MemberListError("public", `${url} can be read by anyone.`);
  if (res.status !== 401 && res.status !== 403) throw refused(res, `Could not check who can read ${url}`);
}

/**
 * One change to the list, in one conditional write; returns the list as written. `change` gets the list on the pod
 * now and must be repeatable (conditional.ts). The first time, the file is made empty: see the top of this file.
 */
export async function changeMemberList(
  podRoot: string,
  change: (now: Listed[]) => Listed[],
  anonFetch: Fetch = (u, i) => fetch(u, i)
): Promise<Listed[]> {
  const url = memberListUrl(podRoot);
  const signedIn: Fetch = (u, i) => authFetch(u, i);
  const there = await send(signedIn, url, { method: "HEAD" });
  if (there.status === 404) {
    const made = await send(signedIn, url, {
      method: "PUT",
      headers: { "Content-Type": "text/turtle", "If-None-Match": "*" },
      body: serializeList([], url),
    });
    // 412: another tab made it meanwhile, which is as good.
    if (!made.ok && made.status !== 412) throw refused(made, `Could not create ${url}`);
  } else if (!there.ok) throw refused(there, `Could not reach ${url}`);
  await assertPrivate(url, anonFetch);
  let written: Listed[] = [];
  try {
    await updateDocument(url, (text) => {
      written = change(parseList(text, url));
      if (written.length > MAX_MEMBERS) throw new MemberListError("too-big", `More than ${MAX_MEMBERS} members.`);
      return serializeList(written, url);
    });
  } catch (err) {
    const status = (err as { status?: number }).status;
    if (status === 401) throw new PublishError("expired", (err as Error).message, 401);
    if (status === 403) throw new PublishError("no-control", (err as Error).message, 403);
    throw err;
  }
  return written;
}
