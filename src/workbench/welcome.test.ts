/**
 * The welcome tile's panel (#69): what the pod says decides what shows. Not set up, it links to the backoffice,
 * which does it, and reads the pod again when the person comes back. Nothing here writes.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { forKind } from "../tree/kind";
import { parseTree } from "../tree/parse";
import { PublishError } from "../lib/publish";
import type { Collective, CollectiveState } from "../lib/collective";
import type { Member } from "../lib/members";
import { mountWelcome, shortLink, type WelcomeDeps, type WelcomeHandle } from "./welcome";
import { renderStep } from "./step";
import { renderPage } from "./page";

const tree = forKind(parseTree(readFileSync(join(__dirname, "../../public/onboarding.ttl"), "utf8")), "network");
const tile = tree.tiles.find((t) => t.act === "welcome")!;
const ui = tile.ui;

const ROOT = "https://zz-net.pod.example/";
const CONFIG = ROOT + "config.ttl";
const collective: Collective = { configUrl: CONFIG, group: CONFIG + "#zz-net", name: "ZZ Net", roster: "https://zz-net.pod.example/membres.ttl", inbox: "https://zz-net.pod.example/inbox/", sharing: false };
const LINK = "https://backoffice.mapsofmaking.org/?collective=" + CONFIG;
const DONE: CollectiveState = { state: "done", configUrl: CONFIG, collective, link: LINK };
const NONE: CollectiveState = { state: "none" };
const SETUP = "https://backoffice.mapsofmaking.org/?setup=" + ROOT + "&title=ZZ%20Net&description=A%20network%20of%20test%20workshops.";

let box: HTMLElement;
let handle: WelcomeHandle | null = null;
beforeEach(() => {
  document.body.innerHTML = `<div id="box"></div>`;
  box = document.getElementById("box")!;
});
afterEach(() => {
  handle?.destroy();
  Reflect.deleteProperty(document, "visibilityState");
});

const settle = async () => {
  for (let i = 0; i < 4; i++) await new Promise((r) => setTimeout(r, 0));
};
const open = async (extra: Partial<WelcomeDeps>) => {
  const deps: WelcomeDeps = { tile, name: "ZZ Net", description: "A network of test workshops.", podRoot: ROOT, load: async () => NONE, ...extra };
  handle = mountWelcome(box, deps);
  await settle();
  return deps;
};
const text = () => box.textContent!.replace(/\s+/g, " ");
/** The person leaves for another tab, or comes back to this one. */
const tab = (state: "hidden" | "visible") => {
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => state });
  document.dispatchEvent(new Event("visibilitychange"));
};
/** An answer the test gives when it wants to. */
const later = () => {
  let give!: (read: CollectiveState) => void;
  const answer = new Promise<CollectiveState>((resolve) => (give = resolve));
  return { answer, give };
};

