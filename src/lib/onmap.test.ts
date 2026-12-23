import { describe, expect, it } from "vitest";
import { probeMoveSource, fileNameOf, idFromSpaceUri, lookupOnMap, mapLink, putOnMap, readPin, readPublished, registerOnMap, rereadOnMap, withMovedTo } from "./onmap";

const FILE = "https://weld-done.pod.example/space.ttl";
type Call = { url: string; init?: RequestInit };

/** A map that registers, then shows the pin after `lag` pin requests. */
function fakeMap(opts: { register?: () => Response; lag?: number; pin?: () => Response } = {}) {
  const calls: Call[] = [];
  let pins = 0;
  const fetchImpl = async (url: string, init?: RequestInit) => {
    calls.push({ url, init });
    if (url === "/api/register-url") {
      return opts.register?.() ?? new Response(JSON.stringify({ status: "confirmed", space_uri: "urn:mak:space/weld-done" }), { status: 200 });
    }
    if (url === "/api/space/weld-done/pin") {
      if (pins++ < (opts.lag ?? 0)) return new Response("{}", { status: 404 });
      return opts.pin?.() ?? new Response(JSON.stringify({ id: "weld-done", name: "Weld Done", lat: 50.8371, lon: 4.3458, city: "Marolles", country: "Belgium" }), { status: 200 });
    }
    return new Response("", { status: 500 });
  };
  return { calls, fetchImpl };
}

