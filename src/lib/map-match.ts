/**
 * Which of a network's listed members (memberlist.ts) already have a place on the map.
 *
 * The map is asked for every space's name, town and website, and the comparing is done here, in the browser: the
 * network's list is never sent. Read from the map's public query address, like map-read.ts.
 *
 * A match is a guess shown to a person, so it is made only when one space fits. The same website, or the same name
 * with no two different towns; two spaces fitting the same line is no match.
 */
import { isMapId, MAP_READ_TIMEOUT_MS, QUERY_URL, listed } from "./map-read";
import { fold, type Listed } from "./memberlist";

export interface MapSpace {
  id: string;
  name: string;
  city: string;
  website: string;
  /** Put there from a list: nobody at the space has registered it yet. */
  unclaimed: boolean;
}

const QUERY = `PREFIX mom: <https://mapsofmaking.org/ns/mom#>
PREFIX schema: <https://schema.org/>
SELECT ?s ?name ?city ?url ?source WHERE { GRAPH ?g { ?s a mom:Space ; schema:name ?name .
  OPTIONAL { ?s schema:addressLocality ?city } OPTIONAL { ?s schema:url ?url } OPTIONAL { ?s mom:source ?source } }
  FILTER (STRSTARTS(STR(?g), "urn:mak:space/")) }`;

/** Every space on the map. Throws when the map doesn't answer. */
export async function readMapSpaces(fetcher: typeof fetch = (u, i) => fetch(u, i)): Promise<MapSpace[]> {
  const res = await fetcher(`${QUERY_URL}?query=${encodeURIComponent(QUERY)}`, {
    headers: { Accept: "application/sparql-results+json" },
    signal: AbortSignal.timeout(MAP_READ_TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`The map answered ${res.status}.`);
  const body = (await res.json()) as { results: { bindings: Record<string, { value: string } | undefined>[] } };
  const byId = new Map<string, MapSpace>();
  for (const b of body.results.bindings) {
    const id = b.s?.value.replace(/^urn:mak:space\//, "") ?? "";
    const source = b.source?.value ?? null;
    if (!isMapId(id) || !b.name || source === "canary" || byId.has(id)) continue;
    byId.set(id, { id, name: b.name.value, city: b.city?.value ?? "", website: b.url?.value ?? "", unclaimed: listed(source) });
  }
  return [...byId.values()];
}

/** A website as two people would write it differently: no scheme, no www, no closing slash. */
function site(url: string): string {
  try {
    const u = new URL(url);
    return (u.hostname.replace(/^www\./, "") + u.pathname.replace(/\/+$/, "")).toLowerCase();
  } catch {
    return "";
  }
}

/** For each listed member, in order, the one space on the map that fits it, or null. */
export function matchMembers(list: readonly Listed[], spaces: readonly MapSpace[]): (MapSpace | null)[] {
  const group = (key: (s: MapSpace) => string) => {
    const map = new Map<string, MapSpace[]>();
    for (const s of spaces) {
      const k = key(s);
      if (k) map.set(k, [...(map.get(k) ?? []), s]);
    }
    return map;
  };
  const bySite = group((s) => site(s.website));
  const byName = group((s) => fold(s.name));
  return list.map((m) => {
    const same = m.website ? bySite.get(site(m.website)) ?? [] : [];
    if (same.length === 1) return same[0];
    const town = fold(m.city);
    const named = byName.get(fold(m.name)) ?? [];
    const exact = named.filter((s) => town && fold(s.city) === town);
    const fits = exact.length ? exact : named.filter((s) => !town || !fold(s.city));
    return fits.length === 1 ? fits[0] : null;
  });
}
