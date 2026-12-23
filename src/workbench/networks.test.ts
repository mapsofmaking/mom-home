/** "Join your network": pick from the map's list, or add a name it doesn't have. The pod and the map are the deps. */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { KnownNetwork } from "../lib/networks";
import { PublishError } from "../lib/publish";
import { parseTree } from "../tree/parse";
import { mountNetworks, type NetworksDeps, type NetworksHandle } from "./networks";
import { renderStep } from "./step";

const tree = parseTree(readFileSync(join(__dirname, "../../public/onboarding.ttl"), "utf8"));
const tile = tree.tiles.find((t) => t.act === "network")!;
const ui = tile.ui;
const N = "urn:mak:network/";
const net = (slug: string, name: string, endpoint: string | null = null): KnownNetwork => ({ slug, iri: N + slug, name, hasFile: !!endpoint, endpoint });
const KNOWN = [net("fabnet", "Fab Lab Network"), net("fabtafel", "FabTafel"), net("vulca", "Vulca", "https://vulca.pod.example/space.ttl")];

let handle: NetworksHandle | null = null;
afterEach(() => { handle?.destroy(); document.body.innerHTML = ""; });

const settle = async () => { for (let i = 0; i < 4; i++) await new Promise((r) => setTimeout(r, 0)); };
async function open(over: Partial<NetworksDeps> = {}, start: string[] = []) {
  const box = document.createElement("div");
  document.body.append(box);
  let file = [...start];
  const save = vi.fn(async (iri: string, member: boolean) => (file = member ? [...file, iri] : file.filter((x) => x !== iri)));
  const onChange = vi.fn();
  handle = mountNetworks(box, { tile, space: () => "Ingegno", load: async () => file, known: async () => KNOWN, invitation: async () => null, save, onChange, ...over });
  await settle();
  const type = (text: string) => {
    const field = box.querySelector<HTMLInputElement>("#network-search")!;
    field.value = text;
    field.dispatchEvent(new Event("input", { bubbles: true }));
  };
  const press = async (selector: string) => { box.querySelector<HTMLElement>(selector)!.click(); await settle(); };
  return { box, save, onChange, type, press, status: () => box.querySelector("#networks-status")!.textContent };
}

describe("join your network", () => {
  it("a network the map only knows by name is added to the file at once, and said not to be on the map yet", async () => {
    const t = await open();
    await t.press(`[data-net-pick="${N}fabtafel"]`);
    expect(t.save).toHaveBeenCalledWith(N + "fabtafel", true);
    expect(t.onChange).toHaveBeenLastCalledWith([N + "fabtafel"]);
    expect(t.status()).toBe(ui.uiNetAdded.replace("{name}", "FabTafel"));
    const row = t.box.querySelector(`[data-network="${N}fabtafel"]`)!;
    expect(row.textContent).toContain(ui.uiNetNotYet);
    // It can put itself on the map and find this space there: the words to send it.
    expect(row.querySelector("details")!.textContent).toContain("Ingegno is on Maps of Making");
    expect(t.box.querySelector(`[data-net-pick="${N}fabtafel"]`)).toBeNull();
  });

  it("a name the map doesn't have can be added; one it has, spelled otherwise, can't be doubled", async () => {
    const t = await open();
    t.type("fab tafel");
    expect(t.box.querySelector("#network-new")).toBeNull();
    expect(t.box.querySelector(`[data-net-pick="${N}fabtafel"]`)).not.toBeNull();
    t.type("Makers <b>Gent</b>");
    expect(t.box.querySelector("#network-new b")).toBeNull();
    t.type("Makers Gent");
    await t.press("#network-new");
    expect(t.save).toHaveBeenCalledWith(N + "makers-gent", true);
    expect(t.box.querySelector(`[data-network="${N}makers-gent"] strong`)!.textContent).toBe("Makers Gent");
    expect(t.box.querySelector<HTMLInputElement>("#network-search")!.value).toBe("");
  });

  it("typing keeps the field as it is", async () => {
    const t = await open();
    const field = t.box.querySelector("#network-search");
    t.type("fab");
    expect(t.box.querySelector("#network-search")).toBe(field);
  });

  it("a network on the map is asked through its invitation, and nothing is written in the file", async () => {
    const t = await open({ invitation: async () => "https://backoffice.mapsofmaking.org/?collective=x" });
    await t.press(`[data-net-pick="${N}vulca"]`);
    expect(t.box.querySelector<HTMLAnchorElement>("#network-ask")!.href).toBe("https://backoffice.mapsofmaking.org/?collective=x");
    expect(t.save).not.toHaveBeenCalled();
  });

  it("on the map with no open invitation: says to ask them for it", async () => {
    const t = await open();
    await t.press(`[data-net-pick="${N}vulca"]`);
    expect(t.box.querySelector("#network-asked")!.textContent).toBe(ui.uiNetNoInvite.replace("{name}", "Vulca"));
  });

  it("one already on the map needs no message; one that isn't gets it with the map's own name for it", async () => {
    const t = await open({}, [N + "fabnet", N + "vulca"]);
    expect(t.box.querySelector(`[data-network="${N}fabnet"] details`)!.textContent).toContain("Hello Fab Lab Network,");
    expect(t.box.querySelector(`[data-network="${N}vulca"] [data-net-copy]`)).toBeNull();
  });

  it("removes one", async () => {
    const t = await open({}, [N + "fabtafel", N + "vulca"]);
    await t.press(`[data-net-remove="${N}fabtafel"]`);
    expect(t.save).toHaveBeenCalledWith(N + "fabtafel", false);
    expect(t.box.querySelectorAll("[data-network]")).toHaveLength(1);
  });

  it("without the map's list nothing can be added (it could be a double), and what the file names still shows", async () => {
    const t = await open({ known: async () => { throw new PublishError("map-down", "404", 404); } }, [N + "fabtafel"]);
    expect(t.box.querySelector("#network-search")).toBeNull();
    expect(t.box.textContent).toContain(ui.uiNetListDown);
    expect(t.box.querySelectorAll("[data-network]")).toHaveLength(1);
    expect(t.box.querySelector(".wb-member-kind")).toBeNull();
  });

  it("a save the pod refuses says so and changes nothing on the screen", async () => {
    const t = await open({ save: async () => { throw new PublishError("conflict", "412", 412); } });
    await t.press(`[data-net-pick="${N}fabtafel"]`);
    expect(t.status()).toBe(ui.uiNetConflict);
    expect(t.box.querySelectorAll("[data-network]")).toHaveLength(0);
    expect(t.onChange).not.toHaveBeenCalled();
  });

  it("signed out it says it needs the pod; a network keeps the preview", () => {
    const at = { tiles: tree.tiles, states: new Map([["join", "open" as const]]) };
    const out = document.createElement("div");
    out.innerHTML = renderStep(tile, { ...at, draft: {} });
    expect(out.textContent).toContain(ui.uiNetNeedsPod);
    expect(renderStep(tile, { ...at, draft: { kind: "network" } })).toContain("Coming");
  });
});