describe("the welcome tile (#69)", () => {
  it("not set up: one link to the backoffice's set-up, filled in from the network's file, and no form", async () => {
    await open({});
    const link = box.querySelector<HTMLAnchorElement>("#welcome-setup")!;
    expect(link.getAttribute("href")).toBe(SETUP);
    expect(link.target).toBe("_blank");
    expect(link.rel).toBe("noopener");
    expect(box.querySelectorAll(".btn-primary")).toHaveLength(1);
    expect(box.querySelectorAll(".bernard-voice")).toHaveLength(1);
    expect(text()).toContain(ui.uiWelcomeSetupHow);
    expect(box.querySelector("form, input, textarea")).toBeNull();
  });

  it("done on the pod: the link at once, the copy button, and where requests arrive", async () => {
    const onDone = vi.fn();
    await open({ load: async () => DONE, onDone });
    expect(box.querySelector<HTMLAnchorElement>("#welcome-link")!.href).toBe(LINK);
    expect(box.querySelector<HTMLElement>("#welcome-copy")!.dataset.copy).toBe(LINK);
    expect(box.querySelector<HTMLAnchorElement>("#welcome-backoffice")!.href).toBe("https://backoffice.mapsofmaking.org/");
    expect(text()).toContain(ui.uiWelcomeRequests);
    expect(box.querySelector("#welcome-setup")).toBeNull();
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it("a session refused, or a collective file that can't be read: said, with nothing to press", async () => {
    for (const err of [new PublishError("expired", "401", 401), new PublishError("unreadable", "config.ttl is not valid Turtle: Undefined prefix")]) {
      await open({ load: async () => { throw err; } });
      expect(box.querySelector("button, #welcome-setup")).toBeNull();
      handle!.destroy();
    }
    expect(text()).toContain("Undefined prefix");
  });

  it("a collective file with something missing: what it is, and only a button that reads again", async () => {
    const load = vi.fn(async (): Promise<CollectiveState> => ({ state: "incomplete", configUrl: CONFIG, collective, missing: ["public", "roster"] }));
    await open({ load });
    expect([...box.querySelectorAll("button")].map((b) => b.id)).toEqual(["welcome-check"]);
    expect(box.querySelector("#welcome-setup")).toBeNull();
    expect(text()).toContain(ui.uiWelcomeMissingPublic);
    expect(text()).toContain(ui.uiWelcomeMissingRoster);
    // Read while the backoffice was still writing: the next look finds it whole.
    load.mockResolvedValue(DONE);
    tab("visible");
    await settle();
    expect(box.querySelector("#welcome-link")).not.toBeNull();
  });

  it("a 403 (this account may not read it) is said in the tile, with nothing to press", async () => {
    await open({ load: async () => { throw new PublishError("no-control", "403", 403); } });
    expect(box.querySelector("#welcome-status")!.textContent).toBe(ui.uiWelcomeNoRead);
    expect(box.querySelector("button")).toBeNull();
  });

  it("a pod that didn't answer: read again, never the set-up", async () => {
    let calls = 0;
    await open({ load: async () => { if (calls++ === 0) throw new PublishError("unreachable", "no answer"); return DONE; } });
    expect(box.querySelector("#welcome-setup")).toBeNull();
    box.querySelector<HTMLElement>("#welcome-retry")!.click();
    await settle();
    expect(box.querySelector("#welcome-link")).not.toBeNull();
  });

  it("signed out: it says it needs the network's pod, and offers nothing", () => {
    const html = renderStep(tile, { tiles: tree.tiles, states: new Map([["welcome", "open"]]), draft: { kind: "network" } });
    const div = document.createElement("div");
    div.innerHTML = html;
    expect(div.textContent).toContain(ui.uiWelcomeNeedsPod);
    expect(html).not.toContain("<button");
    expect(html).not.toContain("Coming");
  });
});

describe("coming back from the backoffice", () => {
  it("the tab is visible again and it is done: the invitation, said once, and the keyboard stays in the tile", async () => {
    const onDone = vi.fn();
    const load = vi.fn(async (): Promise<CollectiveState> => NONE);
    await open({ load, onDone });
    box.querySelector<HTMLElement>("#welcome-setup")!.focus();
    tab("hidden");
    await settle();
    expect(load).toHaveBeenCalledTimes(1);
    load.mockResolvedValue(DONE);
    tab("visible");
    await settle();
    expect(load).toHaveBeenCalledTimes(2);
    expect(box.querySelector<HTMLAnchorElement>("#welcome-link")!.href).toBe(LINK);
    expect(document.activeElement).toBe(box.querySelector(".wb-step-title"));
    expect(onDone).toHaveBeenCalledTimes(1);
    // Done is done: not read again.
    tab("visible");
    await settle();
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("nothing new: the screen and the focus are left alone, and only a press is answered", async () => {
    await open({});
    const link = box.querySelector<HTMLElement>("#welcome-setup")!;
    link.focus();
    tab("visible");
    await settle();
    expect(box.querySelector("#welcome-setup")).toBe(link);
    expect(document.activeElement).toBe(link);
    expect(box.querySelector("#welcome-note")!.textContent).toBe("");
    box.querySelector<HTMLElement>("#welcome-check")!.click();
    expect(box.querySelector("#welcome-note")!.textContent).toBe(ui.uiWelcomeLoading);
    await settle();
    expect(box.querySelector("#welcome-setup")).toBe(link);
    expect(box.querySelector("#welcome-note")!.textContent).toBe(ui.uiWelcomeNothingNew);
  });

  it("a read that fails keeps the link and says so; the next one that works clears it", async () => {
    const load = vi.fn(async (): Promise<CollectiveState> => NONE);
    await open({ load });
    const link = box.querySelector("#welcome-setup");
    load.mockRejectedValueOnce(new PublishError("unreachable", "no answer"));
    tab("visible");
    await settle();
    expect(box.querySelector("#welcome-setup")).toBe(link);
    expect(box.querySelector("#welcome-note")!.textContent).toBe(ui.uiWelcomeUnreachable);
    tab("visible");
    await settle();
    expect(box.querySelector("#welcome-note")!.textContent).toBe("");
  });

  it("one read at a time, and a press during a quiet one is still answered", async () => {
    const first = later();
    const second = later();
    const load = vi.fn<() => Promise<CollectiveState>>().mockReturnValueOnce(first.answer).mockReturnValueOnce(second.answer);
    await open({ load });
    tab("visible");
    expect(load).toHaveBeenCalledTimes(1);
    first.give(NONE);
    await settle();
    tab("visible");
    tab("visible");
    box.querySelector<HTMLElement>("#welcome-check")!.click();
    expect(load).toHaveBeenCalledTimes(2);
    second.give(NONE);
    await settle();
    expect(box.querySelector("#welcome-note")!.textContent).toBe(ui.uiWelcomeNothingNew);
  });

  it("nothing after destroy(): no read, and an answer that arrives late is dropped", async () => {
    const onDone = vi.fn();
    const members = vi.fn(async () => []);
    const late = later();
    const load = vi.fn<() => Promise<CollectiveState>>().mockResolvedValueOnce(NONE).mockReturnValueOnce(late.answer);
    await open({ load, onDone, members });
    tab("visible");
    handle!.destroy();
    late.give(DONE);
    await settle();
    tab("visible");
    await settle();
    expect(load).toHaveBeenCalledTimes(2);
    expect(box.querySelector("#welcome-setup")).not.toBeNull();
    expect(onDone).not.toHaveBeenCalled();
    expect(members).not.toHaveBeenCalled();
  });
});

describe("your members on the map (#74, design N1/N2)", () => {
  const ingegno: Member = { id: "ingegno", name: "Ingegno", endpoint: "https://gitlab.example/ingegno.json", onPod: false, contact: [{ type: "email", value: "hello@ingegno.example" }], webId: null, standing: "invite" };
  const onPod: Member = { id: "weld-done", name: "Weld Done", endpoint: "https://weld-done.pod.example/space.ttl", onPod: true, contact: [], webId: "https://weld-done.pod.example/profile/card#me", standing: "invite" };

  it("done: one row per member, its card, file or pod, how to reach it, and its own copy button", async () => {
    await open({ load: async () => DONE, members: async () => [ingegno, onPod] });
    expect(box.querySelector("#welcome-members-title")!.textContent).toBe(ui.uiMembersTitle.replace("{count}", "2").replace("{name}", "ZZ Net"));
    const rows = box.querySelectorAll<HTMLElement>(".wb-member");
    expect(rows).toHaveLength(2);
    expect(rows[0].querySelector<HTMLAnchorElement>("a")!.href).toBe("https://mapsofmaking.org/?space=ingegno");
    expect(rows[0].querySelector(".wb-member-kind")!.textContent).toBe(ui.uiMembersOnFile);
    expect(rows[0].querySelector(".wb-member-reach")!.textContent).toBe("hello@ingegno.example");
    expect(rows[1].querySelector(".wb-member-kind")!.textContent).toBe(ui.uiMembersOnPod);
    expect(rows[1].querySelector(".wb-member-reach")!.textContent).toBe(ui.uiMembersNoContact);
    expect(box.querySelectorAll("[data-member-copy]")).toHaveLength(2);
    // One preview for the list, folded; the invitation still there, still one primary button.
    expect(box.querySelectorAll("details")).toHaveLength(1);
    expect(box.querySelector<HTMLDetailsElement>("#welcome-message")!.open).toBe(false);
    expect(box.querySelector<HTMLAnchorElement>("#welcome-link")!.href).toBe(LINK);
    expect(box.querySelectorAll(".btn-primary")).toHaveLength(1);
  });

  it("one member: the title says so", async () => {
    await open({ load: async () => DONE, members: async () => [ingegno] });
    expect(box.querySelector("#welcome-members-title")!.textContent).toBe(ui.uiMembersTitleOne.replace("{name}", "ZZ Net"));
  });

  it("copying: the whole message goes out, said under that button, and the open preview shows that one", async () => {
    const writeText = vi.fn(async (_text: string) => {});
    Object.assign(navigator, { clipboard: { writeText } });
    await open({ load: async () => DONE, members: async () => [ingegno, onPod] });
    const details = box.querySelector<HTMLDetailsElement>("#welcome-message")!;
    details.open = true;
    expect(box.querySelector("#welcome-message-box")!.textContent).toContain("Ingegno");

    box.querySelectorAll<HTMLButtonElement>("[data-member-copy]")[1].click();
    await settle();
    const sent = writeText.mock.calls[0][0];
    expect(sent).toContain(LINK);
    expect(sent).not.toContain("?from=");
    expect(sent).toContain("Weld Done");
    const rows = box.querySelectorAll<HTMLElement>(".wb-member");
    expect(rows[1].querySelector(".wb-member-copied")!.textContent).toBe(ui.uiMembersCopied);
    expect(rows[0].querySelector(".wb-member-copied")!.textContent).toBe("");
    expect(details.open).toBe(true);
    expect(box.querySelector("#welcome-message-box")!.textContent).toContain("Weld Done");

    box.querySelectorAll<HTMLButtonElement>("[data-member-copy]")[0].click();
    await settle();
    // A file's message holds the claim link to home, whole; the preview shows it short.
    expect(writeText.mock.calls[1][0]).toContain("https://home.mapsofmaking.org/?from=" + encodeURIComponent(ingegno.endpoint));
    const preview = box.querySelector("#welcome-message-box")!;
    expect(preview.textContent).toContain("home.mapsofmaking.org/?from=gitlab.example/ingegno.");
    expect(preview.textContent).not.toContain("https://");
  });

  it("a space that asked, or is a member, has no button: its row says so, and the preview is for one to invite", async () => {
    const members = vi.fn(async (): Promise<Member[]> => [{ ...onPod, standing: "member" }, { ...onPod, id: "asker", name: "Asker", standing: "asked" }, ingegno]);
    await open({ load: async () => DONE, members });
    expect(members).toHaveBeenCalledWith(collective);
    const rows = box.querySelectorAll<HTMLElement>(".wb-member");
    expect(rows[0].querySelector(".wb-member-reach")!.textContent).toBe(ui.uiMembersIn.replace("{name}", "ZZ Net"));
    expect(rows[1].querySelector(".wb-member-reach")!.textContent).toBe(ui.uiMembersAsked);
    expect([...rows].map((row) => row.querySelectorAll("button").length)).toEqual([0, 0, 1]);
    expect(box.querySelector("#welcome-message-box")!.textContent).toContain("Ingegno");

    // The button copies its own row's message, wherever the row is in the list.
    const writeText = vi.fn(async (_text: string) => {});
    Object.assign(navigator, { clipboard: { writeText } });
    rows[2].querySelector("button")!.click();
    await settle();
    expect(writeText.mock.calls[0][0]).toContain("Hello Ingegno");
  });

  it("nobody left to invite: the list, and no message to preview", async () => {
    await open({ load: async () => DONE, members: async () => [{ ...onPod, standing: "asked" }] });
    expect(box.querySelectorAll(".wb-member")).toHaveLength(1);
    expect(box.querySelector("#welcome-message")).toBeNull();
    expect(box.querySelector("[data-member-copy]")).toBeNull();
    expect(box.querySelector("#welcome-link")).not.toBeNull();
  });

  it("a map that doesn't answer costs the list, never the invitation", async () => {
    await open({ load: async () => DONE, members: async () => { throw new Error("502"); } });
    expect(text()).toContain(ui.uiMembersFailed);
    expect(box.querySelector<HTMLAnchorElement>("#welcome-link")!.href).toBe(LINK);
    expect(box.querySelector("#welcome-copy")).not.toBeNull();
  });

  it("no member yet says so; not done, the map isn't asked", async () => {
    await open({ load: async () => DONE, members: async () => [] });
    expect(text()).toContain(ui.uiMembersNone.replace("{name}", "ZZ Net"));
    handle?.destroy();
    const members = vi.fn(async () => [ingegno]);
    await open({ members });
    expect(members).not.toHaveBeenCalled();
  });
});

describe("shortLink", () => {
  it("drops the scheme, reads escapes, cuts long ones", () => {
    expect(shortLink("https://backoffice.mapsofmaking.org/?collective=https://maakbib.pod.mapsofmaking.org/config.ttl"))
      .toBe("backoffice.mapsofmaking.org/?collective=maakbib.pod…");
    expect(shortLink("https://a.example/x")).toBe("a.example/x");
    expect(shortLink("https://a.example/%E0%A4%A")).toBe("a.example/%E0%A4%A");
  });
});

describe("on the page", () => {
  beforeEach(() => {
    vi.stubGlobal("ResizeObserver", class { disconnect() {} observe() {} });
    vi.stubGlobal("matchMedia", () => ({ matches: true, addEventListener: () => {} }));
  });

  it("a published network opens it first, mounts it once, and the hexes say done when the pod does", async () => {
    const root = document.createElement("div");
    document.body.append(root);
    const load = vi.fn(async (): Promise<CollectiveState> => NONE);
    const base = parseTree(readFileSync(join(__dirname, "../../public/onboarding.ttl"), "utf8"));
    const page = renderPage(root, base, {
      mode: "workbench", who: "x", done: new Set(["describe", "keep"]), draft: { kind: "network", name: "ZZ Net", description: "Tests." },
      fold: { folded: false }, onSignIn: () => {}, onSignOut: () => {}, readOffers: async () => "open", welcome: { podRoot: ROOT, load },
    } as never);
    const hex = (id: string) => root.querySelector<HTMLElement>(`#hexes button[data-tile="${id}"]`)!;
    expect(hex("welcome").className).toContain("open");
    hex("welcome").click();
    await settle();
    expect(load).toHaveBeenCalledTimes(1);
    expect(root.querySelector("#welcome-setup")!.getAttribute("href")).toContain("?setup=" + ROOT + "&title=ZZ%20Net&description=Tests.");

    // Another tile is open: coming back to the tab reads nothing and redraws nothing. Opened again, it is read again.
    hex("change").click();
    tab("visible");
    await settle();
    expect(load).toHaveBeenCalledTimes(1);
    load.mockResolvedValue(DONE);
    hex("welcome").click();
    await settle();
    expect(load).toHaveBeenCalledTimes(2);
    expect(hex("welcome").className).toContain("done");
    expect(root.querySelector("#welcome-link")).not.toBeNull();
    page.destroy();
    root.remove();
  });
});
