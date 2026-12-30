/**
 * "Join your network": the networks a space says it belongs to, whether or not the map knows them yet.
 *
 * Two kinds, and each is declared in one place only (maps_of_making space-file.md, "Members"):
 * - a network with a file of its own on the map (`has_file`: Vulca, MaakBib) is joined through its invitation, in the
 *   backoffice: that writes `org:memberOf` in the account's profile. Home only gives the way there;
 * - a network the map only knows by name, or not at all (FabTafel, a new one), has nobody to ask yet. The space names
 *   it in its own file, `mom:memberOf <urn:mak:network/slug>`, and the map keeps the name and links the space to it.
 *
 * The file has other writers, so one statement comes or goes in one conditional N3 Patch (hours.ts's rules).
 */
import type { Quad } from "n3";
import { authFetch } from "./auth";
import { inviteLink, parseCollectiveConfig } from "./collective";
import { fail, iri, n3Term, readSpaceFile, type SpaceRead } from "./hours";
import { PublishError, send } from "./publish";
import { cleanMemberOf, memberIri } from "./spacefile";

type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

const MEMBER_OF = "https://mapsofmaking.org/ns/mom#memberOf";
const PREFIX = "urn:mak:network/";

/** A network as the map lists it (`GET /api/networks`). */
export interface KnownNetwork {
  slug: string;
  iri: string;
  name: string;
  /** It has a file of its own on the map: it can be asked. Else the map knows it only by name. */
  hasFile: boolean;
  /** The address of that file. */
  endpoint: string | null;
}

/**
 * The slug the map gives a name when a network registers (link_handler/utils.py `_slug`), to the letter: the network
 * that registers later under this name finds the spaces that named it. Accents go first (é is e): "Réseau" and
 * "Reseau" are one network, and its address reads as its name. "" when nothing is left of it.
 */
export const slugOf = (name: string): string => name.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 64);

/** Compared as a person reads it: "Repair Cafe", "repair-café" and "Repair Café" are one name. */
export const fold = (text: string): string => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");

/**
 * The networks whose name or slug holds what is typed; the whole list when nothing is. The one that is the same
 * network (below) is always among them: it stops the name from being added as new, so it has to be offered.
 */
export function matching(known: readonly KnownNetwork[], typed: string): KnownNetwork[] {
  const t = fold(typed);
  const same = sameNetwork(known, typed);
  return known.filter((n) => n === same || fold(n.name).includes(t) || fold(n.slug).includes(t));
}

/** The one network that is exactly what is typed, by name, slug or the slug a new one would get: never a second of the same. */
export function sameNetwork(known: readonly KnownNetwork[], typed: string): KnownNetwork | null {
  const t = fold(typed);
  if (!t) return null;
  const slug = slugOf(typed);
  return known.find((n) => fold(n.name) === t || fold(n.slug) === t || n.slug === slug) ?? null;
}

/** The networks the map knows, by name. Throws a PublishError (`unreachable`, `map-down`). */
export async function readNetworks(fetchImpl: Fetch = (u, i) => fetch(u, i)): Promise<KnownNetwork[]> {
  let res: Response;
  try {
    res = await fetchImpl("/api/networks", { headers: { Accept: "application/json" }, cache: "no-store", signal: AbortSignal.timeout(15_000) });
  } catch (err) {
    throw new PublishError("unreachable", `The map did not answer: ${(err as Error).message}`);
  }
  if (!res.ok) throw new PublishError("map-down", `The map's networks answered ${res.status}.`, res.status);
  const body = (await res.json().catch(() => null)) as { networks?: unknown } | null;
  if (!Array.isArray(body?.networks)) throw new PublishError("map-down", "The map's networks answered something else than a list.", res.status);
  const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
  return body.networks
    .flatMap((n: Record<string, unknown>): KnownNetwork[] => {
      const at = memberIri(str(n?.iri));
      if (!at?.startsWith(PREFIX)) return [];
      const slug = at.slice(PREFIX.length);
      const endpoint = str(n.endpoint_url);
      return [{ slug, iri: at, name: str(n.name) || slug, hasFile: n.has_file === true, endpoint: /^https:\/\/\S+$/i.test(endpoint) ? endpoint : null }];
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * The invitation of a network that is on the map, or null when it has none a stranger can open. Its collective is
 * looked for beside its own file, and counts only if it parses as one: asked without a session, nothing is assumed.
 */
export async function invitationOf(network: KnownNetwork, fetchImpl: Fetch = (u, i) => fetch(u, i)): Promise<string | null> {
  if (!network.endpoint) return null;
  for (const name of ["collective.ttl", "config.ttl"]) {
    const url = new URL(name, network.endpoint).href;
    try {
      const res = await fetchImpl(url, { headers: { Accept: "text/turtle" }, credentials: "omit", cache: "no-store", signal: AbortSignal.timeout(15_000) });
      if (res.status === 404) continue;
      if (!res.ok) return null;
      parseCollectiveConfig(await res.text(), url);
      return inviteLink(url);
    } catch {
      return null;
    }
  }
  return null;
}

const named = (read: SpaceRead): Quad[] => read.quads.filter((q) => q.subject.value === read.subject && q.predicate.value === MEMBER_OF);
const irisOf = (read: SpaceRead) => cleanMemberOf(named(read).map((q) => q.object.value));

/** The networks the space's file names, as the map reads them. */
export async function readMemberships(fileUrl: string, fetchImpl: Fetch = (u, i) => authFetch(u, i)): Promise<string[]> {
  return irisOf(await readSpaceFile(fileUrl, fetchImpl));
}

/**
 * One network named in the space's file, or taken out of it; what the file names now. Nothing is written when it
 * already says so. Throws a PublishError, like every change to that file (hours.ts `changeStatement`).
 */
export async function setMembership(fileUrl: string, network: string, member: boolean, fetchImpl: Fetch = (u, i) => authFetch(u, i)): Promise<string[]> {
  const at = memberIri(network);
  if (!at) throw new PublishError("incomplete", "That isn't a network the map can read.");
  const before = await readSpaceFile(fileUrl, fetchImpl);
  // However it was written (an address, or a bare word): what the map takes for this network.
  const same = named(before).filter((q) => memberIri(q.object.value) === at);
  if (member === same.length > 0) return irisOf(before);
  if (!before.etag) throw new PublishError("refused", "The pod sent no ETag, so the write can't check the file is unchanged.");
  const line = (object: string) => `${iri(before.subject)} ${iri(MEMBER_OF)} ${object} .`;
  const change = member ? `solid:inserts { ${line(iri(at))} }` : `solid:deletes { ${same.map((q) => line(n3Term(q.object))).join(" ")} }`;
  const body = `@prefix solid: <http://www.w3.org/ns/solid/terms#> .\n_:networks a solid:InsertDeletePatch ;\n  ${change} .\n`;
  const res = await send(fetchImpl, fileUrl, { method: "PATCH", headers: { "Content-Type": "text/n3", "If-Match": before.etag }, body });
  if (!res.ok) fail(res, "Writing the networks");
  let now: string[];
  try {
    now = await readMemberships(fileUrl, fetchImpl);
  } catch (err) {
    throw new PublishError("unconfirmed", `Written, but reading it back failed: ${(err as Error).message}`);
  }
  if (now.includes(at) !== member) throw new PublishError("unconfirmed", "Written, but the file read back doesn't say it: it may have changed since.");
  return now;
}
