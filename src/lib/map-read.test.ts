import { describe, expect, it, vi } from "vitest";
import { draftFromMap, isMapId, readMapSpace } from "./map-read";
import { draftFromStore, spaceFile } from "./spacefile";

const MOM = "https://mapsofmaking.org/ns/mom#";
const S = "https://schema.org/";
/** The live map's statements for a VOW space, saved 2026-12-23. */
const VOW: [string, string][] = [
  [`${MOM}source`, "scraped-vow"], [`${S}name`, "35 services e. V. - Offene Werkstatt"], [`${S}streetAddress`, "Lehrter Str. 30"],
  [`${S}postalCode`, "10557"], [`${S}addressLocality`, "Berlin"], [`${MOM}countryCode`, "DE"], [`${S}url`, "https://35services.de"],
  [`${MOM}memberOf`, "urn:mak:network/vow"], [`${S}knowsAbout`, "3d-printing"], [`${S}knowsAbout`, "wood"],
  [`${S}latitude`, "52.533516"], [`${S}longitude`, "13.3598282"],
];
const rows = (r: [string, string][]) => r.map(([p, o]) => ({ p, o }));
const answer = (r: [string, string][]) => ({ results: { bindings: r.map(([p, o]) => ({ p: { value: p }, o: { value: o } })) } });

describe("draftFromMap: a listed space as tile A's draft", () => {
  it("a list's record: its exact name, its address in parts, its pin, its topics", () => {
    const { draft } = draftFromMap(rows(VOW))!;
    expect(draft).toMatchObject({
      name: "35 services e. V. - Offene Werkstatt", street: "Lehrter Str. 30", postcode: "10557", city: "Berlin", country: "DE",
      lat: "52.533516", lon: "13.3598282", place: "Berlin", pinFrom: "file", website: "https://35services.de",
      knowsAbout: ["3d-printing", "wood"], filledFrom: "map",
    });
  });

  it("the list's own tag is not declared for the space, and is named", () => {
    const { draft, notCarried } = draftFromMap(rows(VOW))!;
    expect(draft.memberOf).toBeUndefined();
    expect(notCarried).toEqual(["memberOf: vow"]);
  });

  it("the SpaceAPI directory's record: one address line, the town beside it, its contacts", () => {
    const { draft } = draftFromMap(rows([
      [`${MOM}source`, "spaceapi-directory"], [`${S}name`, "turmlabor"], [`${MOM}address`, "Helmholzstr. 18, 01062 Dresden"],
      [`${S}addressLocality`, "Dresden"], [`${S}latitude`, "51.02709"], [`${S}longitude`, "13.72358"],
      [`${S}contactJson`, '{"email":"info@turmlabor.example","twitter":"@turmlabor"}'],
    ]))!;
    expect(draft).toMatchObject({ street: "Helmholzstr. 18", postcode: "01062", city: "Dresden", email: "info@turmlabor.example" });
    expect(draft.contacts).toEqual([{ type: "link", value: "https://twitter.com/turmlabor", key: "twitter" }]);
    expect(draft.country).toBeUndefined(); // the form asks for it
  });

  it("any list's tag, or none: wherever the map shows its button, the form fills", () => {
    for (const source of ["fabnet-world", "scraped-fabTafel", "spaceapi-directory", "some-new-list"]) {
      expect(draftFromMap(rows([[`${MOM}source`, source], [`${S}name`, "X"]]))?.draft.name).toBe("X");
    }
    expect(draftFromMap(rows([[`${S}name`, "X"]]))?.draft.name).toBe("X");
  });

  it("only a listed space: not one that registered itself, not the canary, not nothing", () => {
    for (const source of ["self-registered", "canary"]) expect(draftFromMap(rows([[`${MOM}source`, source], [`${S}name`, "X"]]))).toBeNull();
    expect(draftFromMap([])).toBeNull();
  });

  it("survives this browser's storage and makes a space file with the same name", () => {
    const draft = draftFromStore(JSON.parse(JSON.stringify(draftFromMap(rows(VOW))!.draft)));
    expect(draft.filledFrom).toBe("map");
    const { turtle } = spaceFile(draft);
    expect(turtle).toContain("35 services e. V. - Offene Werkstatt");
    expect(turtle).not.toContain("filledFrom");
  });
});

describe("readMapSpace", () => {
  it("asks for that space only", async () => {
    const f = vi.fn(async (_u: string) => new Response(JSON.stringify(answer(VOW))));
    expect(await readMapSpace("35-services", f as unknown as typeof fetch)).toHaveProperty("draft.city", "Berlin");
    expect(decodeURIComponent(f.mock.calls[0][0])).toContain("GRAPH <urn:mak:space/35-services>");
  });

  it("an id that could change the query is never sent", async () => {
    const f = vi.fn();
    for (const id of ["", "a> ?p ?o", "a/b", "é", "x".repeat(201)]) {
      expect(isMapId(id)).toBe(false);
      expect(await readMapSpace(id, f as unknown as typeof fetch)).toEqual({ problem: "not-listed" });
    }
    expect(f).not.toHaveBeenCalled();
  });

  it("unknown, down and broken answers never throw", async () => {
    const of = (r: () => Promise<Response>) => readMapSpace("a", r as unknown as typeof fetch);
    expect(await of(async () => new Response(JSON.stringify(answer([]))))).toEqual({ problem: "not-listed" });
    expect(await of(async () => new Response("", { status: 502 }))).toEqual({ problem: "unavailable" });
    expect(await of(async () => new Response("<html>"))).toEqual({ problem: "unavailable" });
    expect(await of(async () => { throw new TypeError("offline"); })).toEqual({ problem: "unavailable" });
  });
});
