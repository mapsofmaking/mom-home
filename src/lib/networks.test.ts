import { describe, expect, it, vi } from "vitest";
import { pod, URL_ } from "./fakepod";
import { invitationOf, matching, readMemberships, readNetworks, sameNetwork, setMembership, slugOf, type KnownNetwork } from "./networks";

const FILE = (extra = "") => `@prefix schema: <https://schema.org/> .
@prefix mom: <https://mapsofmaking.org/ns/mom#> .
<#space> a mom:Space ; schema:name "Weld Done" ; schema:openingHours "Mo 10:00-12:00"${extra} .`;
const N = "urn:mak:network/";
const net = (slug: string, name: string, endpoint: string | null = null): KnownNetwork => ({ slug, iri: N + slug, name, hasFile: !!endpoint, endpoint });
const KNOWN = [net("fabnet", "Fab Lab Network"), net("repaircafe", "Repair Café"), net("rfb", "Réseau des Fablabs Bruxellois"), net("vulca", "Vulca", "https://vulca.pod.example/space.ttl")];

describe("the map's networks", () => {
  it("reads the list, sorted by name; what isn't a network the map can hold is left out", async () => {
    const f = vi.fn(async (_u: string) => new Response(JSON.stringify({ networks: [
      { slug: "vulca", iri: N + "vulca", name: "Vulca", has_file: true, endpoint_url: "https://vulca.pod.example/space.ttl" },
      { slug: "fabnet", iri: N + "fabnet", name: "Fab Lab Network", has_file: false, endpoint_url: null },
      { iri: "javascript:alert(1)", name: "x" }, null,
    ] })));
    expect(await readNetworks(f)).toEqual([KNOWN[0], KNOWN[3]]);
    expect(f.mock.calls[0][0]).toBe("/api/networks");
  });

  it("a map that is down, silent, or older than the list is a failure, never an empty list", async () => {
    await expect(readNetworks(async () => new Response("", { status: 404 }))).rejects.toMatchObject({ code: "map-down" });
    await expect(readNetworks(async () => new Response("<html>"))).rejects.toMatchObject({ code: "map-down" });
    await expect(readNetworks(async () => { throw new TypeError("offline"); })).rejects.toMatchObject({ code: "unreachable" });
  });

  it("finds a network however it is typed, so none is added twice", () => {
    for (const typed of ["repair cafe", "Repair-Café", "REPAIRCAFE"]) expect(sameNetwork(KNOWN, typed)?.slug).toBe("repaircafe");
    expect(sameNetwork(KNOWN, "fab lab network")?.slug).toBe("fabnet");
    expect(sameNetwork(KNOWN, "Fab Lab")).toBeNull();
    expect(matching(KNOWN, "fablab").map((n) => n.slug)).toEqual(["fabnet", "rfb"]);
    expect(matching(KNOWN, "")).toHaveLength(4);
  });

  it("a name added with accents is found again with or without them, once the map lists it under its slug", () => {
    const listed = [net(slugOf("Réseau Bruxelles"), "Reseau Bruxelles"), net("stra-en", "Stra En")];
    for (const typed of ["Réseau Bruxelles", "Reseau Bruxelles"]) {
      expect(sameNetwork(listed, typed)).toBe(listed[0]);
      expect(matching(listed, typed)).toEqual([listed[0]]);
    }
    // A letter with no plain form is the same address still: offered, never a name with no button at all.
    expect(matching(listed, "Straßen")).toEqual([listed[1]]);
  });

  it("makes the map's own slug (link_handler/utils.py _slug)", () => {
    expect(slugOf("  Makers & Co. (Gent) ")).toBe("makers-co-gent");
    for (const name of ["Réseau Bruxelles", "Reseau Bruxelles", "Re\u0301seau Bruxelles"]) expect(slugOf(name)).toBe("reseau-bruxelles");
    expect(slugOf("…")).toBe("");
  });
});

describe("the invitation of a network on the map", () => {
  const COLLECTIVE = `@prefix sc: <https://w3id.org/solid-collective/vocab#> . @prefix foaf: <http://xmlns.com/foaf/0.1/> . @prefix ldp: <http://www.w3.org/ns/ldp#> .
<#vulca> a sc:Collective ; foaf:name "Vulca" ; sc:roster <members.ttl> ; ldp:inbox <inbox/> .`;
  const from = (files: Record<string, string>) => async (u: string) => (u in files ? new Response(files[u]) : new Response("", { status: 404 }));

  it("is its collective's, beside its own file; the older config.ttl on a 404", async () => {
    for (const name of ["collective.ttl", "config.ttl"]) {
      const at = `https://vulca.pod.example/${name}`;
      expect(await invitationOf(KNOWN[3], from({ [at]: COLLECTIVE }))).toBe(`https://backoffice.mapsofmaking.org/?collective=${at}`);
    }
  });

  it("is none when there is no collective, or a file that isn't one", async () => {
    expect(await invitationOf(KNOWN[3], from({}))).toBeNull();
    expect(await invitationOf(KNOWN[3], from({ "https://vulca.pod.example/collective.ttl": "<html>" }))).toBeNull();
    expect(await invitationOf(KNOWN[0], from({}))).toBeNull();
  });
});

describe("the networks in the space's file", () => {
  it("adds one and takes it out, and leaves every other statement as it is", async () => {
    const p = pod(FILE(` ; mom:memberOf <${N}vulca>`));
    expect(await setMembership(URL_, N + "fabtafel", true, p.fetchImpl)).toEqual([N + "vulca", N + "fabtafel"]);
    expect(p.calls.find((c) => c.method === "PATCH")!.ifMatch).toBe('"v1"');
    expect(await setMembership(URL_, N + "vulca", false, p.fetchImpl)).toEqual([N + "fabtafel"]);
    expect(p.text()).toContain("Mo 10:00-12:00");
    expect(p.text()).toContain("Weld Done");
  });

  it("writes nothing when the file already says so", async () => {
    const p = pod(FILE(` ; mom:memberOf <${N}vulca>`));
    await setMembership(URL_, N + "vulca", true, p.fetchImpl);
    await setMembership(URL_, N + "rfb", false, p.fetchImpl);
    expect(p.calls.every((c) => c.method === "GET")).toBe(true);
  });

  it("a bare word in the file is the same network, and goes as it was written", async () => {
    const p = pod(FILE(` ; mom:memberOf "vulca"`));
    expect(await readMemberships(URL_, p.fetchImpl)).toEqual([N + "vulca"]);
    expect(await setMembership(URL_, N + "vulca", false, p.fetchImpl)).toEqual([]);
  });

  it("a file changed meanwhile is a conflict: nothing is written", async () => {
    const p = pod(FILE());
    const racing = async (u: string, init?: RequestInit) => {
      if (init?.method === "PATCH") p.edit(FILE(` ; mom:memberOf <${N}rfb>`));
      return p.fetchImpl(u, init);
    };
    await expect(setMembership(URL_, N + "vulca", true, racing)).rejects.toMatchObject({ code: "conflict" });
    expect(await readMemberships(URL_, p.fetchImpl)).toEqual([N + "rfb"]);
  });

  it("refuses what the map wouldn't read", async () => {
    await expect(setMembership(URL_, "javascript:alert(1)", true, pod(FILE()).fetchImpl)).rejects.toMatchObject({ code: "incomplete" });
  });
});
