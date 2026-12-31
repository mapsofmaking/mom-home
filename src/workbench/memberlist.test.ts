/** The member list in "Welcome your members": looked over before it is kept, and one message per member. */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { forKind } from "../tree/kind";
import { parseTree } from "../tree/parse";
import type { MapSpace } from "../lib/map-match";
import { MemberListError, type Listed } from "../lib/memberlist";
import type { MemberListDeps } from "./memberlist";
import { mountWelcome } from "./welcome";
import type { CollectiveState } from "../lib/collective";

const tree = forKind(parseTree(readFileSync(join(__dirname, "../../public/onboarding.ttl"), "utf8")), "network");
const tile = tree.tiles.find((t) => t.act === "welcome")!;
const ui = tile.ui;
const LINK = "https://backoffice.example/?collective=x";
const DONE = { state: "done", configUrl: "", collective: {}, link: LINK } as unknown as CollectiveState;
const m = (name: string, city = ""): Listed => ({ name, city, country: "", website: "", email: "" });
const SPACES: MapSpace[] = [
  { id: "listed", name: "Listed Lab", city: "", website: "", unclaimed: true },
  { id: "own", name: "Own Lab", city: "", website: "", unclaimed: false },
  { id: "says-so", name: "Says So", city: "", website: "", unclaimed: false },
];

let box: HTMLElement;
let onPod: Listed[];
beforeEach(() => {
  document.body.innerHTML = `<div id="box"></div>`;
  box = document.getElementById("box")!;
  onPod = [];
});
const settle = async () => {
  for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 0));
};
const open = async (state: CollectiveState = DONE, extra: Partial<MemberListDeps> = {}) => {
  const list: MemberListDeps = { read: async () => onPod, change: async (f) => (onPod = f(onPod)), spaces: async () => SPACES, ...extra };
  mountWelcome(box, {
    tile, name: "ZZ Net", load: async () => state, list,
    members: async () => [{ id: "says-so", name: "Says So", endpoint: "", onPod: true, contact: [], webId: null, standing: "invite" }],
  });
  await settle();
};
const click = async (sel: string) => {
  box.querySelector<HTMLElement>(sel)!.click();
  await settle();
};
const paste = async (text: string) => {
  box.querySelector<HTMLTextAreaElement>("#f-list-text")!.value = text;
  box.querySelector("#f-list")!.dispatchEvent(new Event("submit", { cancelable: true, bubbles: true }));
  await settle();
};
const names = () => [...box.querySelectorAll("[data-listed] .wb-member-name")].map((x) => x.firstElementChild!.textContent!.replace(" ↗", ""));

describe("the member list", () => {
  it("pasted lines are shown first, and kept only when told", async () => {
    await open();
    await paste("name,city\nNew <b>Lab</b>,Ghent\n,Paris");
    expect(onPod).toEqual([]);
    expect(box.querySelector(".wb-list-preview")!.textContent).toBe("New <b>Lab</b> · Ghent");
    expect(box.textContent).toContain(ui.uiListSkipped.replace("{lines}", "3"));
    await click("#list-add-all");
    expect(onPod).toEqual([m("New <b>Lab</b>", "Ghent")]);
    expect(names()).toEqual(["New <b>Lab</b>"]);
  });

  it("each one gets the message for where it stands; one that says it belongs is in the list above", async () => {
    onPod = [m("Nowhere Lab"), m("Listed Lab"), m("Own Lab"), m("Says So")];
    await open();
    const writeText = vi.fn(async (_t: string) => {});
    Object.assign(navigator, { clipboard: { writeText } });
    for (const i of [0, 1, 2]) await click(`[data-list-copy="${i}"]`);
    const [none, listed, own] = writeText.mock.calls.map((c) => c[0]);
    for (const text of [none, listed, own]) {
      expect(text).toContain(LINK);
      expect(text).not.toMatch(/\{\w+\}/);
    }
    expect(none).toContain("https://home.mapsofmaking.org/\n");
    expect(listed).toContain("https://home.mapsofmaking.org/?space=listed");
    expect(own).toContain("https://mapsofmaking.org/?space=own");
    expect(box.querySelector('[data-list-copy="3"]')).toBeNull();
    expect(box.querySelector('[data-listed="3"]')!.textContent).toContain(ui.uiListSaysSo.replace("{name}", "ZZ Net"));
  });

  it("before the collective is set up the list works, without messages", async () => {
    onPod = [m("Nowhere Lab")];
    await open({ state: "none" });
    expect(names()).toEqual(["Nowhere Lab"]);
    expect(box.querySelector("[data-list-copy]")).toBeNull();
    expect(box.textContent).toContain(ui.uiListNoLink);
  });

  it("removing one, or all, can be undone, and leaves what is being typed", async () => {
    onPod = [m("A"), m("B")];
    await open();
    box.querySelector<HTMLTextAreaElement>("#f-list-text")!.value = "half typed";
    await click('[data-list-remove="0"]');
    expect(names()).toEqual(["B"]);
    expect(box.querySelector<HTMLTextAreaElement>("#f-list-text")!.value).toBe("half typed");
    await click("#list-undo");
    expect(names().sort()).toEqual(["A", "B"]);
    await click("#list-clear");
    expect(onPod).toEqual([]);
    await click("#list-undo");
    expect(onPod).toHaveLength(2);
  });

  it("a refused write says so and keeps the lines to add", async () => {
    await open(DONE, { change: async () => { throw new MemberListError("public", "x"); } });
    await paste("Lab One");
    await click("#list-add-all");
    expect(box.querySelector("#list-status")!.textContent).toBe(ui.uiListPublic);
    expect(box.querySelector<HTMLButtonElement>("#list-add-all")!.disabled).toBe(false);
  });

  it("a map that doesn't answer costs the comparison, never the list, and offers no message that could be wrong", async () => {
    onPod = [m("A")];
    await open(DONE, { spaces: async () => { throw new Error("502"); } });
    expect(names()).toEqual(["A"]);
    expect(box.textContent).toContain(ui.uiListMapFailed);
    expect(box.querySelector("[data-list-copy]")).toBeNull();
  });
});
