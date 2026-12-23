/**
 * Step 3 of "Put it on the map" (Story 14.4 AC4, #13): the space file's address
 * goes to the map's own register endpoint, through home's `/api/` proxy (same
 * origin, the gateway forwards it to the map), and the pin is then read back from
 * the map: the coordinator sees where the map put them, never a drawing of where
 * home thinks they are.
 *
 * The map registers at once but redraws in the background, so the pin can lag a
 * few seconds behind the answer: it is asked for again, briefly, and a pin that
 * hasn't come yet is not a failure (the space is registered; the map shows it soon).
 *
 * Registering twice is harmless: the map recognises the address it already holds
 * (`register-url` dedups by endpoint), so a retry never makes a second space.
 */
import { PublishError } from "./publish";

type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

/** Registering fetches and checks the file from the map's side: slower than a pod write. */
export const REGISTER_TIMEOUT_MS = 45_000;
/** How long the pin is waited for, and how often it is asked. */
export const PIN_WAIT_MS = 30_000;
export const PIN_EVERY_MS = 2_000;

export interface Pin {
  id: string;
  name: string;
  lat: number;
  lon: number;
  city: string;
  country: string;
  /** The card's opening hours as the map holds them ("" when none). */
  hours: string;
  /** The card's address as the map shows it ("" when none). */
  address: string;
  /** The address the card's logo is drawn from ("" when none; 14.6 S6, #41). */
  logo: string;
}

export interface OnMap {
  /** The map's id for the space: `?space=<id>` opens it. */
  id: string;
  /** The map's own link to the space, focused on its pin with its card open. */
  link: string;
  /** The pin as the map draws it; null when the map hasn't redrawn yet. */
  pin: Pin | null;
}

const MAP = "https://mapsofmaking.org/";
export const mapLink = (id: string) => `${MAP}?space=${encodeURIComponent(id)}`;

async function ask(fetchImpl: Fetch, url: string, init: RequestInit, ms: number): Promise<Response> {
  try {
    return await fetchImpl(url, { ...init, cache: "no-store", signal: AbortSignal.timeout(ms) });
  } catch (err) {
    throw new PublishError("unreachable", `The map did not answer: ${(err as Error).message}`);
  }
}

/**
 * The map's id from its answer's IRI: `urn:mak:space/<id>`, or a network's `urn:mak:network/<slug>`,
 * whose id is `network_<slug>` (map M1, 2026-11-19).
 */
export function idFromSpaceUri(uri: unknown): string | null {
  if (typeof uri !== "string") return null;
  const space = /^urn:mak:space\/([A-Za-z0-9_-]{1,64})$/.exec(uri)?.[1];
  if (space) return space;
  const network = /^urn:mak:network\/([A-Za-z0-9-]{1,56})$/.exec(uri)?.[1];
  return network ? `network_${network}` : null;
}

/** The id the map answers with (`id`, map M1); the IRI's when it gives none or one that isn't plain. */
export function idFromAnswer(body: { id?: unknown; space_uri?: unknown }): string | null {
  if (typeof body.id === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(body.id)) return body.id;
  return idFromSpaceUri(body.space_uri);
}

/** A web address, or null: what the map says is only ever shown and fetched as one. */
const webAddress = (v: unknown): string | null => (typeof v === "string" && /^https?:\/\/\S+$/i.test(v) ? v : null);

/** The map's 409s that mean "the old file doesn't name this address in `mom.movedTo` yet" (map #85). */
const MOVE_UNPROVEN = new Set(["moved_to_missing", "moved_to_mismatch", "replaces_unreachable"]);

/**
 * Registers the file's address on the map. Throws `map-refused` (the map read the file and said no) or `map-down`.
 * `replaces` (#87): the old file this one takes over; the map moves its record here once that file holds
 * `"mom": { "movedTo": <fileUrl> }`, and keeps the same id and pin.
 */
