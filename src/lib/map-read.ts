/**
 * A space someone else put on the map (a network's list, the SpaceAPI directory), read back as tile A's draft:
 * the map's card links here with `?space=<id>` ("Register this space"). The coordinator then reviews every beat
 * as when typing, like an import (`spaceapi-read.ts`).
 *
 * Read from the map's public query address (open to any origin, a contract: maps_of_making ADR-018), because
 * `/api/space/<id>/pin` has no country and no website. Writes nothing anywhere.
 *
 * Only a listed space: one that registered itself has a file of its own, which is where it is changed.
 *
 * The networks are not carried over, and said so (`notCarried`): on a listed record `mom:memberOf` is the tag of
 * the list it came from, not something the space declared, and the space's file is where it declares it.
 *
 * The name matters: the map gives an unclaimed record to a file of the same name within 25 km of its pin
 * (space-file.md, "Same name, same place or not"). Changed, it makes a second pin.
 */
import type { Draft } from "../workbench/previews";
import { draftFromRecord } from "./spaceapi-read";

export const QUERY_URL = "https://mapsofmaking.org/sparql/query";
export const MAP_READ_TIMEOUT_MS = 15_000;

/** The map's ids: also what keeps the id safe inside the query. */
export const isMapId = (id: string): boolean => /^[A-Za-z0-9_-]{1,200}$/.test(id);

const MOM = "https://mapsofmaking.org/ns/mom#";
const SCHEMA = "https://schema.org/";

export type MapReadOutcome = { draft: Draft; notCarried: string[] } | { problem: "unavailable" | "not-listed" };

const queryFor = (id: string) => {
  const iri = `<urn:mak:space/${id}>`;
  return `SELECT ?p ?o WHERE { GRAPH ${iri} { { ${iri} ?p ?o FILTER(!isBlank(?o)) } UNION { ${iri} <${SCHEMA}geo> ?geo . ?geo ?p ?o } } }`;
};

/**
 * The map's own rule for showing "Register this space" (its provenance.py `provenance_of`): every record but one
 * that registered itself and the canary. Not a list of the known tags: a list tagged otherwise (`fabnet-world`)
 * had the button on the map, and a form here that said there was no such space.
 */
export const listed = (source: string | null) => source !== "self-registered" && source !== "canary";

function contactOf(json: string | null): Record<string, unknown> {
  try {
    const v: unknown = JSON.parse(json ?? "{}");
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/** The map's statements about one listed space, as a draft; null when it isn't one. */
export function draftFromMap(rows: readonly { p: string; o: string }[]): { draft: Draft; notCarried: string[] } | null {
  const all = (p: string) => rows.filter((r) => r.p === p).map((r) => r.o);
  const one = (p: string) => all(p)[0]?.trim() || null;
  const name = one(`${SCHEMA}name`);
  if (!name || !listed(one(`${MOM}source`))) return null;
  const num = (p: string) => {
    const v = one(p);
    return v !== null && Number.isFinite(Number(v)) ? Number(v) : null;
  };
  const street = one(`${SCHEMA}streetAddress`);
  const postcode = one(`${SCHEMA}postalCode`);
  const city = one(`${SCHEMA}addressLocality`);
  const { draft, notCarried } = draftFromRecord({
    name,
    address: one(`${MOM}address`),
    country_code: one(`${MOM}countryCode`),
    timezone: one(`${MOM}timeZone`),
    logo: one(`${SCHEMA}logo`),
    url: one(`${SCHEMA}url`),
    description: one(`${SCHEMA}description`),
    opening_hours: one(`${SCHEMA}openingHours`),
    geolocationFidelity: null, // about the map's own geocoding, not the space
    lat: num(`${SCHEMA}latitude`),
    lon: num(`${SCHEMA}longitude`),
    contact: contactOf(one(`${SCHEMA}contactJson`)),
    memberOf: [],
    sdgs: [],
    knowsAbout: all(`${SCHEMA}knowsAbout`),
    areaServed: [],
    kind: "space",
    unmapped: all(`${MOM}memberOf`).map((m) => `memberOf: ${m.replace(/^urn:mak:network\//, "")}`),
  });
  // A list's record has its address in parts; the directory's is one line, with the town beside it.
  if (street) draft.street = street;
  if (postcode) draft.postcode = postcode;
  if (city) draft.city = city;
  if (draft.lat && draft.lon && draft.city) {
    draft.place = draft.city;
    draft.pinFrom = "file";
  }
  draft.filledFrom = "map";
  return { draft, notCarried };
}

/** Asks the map for the listed space `id`. Never throws. */
export async function readMapSpace(id: string, fetcher: typeof fetch = fetch): Promise<MapReadOutcome> {
  if (!isMapId(id)) return { problem: "not-listed" };
  try {
    const res = await fetcher(`${QUERY_URL}?query=${encodeURIComponent(queryFor(id))}`, {
      headers: { Accept: "application/sparql-results+json" },
      signal: AbortSignal.timeout(MAP_READ_TIMEOUT_MS),
    });
    if (!res.ok) return { problem: "unavailable" };
    const body = (await res.json()) as { results: { bindings: { p: { value: string }; o: { value: string } }[] } };
    return draftFromMap(body.results.bindings.map((b) => ({ p: b.p.value, o: b.o.value }))) ?? { problem: "not-listed" };
  } catch {
    return { problem: "unavailable" };
  }
}