describe("on the map (14.4 S3, #13)", () => {
  it("takes the map's id from its answer, and nothing else", () => {
    expect(idFromSpaceUri("urn:mak:space/weld-done")).toBe("weld-done");
    for (const bad of ["urn:mak:canary/mother-sands", "urn:mak:space/../x", "weld-done", 42, null]) expect(idFromSpaceUri(bad)).toBeNull();
    // A network (map M1): its own prefix, its id `network_<slug>`.
    expect(idFromSpaceUri("urn:mak:network/maakbib")).toBe("network_maakbib");
    expect(idFromSpaceUri("urn:mak:network/../x")).toBeNull();
  });

  it("prefers the id the map answers with, and falls back to the IRI's", async () => {
    const answer = (body: object) => fakeMap({ register: () => new Response(JSON.stringify(body), { status: 200 }) }).fetchImpl;
    expect(await registerOnMap(FILE, answer({ id: "network_maakbib", space_uri: "urn:mak:network/maakbib" }))).toBe("network_maakbib");
    expect(await registerOnMap(FILE, answer({ space_uri: "urn:mak:network/maakbib" }))).toBe("network_maakbib");
    expect(await registerOnMap(FILE, answer({ id: "../x", space_uri: "urn:mak:space/weld-done" }))).toBe("weld-done");
    expect(mapLink("weld-done")).toBe("https://mapsofmaking.org/?space=weld-done");
  });

  it("registers the file's address through home's own /api/ proxy", async () => {
    const map = fakeMap();
    expect(await registerOnMap(FILE, map.fetchImpl)).toBe("weld-done");
    expect(map.calls[0].url).toBe("/api/register-url");
    expect(map.calls[0].init?.method).toBe("POST");
    expect(JSON.parse(String(map.calls[0].init?.body))).toEqual({ url: FILE });
  });

  it("tells the map saying no apart from the map being down or silent", async () => {
    await expect(registerOnMap(FILE, fakeMap({ register: () => new Response("{}", { status: 422 }) }).fetchImpl)).rejects.toMatchObject({ code: "map-refused" });
    await expect(registerOnMap(FILE, fakeMap({ register: () => new Response("", { status: 502 }) }).fetchImpl)).rejects.toMatchObject({ code: "map-down", status: 502 });
    await expect(registerOnMap(FILE, fakeMap({ register: () => new Response("<html>", { status: 200 }) }).fetchImpl)).rejects.toMatchObject({ code: "map-down" });
    await expect(registerOnMap(FILE, fakeMap({ register: () => new Response(JSON.stringify({ space_uri: "nope" }), { status: 200 }) }).fetchImpl)).rejects.toMatchObject({ code: "map-down" });
    await expect(registerOnMap(FILE, async () => { throw new TypeError("offline"); })).rejects.toMatchObject({ code: "unreachable" });
  });

  it("a name the map holds from another address is said as such, and any other 409 is a refusal (map #85)", async () => {
    const said = (detail: object) => fakeMap({ register: () => new Response(JSON.stringify({ detail }), { status: 409 }) }).fetchImpl;
    await expect(registerOnMap(FILE, said({ error: "name_taken", id: "weld-done", add: { mom: { movedTo: FILE } } }))).rejects.toMatchObject({ code: "map-name-taken", status: 409 });
    await expect(registerOnMap(FILE, said({ error: "kind_changed" }))).rejects.toMatchObject({ code: "map-refused", status: 409 });
    await expect(registerOnMap(FILE, fakeMap({ register: () => new Response("not json", { status: 409 }) }).fetchImpl)).rejects.toMatchObject({ code: "map-refused" });
  });

  it("name_taken carries the old address the map holds the name from, a web address only (#87)", async () => {
    const OLD = "https://pod.example/shared/openfab.json";
    const said = (detail: object) => fakeMap({ register: () => new Response(JSON.stringify({ detail }), { status: 409 }) }).fetchImpl;
    await expect(registerOnMap(FILE, said({ error: "name_taken", id: "openfab", replaces: OLD }))).rejects.toMatchObject({ code: "map-name-taken", moveFrom: OLD });
    await expect(registerOnMap(FILE, said({ error: "name_taken", replaces: "javascript:alert(1)" }))).rejects.toMatchObject({ code: "map-name-taken", moveFrom: null });
  });

  it("name_taken carries the check by hand: waiting or refused, anything else is none", async () => {
    const said = (detail: object) => fakeMap({ register: () => new Response(JSON.stringify({ detail }), { status: 409 }) }).fetchImpl;
    for (const [review, read] of [["pending", "pending"], ["refused", "refused"], ["later", null], [undefined, null]]) {
      await expect(registerOnMap(FILE, said({ error: "name_taken", replaces: "https://old.example/a.json", review }))).rejects.toMatchObject({ code: "map-name-taken", review: read });
    }
  });

  it("sends replaces when asked, and tells a move not proven yet apart from a refusal (#87)", async () => {
    const OLD = "https://pod.example/shared/openfab.json";
    const map = fakeMap();
    await registerOnMap(FILE, map.fetchImpl, OLD);
    expect(JSON.parse(String(map.calls[0].init?.body))).toEqual({ url: FILE, replaces: OLD });
    const said = (detail: object) => fakeMap({ register: () => new Response(JSON.stringify({ detail }), { status: 409 }) }).fetchImpl;
    for (const error of ["moved_to_missing", "moved_to_mismatch", "replaces_unreachable"]) {
      await expect(registerOnMap(FILE, said({ error }), OLD)).rejects.toMatchObject({ code: "map-move-unproven", moveFrom: OLD });
    }
    await expect(registerOnMap(FILE, said({ error: "kind_changed" }), OLD)).rejects.toMatchObject({ code: "map-refused" });
  });

  it("writes movedTo into the old file, keeping everything else, and names it as before (#87)", () => {
    const old = JSON.stringify({ space: "OpenFab", mom: { sdgs: [4], movedTo: "x" }, api_compatibility: ["15"] });
    const next = JSON.parse(withMovedTo(old, FILE));
    expect(next).toEqual({ space: "OpenFab", mom: { sdgs: [4], movedTo: FILE }, api_compatibility: ["15"] });
    expect(JSON.parse(withMovedTo(JSON.stringify({ space: "A" }), FILE)).mom).toEqual({ movedTo: FILE });
    expect(() => withMovedTo("@prefix x: <y> .", FILE)).toThrow();
    expect(() => withMovedTo("[1]", FILE)).toThrow();
    expect(fileNameOf("https://pod.example/shared/MoM/openfab.json")).toBe("openfab.json");
    expect(fileNameOf("https://example.org/spaceapi")).toBe("spaceapi.json");
  });

  it("reads the pin as the map draws it; not drawn yet is null, not an error", async () => {
    expect(await readPin("weld-done", fakeMap().fetchImpl)).toEqual({ id: "weld-done", name: "Weld Done", lat: 50.8371, lon: 4.3458, city: "Marolles", country: "Belgium", hours: "", address: "", logo: "" });
    expect(await readPin("weld-done", fakeMap({ lag: 1 }).fetchImpl)).toBeNull();
  });

  it("waits for a pin that lags the registration, briefly", async () => {
    const map = fakeMap({ lag: 2 });
    const on = await putOnMap(FILE, map.fetchImpl, { total: 1000, every: 1 });
    expect(on.pin?.lat).toBe(50.8371);
    expect(on.link).toBe("https://mapsofmaking.org/?space=weld-done");
    expect(map.calls.filter((c) => c.url.endsWith("/pin"))).toHaveLength(3);
  });

  it("a pin that doesn't come in time is not a failure: the space is registered", async () => {
    const on = await putOnMap(FILE, fakeMap({ lag: 1_000 }).fetchImpl, { total: 5, every: 1 });
    expect(on).toMatchObject({ id: "weld-done", pin: null });
    const broken = await putOnMap(FILE, fakeMap({ pin: () => new Response("", { status: 500 }) }).fetchImpl, { total: 5, every: 1 });
    expect(broken.pin).toBeNull();
  });
});