export async function registerOnMap(fileUrl: string, fetchImpl: Fetch = (u, i) => fetch(u, i), replaces?: string): Promise<string> {
  const res = await ask(
    fetchImpl,
    "/api/register-url",
    { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(replaces ? { url: fileUrl, replaces } : { url: fileUrl }) },
    REGISTER_TIMEOUT_MS
  );
  if (res.status === 422) {
    throw new PublishError("map-refused", `The map read the file and did not take it (422): ${await res.text().catch(() => "")}`, 422);
  }
  // 409 (map #85): a name the map holds from another address (it says which, `replaces`), or a move it can't
  // prove yet; any other 409 is the map saying no, never the map being down.
  if (res.status === 409) {
    const said = (await res.json().catch(() => null)) as { detail?: { error?: unknown; replaces?: unknown; review?: unknown } } | null;
    const error = said?.detail?.error;
    if (error === "name_taken") {
      const from = webAddress(said?.detail?.replaces);
      const asked = said?.detail?.review;
      const review = asked === "pending" || asked === "refused" ? asked : null;
      throw new PublishError("map-name-taken", "The map holds a space of that name from another address (409 name_taken).", 409, [], null, from, review);
    }
    if (replaces && typeof error === "string" && MOVE_UNPROVEN.has(error)) {
      throw new PublishError("map-move-unproven", `The map can't prove the move yet (409 ${error}).`, 409, [], null, replaces);
    }
    throw new PublishError("map-refused", `The map did not take the file (409): ${String(said?.detail?.error ?? "")}`, 409);
  }
  if (!res.ok) throw new PublishError("map-down", `The map's register answered ${res.status}.`, res.status);
  let body: { id?: unknown; space_uri?: unknown };
  try {
    body = await res.json();
  } catch {
    throw new PublishError("map-down", "The map's register answered something that isn't JSON.", res.status);
  }
  const id = idFromAnswer(body);
  if (!id) throw new PublishError("map-down", `The map's register gave no space id (${String(body.space_uri)}).`, res.status);
  return id;
}

/** The pin as the map draws it, or null while the map hasn't redrawn. */
export async function readPin(id: string, fetchImpl: Fetch = (u, i) => fetch(u, i)): Promise<Pin | null> {
  const res = await ask(fetchImpl, `/api/space/${encodeURIComponent(id)}/pin`, { headers: { Accept: "application/json" } }, 10_000);
  if (res.status === 404) return null;
  if (!res.ok) throw new PublishError("map-down", `The map's pin answered ${res.status}.`, res.status);
  const p = (await res.json()) as Partial<Pin> & { opening_hours?: unknown; address?: unknown; logo?: unknown };
  if (typeof p.lat !== "number" || typeof p.lon !== "number") return null;
  const hours = typeof p.opening_hours === "string" ? p.opening_hours : "";
  const address = typeof p.address === "string" ? p.address : "";
  // Only a web address is a logo: the card draws it with <img>, never anything else.
  const logo = typeof p.logo === "string" && /^https?:\/\//i.test(p.logo) ? p.logo : "";
  return { id, name: p.name ?? "", lat: p.lat, lon: p.lon, city: p.city ?? "", country: p.country ?? "", hours, address, logo };
}

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Registers, then waits briefly for the pin. A pin that is late is not a failure. */
export async function putOnMap(
  fileUrl: string,
  fetchImpl: Fetch = (u, i) => fetch(u, i),
  wait = { total: PIN_WAIT_MS, every: PIN_EVERY_MS },
  replaces?: string
): Promise<OnMap> {
  const id = await registerOnMap(fileUrl, fetchImpl, replaces);
  const until = Date.now() + wait.total;
  let pin: Pin | null = null;
  for (;;) {
    try {
      pin = await readPin(id, fetchImpl);
    } catch {
      pin = null; // the registration stands; a pin that can't be read now shows on the map later
    }
    if (pin || Date.now() + wait.every > until) break;
    await pause(wait.every);
  }
  return { id, link: mapLink(id), pin };
}

/** The map's id for a space file's address, or null when the map doesn't hold it (#14: tile B done from the pod). */
export async function lookupOnMap(fileUrl: string, fetchImpl: Fetch = (u, i) => fetch(u, i)): Promise<string | null> {
  const res = await ask(fetchImpl, `/api/space-by-endpoint?url=${encodeURIComponent(fileUrl)}`, { headers: { Accept: "application/json" } }, 10_000);
  if (res.status === 404) return null;
  if (!res.ok) throw new PublishError("map-down", `The map's lookup answered ${res.status}.`, res.status);
  const { id } = (await res.json()) as { id?: unknown };
  return typeof id === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(id) ? id : null;
}

/**
 * Where a space stands on the map, read at sign-in: registered (the map holds the
 * file's address) and readable by anyone. Both, or null. The pin comes along when
 * the map has drawn it. Failures count as "not yet": tile B stays open, never wrong.
 */
export async function readPublished(
  fileUrl: string,
  publiclyReadable: () => Promise<boolean>,
  fetchImpl: Fetch = (u, i) => fetch(u, i)
): Promise<OnMap | null> {
  const [id, open] = await Promise.all([lookupOnMap(fileUrl, fetchImpl).catch(() => null), publiclyReadable().catch(() => false)]);
  if (!id || !open) return null;
  const pin = await readPin(id, fetchImpl).catch(() => null);
  return { id, link: mapLink(id), pin };
}

/** What the map holds after a change: its card, and whether it already says what changed. */
export interface MapReread {
  onMap: OnMap;
  /** The card shows the change; false: the map took the file but hasn't redrawn yet. */
  caughtUp: boolean;
}

/**
 * Tile C (Story 14.6 S2, #37): the map reads the changed file now, not at its next tick. Registering a
 * known address again re-reads it in place (decided 2026-11-03; the map's per-space refresh comes with
 * 14.9). Then the card is read back until it says the change, briefly: late is not a failure.
 * `says`: the new hours, or what the card must show (the logo, S6).
 */
export async function rereadOnMap(
  fileUrl: string,
  says: string | ((pin: Pin) => boolean),
  fetchImpl: Fetch = (u, i) => fetch(u, i),
  wait = { total: PIN_WAIT_MS, every: PIN_EVERY_MS }
): Promise<MapReread> {
  const id = await registerOnMap(fileUrl, fetchImpl);
  const caught = (p: Pin | null) => !!p && (typeof says === "string" ? p.hours === says : says(p));
  const until = Date.now() + wait.total;
  let pin: Pin | null = null;
  for (;;) {
    pin = await readPin(id, fetchImpl).catch(() => pin);
    if (caught(pin) || Date.now() + wait.every > until) break;
    await pause(wait.every);
  }
  return { onMap: { id, link: mapLink(id), pin }, caughtUp: caught(pin) };
}

/**
 * The old file with the move written in (#87): `mom.movedTo` set to the new address, everything else as it was.
 * Offered as a download, so the file is replaced whole and never hand-edited into broken JSON. Throws on a
 * file that isn't a JSON object (a Turtle file, a page): then the line is added by hand.
 */
export function withMovedTo(oldJson: string, newUrl: string): string {
  const parsed: unknown = JSON.parse(oldJson);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("Not a JSON object.");
  const file = parsed as Record<string, unknown>;
  const mom = file.mom && typeof file.mom === "object" && !Array.isArray(file.mom) ? (file.mom as Record<string, unknown>) : {};
  return JSON.stringify({ ...file, mom: { ...mom, movedTo: newUrl } }, null, 2) + "\n";
}

/** What the old file can do for a move (#87): "movable" it is a JSON object the line can go in; "unreadable" it answered an error or couldn't be reached from here; "not-json" it reads, but isn't JSON (Turtle, a page). */
export type MoveSource = "movable" | "unreadable" | "not-json";

/** One anonymous look at the old file, the way the download will read it, so the move is only offered where it can work. */
export async function probeMoveSource(url: string, fetchImpl: Fetch = (u, i) => fetch(u, i), timeoutMs = 8_000): Promise<MoveSource> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const res = await fetchImpl(url, { cache: "no-store", headers: { Accept: "application/json" }, signal: ctl.signal });
    if (!res.ok) return "unreadable";
    const parsed: unknown = JSON.parse(await res.text());
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? "movable" : "not-json";
  } catch (e) {
    return e instanceof SyntaxError ? "not-json" : "unreadable";
  } finally {
    clearTimeout(timer);
  }
}

/** The name the downloaded file keeps: the old one's, so it goes back in the same place. */
export const fileNameOf = (url: string): string => {
  try {
    const last = decodeURIComponent(new URL(url).pathname.split("/").pop() ?? "");
    return /^[\w.-]+\.json$/i.test(last) ? last : "spaceapi.json";
  } catch {
    return "spaceapi.json";
  }
};