describe("on the map, read at sign-in (14.4 S4, #14)", () => {
  const map = (lookup: number, id = "weld-done") => {
    const calls: string[] = [];
    const fetchImpl = async (url: string) => {
      calls.push(url);
      if (url.startsWith("/api/space-by-endpoint?url=")) return new Response(JSON.stringify({ id }), { status: lookup });
      if (url === `/api/space/${id}/pin`) return new Response(JSON.stringify({ id, name: "Weld Done", lat: 50.8, lon: 4.3, city: "Marolles", country: "BE" }), { status: 200 });
      return new Response("", { status: 500 });
    };
    return { calls, fetchImpl };
  };

  it("asks the map by the file's address, encoded", async () => {
    const m = map(200);
    expect(await lookupOnMap(FILE, m.fetchImpl)).toBe("weld-done");
    expect(m.calls[0]).toBe(`/api/space-by-endpoint?url=${encodeURIComponent(FILE)}`);
    expect(await lookupOnMap(FILE, map(404).fetchImpl)).toBeNull();
    expect(await lookupOnMap(FILE, map(200, "../x").fetchImpl)).toBeNull();
  });

  it("is on the map only when the map holds it AND a stranger can read it; failures are 'not yet'", async () => {
    expect(await readPublished(FILE, async () => true, map(200).fetchImpl)).toMatchObject({ id: "weld-done", pin: { city: "Marolles" } });
    expect(await readPublished(FILE, async () => false, map(200).fetchImpl)).toBeNull();
    expect(await readPublished(FILE, async () => true, map(404).fetchImpl)).toBeNull();
    expect(await readPublished(FILE, async () => true, map(500).fetchImpl)).toBeNull();
    expect(await readPublished(FILE, async () => { throw new Error("x"); }, map(200).fetchImpl)).toBeNull();
  });
});

describe("the map reads a changed file now (14.6 S2, #37)", () => {
  const card = (hours: string) => () => new Response(JSON.stringify({ id: "weld-done", name: "Weld Done", lat: 50.8, lon: 4.3, city: "Marolles", country: "BE", opening_hours: hours }), { status: 200 });
  const quick = { total: 50, every: 1 };

  it("registers the file again, then reads the card until it says the new hours", async () => {
    let n = 0;
    const map = fakeMap({ pin: () => card(n++ < 2 ? "Mo 9-12" : "Mo 9-17")() });
    const r = await rereadOnMap(FILE, "Mo 9-17", map.fetchImpl, quick);
    expect(r.caughtUp).toBe(true);
    expect(r.onMap.pin!.hours).toBe("Mo 9-17");
    expect(map.calls[0].url).toBe("/api/register-url");
    expect(JSON.parse(map.calls[0].init!.body as string)).toEqual({ url: FILE });
  });

  it("a card that hasn't caught up yet is late, not a failure: the old hours come back", async () => {
    const r = await rereadOnMap(FILE, "Mo 9-17", fakeMap({ pin: card("Mo 9-12") }).fetchImpl, quick);
    expect(r.caughtUp).toBe(false);
    expect(r.onMap.pin!.hours).toBe("Mo 9-12");
  });

  it("a map that refuses or doesn't answer the register says so", async () => {
    const refused = await rereadOnMap(FILE, "x", fakeMap({ register: () => new Response("no", { status: 422 }) }).fetchImpl, quick).catch((e) => e);
    expect(refused.code).toBe("map-refused");
    const down = await rereadOnMap(FILE, "x", fakeMap({ register: () => new Response("", { status: 502 }) }).fetchImpl, quick).catch((e) => e);
    expect(down.code).toBe("map-down");
  });
});

describe("probeMoveSource (the old file, looked at once)", () => {
  const OLD = "https://mom-team.pod.example/space.ttl";
  const answer = (res: () => Response) => async () => res();
  it("a JSON object is movable", async () => {
    expect(await probeMoveSource(OLD, answer(() => new Response('{"a":1}', { status: 200 })))).toBe("movable");
  });
  it("an HTTP error or a network failure is unreadable", async () => {
    for (const s of [401, 403, 404, 410]) expect(await probeMoveSource(OLD, answer(() => new Response("", { status: s })))).toBe("unreadable");
    expect(await probeMoveSource(OLD, async () => { throw new TypeError("cors"); })).toBe("unreadable");
  });
  it("Turtle, or JSON that is not an object, is not-json", async () => {
    expect(await probeMoveSource(OLD, answer(() => new Response("@prefix a: <x> .", { status: 200 })))).toBe("not-json");
    expect(await probeMoveSource(OLD, answer(() => new Response("[1]", { status: 200 })))).toBe("not-json");
  });
  it("asks anonymously, without a cache, for JSON", async () => {
    let init: RequestInit | undefined;
    await probeMoveSource(OLD, async (_u, i) => { init = i; return new Response("{}"); });
    expect(init?.cache).toBe("no-store");
    expect(init?.headers).toEqual({ Accept: "application/json" });
  });
});
