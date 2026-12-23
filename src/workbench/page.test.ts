import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createIdentities, defineSolidAccount, type SolidAccount, type SwitchChoice } from "solid-kit-core";
import { parseTree } from "../tree/parse";
import { renderPage, type PageOptions } from "./page";
import type { Draft } from "./previews";

const tree = parseTree(readFileSync(join(__dirname, "../../public/onboarding.ttl"), "utf8"));

let observers: { disconnect: ReturnType<typeof vi.fn> }[] = [];
let mediaListeners = 0;

beforeEach(() => {
  observers = [];
  mediaListeners = 0;
  vi.stubGlobal(
    "ResizeObserver",
    class {
      disconnect = vi.fn();
      observe() {}
      constructor() {
        observers.push(this);
      }
    }
  );
  vi.stubGlobal("matchMedia", () => ({
    matches: true,
    addEventListener: (_t: string, _l: unknown, o?: { signal?: AbortSignal }) => {
      mediaListeners++;
      o?.signal?.addEventListener("abort", () => mediaListeners--);
    },
  }));
});

const options = (mode: PageOptions["mode"], done = new Set<string>()): PageOptions => ({
  mode,
  who: "Atelier",
  done,
  draft: {},
  fold: { folded: false },
  onSignIn: () => {},
  onSignOut: () => {},
});

const submit = (root: HTMLElement) => {
  root.querySelector<HTMLInputElement>("#f-name")!.value = "Atelier";
  root.querySelector<HTMLInputElement>("#f-city")!.value = "Anderlecht";
  // The pin, as where.ts leaves it in the form.
  for (const [name, v] of [["lat", "50.84"], ["lon", "4.33"], ["country", "BE"]]) {
    (root.querySelector("form")!.elements.namedItem(name) as HTMLInputElement).value = v;
  }
  root.querySelector("form")!.dispatchEvent(new Event("submit", { cancelable: true, bubbles: true }));
};

describe("renderPage", () => {
  it("undoes its observers and listeners on destroy, so a redraw never stacks them", () => {
    const root = document.createElement("div");
    const page = renderPage(root, tree, options("onboarding"));
    expect(observers).toHaveLength(2);
    expect(mediaListeners).toBe(1);
    page.destroy();
    expect(observers.every((o) => o.disconnect.mock.calls.length === 1)).toBe(true);
    expect(mediaListeners).toBe(0);
  });

  it("signed out, tile A's form marks it done in this tab", () => {
    const root = document.createElement("div");
    const done = new Set<string>();
    renderPage(root, tree, options("onboarding", done));
    submit(root);
    expect(done.has("describe")).toBe(true);
  });

  it("signed out, the card's way on takes the focus", () => {
    const root = document.createElement("div");
    document.body.append(root);
    renderPage(root, tree, options("onboarding", new Set<string>()));
    submit(root);
    expect(document.activeElement).toBe(root.querySelector('[data-go="keep"]'));
    root.remove();
  });

  it("signed out, tile A's form without a city draws no card and goes to the city", () => {
    const root = document.createElement("div");
    document.body.append(root);
    const done = new Set<string>();
    renderPage(root, tree, options("onboarding", done));
    root.querySelector<HTMLInputElement>("#f-name")!.value = "Atelier";
    root.querySelector("form")!.dispatchEvent(new Event("submit", { cancelable: true, bubbles: true }));
    expect(done.size).toBe(0);
    expect(document.activeElement).toBe(root.querySelector("#f-city"));
    root.remove();
  });

  it("signed in, tile A's form never marks anything done: the pod is the map (AC4)", () => {
    const root = document.createElement("div");
    const done = new Set<string>();
    renderPage(root, tree, options("workbench", done));
    submit(root);
    expect(done.size).toBe(0);
  });

  it("signed in, the button shows the card from the draft, still not done", () => {
    const root = document.createElement("div");
    const done = new Set<string>();
    renderPage(root, tree, options("workbench", done));
    submit(root);
    expect(root.querySelector("#f-describe")).toBeNull();
    expect(root.querySelector("#fix")).not.toBeNull();
    expect(done.size).toBe(0);
  });

  it("signed in, the card's way on opens tile B, not a locked preview", () => {
    const root = document.createElement("div");
    document.body.append(root);
    renderPage(root, tree, { ...options("workbench"), publishSpace: async () => ({ kind: "written" }) } as unknown as PageOptions);
    submit(root);
    root.querySelector<HTMLElement>('[data-go="keep"]')!.click();
    expect(root.querySelector(".wb-step-title")!.textContent).not.toContain("Out there for real");
    expect(root.querySelector("#publish-go")).not.toBeNull();
    root.remove();
  });

  it("selects a reached tile, never fog, when nothing is open", () => {
    const root = document.createElement("div");
    const everything = new Set(tree.tiles.map((t) => t.id));
    renderPage(root, tree, options("onboarding", everything));
    expect(root.querySelector('[aria-current="step"]')).not.toBeNull();
    expect(root.querySelector(".wb-step-title")!.textContent).not.toBe("Still to discover");
  });
});

describe("renderPage keeps the draft (14.2 AC7)", () => {
  const type = (root: HTMLElement, name: string, value: string) => {
    const input = root.querySelector<HTMLInputElement>(`[name="${name}"]`)!;
    input.value = value;
    input.dispatchEvent(new Event("input", { bubbles: true }));
  };

  it("signed out, every edit goes to the shell", () => {
    const root = document.createElement("div");
    document.body.append(root);
    const onDraft = vi.fn();
    renderPage(root, tree, { ...options("onboarding"), onDraft });
    type(root, "name", "Weld Done");
    expect(onDraft).toHaveBeenLastCalledWith(expect.objectContaining({ name: "Weld Done" }));
    root.remove();
  });

  it("signed in, nothing is kept: tile A isn't on the pod yet", () => {
    const root = document.createElement("div");
    const onDraft = vi.fn();
    renderPage(root, tree, { ...options("workbench"), onDraft });
    type(root, "name", "Weld Done");
    expect(onDraft).not.toHaveBeenCalled();
  });

  it("Start over asks in the page, then clears the draft and the card", () => {
    const root = document.createElement("div");
    document.body.append(root);
    const draft = { name: "Weld Done", city: "Marolles" };
    const done = new Set<string>();
    const onDraft = vi.fn();
    renderPage(root, tree, { ...options("onboarding", done), draft, onDraft });
    const click = (id: string) => root.querySelector<HTMLButtonElement>(`#${id}`)!.click();
    click("start-over");
    expect(root.querySelector<HTMLElement>("#start-over-confirm")!.hidden).toBe(false);
    expect(document.activeElement).toBe(root.querySelector("#clear-yes"));
    click("clear-no");
    expect(root.querySelector<HTMLElement>("#start-over-confirm")!.hidden).toBe(true);
    expect(draft).toEqual({ name: "Weld Done", city: "Marolles" });
    click("start-over");
    click("clear-yes");
    expect(draft).toEqual({});
    expect(onDraft).toHaveBeenLastCalledWith({});
    expect(root.querySelector<HTMLInputElement>("#f-name")!.value).toBe("");
    expect(document.activeElement).toBe(root.querySelector("#f-name"));
    root.remove();
  });
});

describe("renderPage, review fixes (14.2)", () => {
  it("a geocoder answer that lands after Start over doesn't bring the draft back", async () => {
    const { timing } = await import("./where");
    Object.assign(timing, { minWait: 0, retryGap: 0, tick: 0 });
    let answer!: (r: Response) => void;
    vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>((r) => (answer = r))));
    const root = document.createElement("div");
    document.body.append(root);
    const draft: Record<string, string> = {};
    const onDraft = vi.fn();
    renderPage(root, tree, { ...options("onboarding"), draft, onDraft });
    const city = root.querySelector<HTMLInputElement>("#f-city")!;
    root.querySelector<HTMLInputElement>("#f-name")!.value = "Weld Done";
    city.value = "Marolles";
    city.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
    root.querySelector<HTMLButtonElement>("#start-over")!.click();
    root.querySelector<HTMLButtonElement>("#clear-yes")!.click();
    answer(Response.json({ lat: 50.8, lon: 4.3, country_code: "be", postcode: "1000", display_name: "Marolles, Bruxelles" }));
    await new Promise((r) => setTimeout(r, 10));
    expect(draft).toEqual({});
    expect(onDraft).toHaveBeenLastCalledWith({});
    root.remove();
    vi.unstubAllGlobals();
  });

  it("a draft with a town and no pin asks the geocoder when the page opens (forwarded from genjson, 14.8)", async () => {
    const { timing } = await import("./where");
    Object.assign(timing, { minWait: 0, retryGap: 0, tick: 0 });
    const fetchMock = vi.fn(async () =>
      Response.json({ lat: 50.8, lon: 4.3, country_code: "be", postcode: "1000", display_name: "Marolles, Bruxelles" })
    );
    vi.stubGlobal("fetch", fetchMock);
    const root = document.createElement("div");
    document.body.append(root);
    const draft: Record<string, string> = { name: "Weld Done", street: "Rue Haute 12", city: "Bruxelles" };
    renderPage(root, tree, { ...options("onboarding"), draft });
    await new Promise((r) => setTimeout(r, 10));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(draft.lat).toBe("50.8");
    expect(draft.country).toBe("BE");
    root.remove();
    vi.unstubAllGlobals();
  });

  it("a draft that already has its pin doesn't ask again", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const root = document.createElement("div");
    document.body.append(root);
    const draft = { name: "Weld Done", city: "Bruxelles", lat: "50.8", lon: "4.3", country: "BE", place: "Marolles" };
    renderPage(root, tree, { ...options("onboarding"), draft });
    await new Promise((r) => setTimeout(r, 10));
    expect(fetchMock).not.toHaveBeenCalled();
    root.remove();
    vi.unstubAllGlobals();
  });

  it("tidies the field Enter submitted from", () => {
    const root = document.createElement("div");
    const draft: Record<string, string> = {};
    renderPage(root, tree, { ...options("onboarding"), draft });
    root.querySelector<HTMLInputElement>("#f-logo")!.value = "welddone.example/logo.png";
    submit(root);
    expect(draft.logo).toBe("https://welddone.example/logo.png");
  });
});

describe("tile A starts from a file someone already has (#73)", () => {
  const ingegno = (): { draft: Draft; notCarried: string[] } => ({
    draft: { name: "Ingegno", city: "Gent", country: "BE", lat: "51.05", lon: "3.66", place: "Gent", memberOf: ["urn:mak:network/maakbib"] },
    notCarried: ["state", "contact.facebook"],
  });

  it("reads the address given, fills the form, names what isn't carried over, and keeps the draft", async () => {
    const root = document.createElement("div");
    document.body.append(root);
    const kept: unknown[] = [];
    const readFile = vi.fn(async (_url: string) => ({ draft: { ...ingegno().draft, notCarried: ingegno().notCarried }, notCarried: ingegno().notCarried }));
    const opts = { ...options("onboarding"), readFile, onDraft: (d: unknown) => kept.push(JSON.parse(JSON.stringify(d))) };
    renderPage(root, tree, opts);
    root.querySelector<HTMLButtonElement>("#import-open")!.click();
    expect(root.querySelector<HTMLElement>("#import-row")!.hidden).toBe(false);
    root.querySelector<HTMLInputElement>("#f-import")!.value = "gitlab.com/x/ingegno.json";
    root.querySelector<HTMLButtonElement>("#import-go")!.click();
    await vi.waitFor(() => expect(root.querySelector<HTMLInputElement>("#f-name")!.value).toBe("Ingegno"));
    expect(readFile).toHaveBeenCalledWith("https://gitlab.com/x/ingegno.json");
    expect(root.querySelector("#not-carried")!.textContent).toContain("state, contact.facebook");
    expect(opts.draft.memberOf).toEqual(["urn:mak:network/maakbib"]);
    expect(kept.length).toBeGreaterThan(0);
    // The file's pin holds: the form has it, nothing asks the geocoder again.
    expect((root.querySelector("form")!.elements.namedItem("lat") as HTMLInputElement).value).toBe("51.05");
    root.remove();
  });

  it("Enter in the box reads the file, and never submits the form", async () => {
    const root = document.createElement("div");
    document.body.append(root);
    const done = new Set<string>();
    const readFile = vi.fn(async (_url: string) => ({ problem: "unread" as const, error: "HTTP 404" }));
    renderPage(root, tree, { ...options("onboarding", done), readFile });
    root.querySelector<HTMLButtonElement>("#import-open")!.click();
    const box = root.querySelector<HTMLInputElement>("#f-import")!;
    box.value = "https://x.example/f.json";
    box.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    await vi.waitFor(() => expect(root.querySelector("#import-status")!.textContent).toContain("HTTP 404"));
    expect(done.has("describe")).toBe(false);
    root.remove();
  });

  it("opened with ?from= and nothing typed, reads it at once; with a draft of this browser's own, only fills the box", async () => {
    const empty = document.createElement("div");
    document.body.append(empty);
    const readFile = vi.fn(async (_url: string) => ingegno());
    renderPage(empty, tree, { ...options("onboarding"), readFile, importFrom: "https://x.example/f.json" });
    await vi.waitFor(() => expect(empty.querySelector<HTMLInputElement>("#f-name")!.value).toBe("Ingegno"));
    empty.remove();

    const typed = document.createElement("div");
    const read2 = vi.fn();
    renderPage(typed, tree, { ...options("onboarding"), draft: { name: "Mine" }, readFile: read2, importFrom: "https://x.example/f.json" });
    expect(read2).not.toHaveBeenCalled();
    expect(typed.querySelector<HTMLInputElement>("#f-import")!.value).toBe("https://x.example/f.json");
    expect(typed.querySelector<HTMLElement>("#import")!.hidden).toBe(false);
  });

  it("signed in, the form offers no import: tile A is the pod's", () => {
    const root = document.createElement("div");
    renderPage(root, tree, options("workbench"));
    expect(root.querySelector("#import")).toBeNull();
  });
});

describe("tile A's import never replaces typed work unseen (review of #73)", () => {
  it("a file read while a draft exists asks first; Keep it leaves the draft, Replace it applies the file", async () => {
    const root = document.createElement("div");
    document.body.append(root);
    const opts = { ...options("onboarding"), draft: { name: "Mine" } as Draft, importFrom: "https://x.example/f.json", readFile: vi.fn(async (_url: string) => ({ draft: { name: "Theirs" } as Draft, notCarried: [] })) };
    renderPage(root, tree, opts);
    root.querySelector<HTMLButtonElement>("#import-go")!.click();
    await vi.waitFor(() => expect(root.querySelector<HTMLElement>("#import-confirm")!.hidden).toBe(false));
    expect(opts.draft.name).toBe("Mine");
    root.querySelector<HTMLButtonElement>("#import-keep")!.click();
    expect(opts.draft.name).toBe("Mine");
    root.querySelector<HTMLButtonElement>("#import-go")!.click();
    await vi.waitFor(() => expect(root.querySelector<HTMLElement>("#import-confirm")!.hidden).toBe(false));
    root.querySelector<HTMLButtonElement>("#import-replace")!.click();
    expect(opts.draft.name).toBe("Theirs");
    expect(root.querySelector<HTMLInputElement>("#f-name")!.value).toBe("Theirs");
    root.remove();
  });

  it("shows what tile A has no field for, and leaves it out on request", () => {
    const root = document.createElement("div");
    const draft: Draft = { name: "Ingegno", memberOf: ["urn:mak:network/maakbib"], sdgs: [4], knowsAbout: ["wood"], hours: "Thu 18-21" };
    renderPage(root, tree, { ...options("onboarding"), draft });
    const line = root.querySelector("#from-file")!.textContent!;
    expect(line).toContain("maakbib");
    expect(line).toContain("wood");
    root.querySelector<HTMLButtonElement>("#from-file-drop")!.click();
    expect(draft).toEqual({ name: "Ingegno" });
    expect(root.querySelector("#from-file")).toBeNull();
  });
});

describe("the header's account menu (solid-kit-core's <solid-account>)", () => {
  const webId = "https://atelier.pod.mapsofmaking.org/profile/card#me";
  const accountIn = (root: HTMLElement) => root.querySelector<SolidAccount>(".wb-who solid-account")!;

  it("signed in, carries the WebID, the name shown and the remembered identities", () => {
    const root = document.createElement("div");
    const identities = createIdentities("mom-home-test:identities");
    renderPage(root, tree, { ...options("workbench"), webId, identities });
    const account = accountIn(root);
    expect(account.webId).toBe(webId);
    expect(account.name).toBe("Atelier");
    expect(account.identities).toBe(identities);
  });

  it("signed out, is drawn signed out with the page's words, whatever WebID was passed", () => {
    const root = document.createElement("div");
    renderPage(root, tree, { ...options("onboarding"), webId });
    const account = accountIn(root);
    expect(account.webId).toBeNull();
    expect(account.prompt).toBe("On the map already?");
    expect(account.signInLabel).toBe("Sign in");
  });

  it("hands each choice to the shell, and nothing after the page is destroyed", () => {
    const root = document.createElement("div");
    const onSignIn = vi.fn();
    const onSignOut = vi.fn();
    const onSwitch = vi.fn();
    const page = renderPage(root, tree, { ...options("workbench"), webId, onSignIn, onSignOut, onSwitch });
    const account = accountIn(root);
    const choice: SwitchChoice = { kind: "another" };
    account.dispatchEvent(new CustomEvent("solid-account-signin", { bubbles: true, composed: true }));
    account.dispatchEvent(new CustomEvent("solid-account-signout", { bubbles: true, composed: true }));
    account.dispatchEvent(new CustomEvent("solid-account-switch", { detail: choice, bubbles: true, composed: true }));
    expect(onSignIn).toHaveBeenCalledTimes(1);
    expect(onSignOut).toHaveBeenCalledTimes(1);
    expect(onSwitch).toHaveBeenCalledWith(choice);
    page.destroy();
    account.dispatchEvent(new CustomEvent("solid-account-signout", { bubbles: true, composed: true }));
    expect(onSignOut).toHaveBeenCalledTimes(1);
  });

  // Last in the file: once defined, the element stays defined for every later test here.
  it("defined, signed out, its Sign in button opens the sign-in", () => {
    defineSolidAccount();
    const root = document.createElement("div");
    document.body.append(root);
    const onSignIn = vi.fn();
    renderPage(root, tree, { ...options("onboarding"), onSignIn });
    root.querySelector<HTMLButtonElement>(".wb-who .account-signin")!.click();
    expect(onSignIn).toHaveBeenCalledTimes(1);
    root.remove();
  });

  // solid-kit-core 0.3: signed out, the WebIDs remembered on this browser are offered in the header itself.
  const signedOutWith = (key: string, remembered: { webId: string; issuer: string; name: string }[]) => {
    defineSolidAccount();
    const identities = createIdentities(key);
    identities.forgetAll();
    for (const i of [...remembered].reverse()) identities.remember(i);
    const root = document.createElement("div");
    document.body.append(root);
    const onSwitch = vi.fn();
    const onSignIn = vi.fn();
    renderPage(root, tree, { ...options("onboarding"), identities, onSwitch, onSignIn });
    return { root, identities, onSwitch, onSignIn, account: root.querySelector(".wb-who .account")! };
  };
  const team = { webId: "https://mom-team.pod.mapsofmaking.org/profile/card#me", issuer: "https://pod.mapsofmaking.org/", name: "mom-team" };
  const openfab = { webId: "https://openfab.example/profile/card#me", issuer: "https://idp.openfab.example/", name: "OpenFab" };

  it("signed out, nothing remembered: the prompt and Sign in, as before, and no list", () => {
    const { root, account } = signedOutWith("mom-home-test:none", []);
    expect(Array.from(account.children, (c) => c.className)).toEqual(["account-prompt", "account-signin"]);
    expect(root.querySelector(".switch-list")).toBeNull();
    root.remove();
  });

  it("signed out, the WebIDs remembered are listed inline between the prompt and Sign in", () => {
    const { root, account } = signedOutWith("mom-home-test:two", [team, openfab]);
    expect(Array.from(account.children, (c) => c.className)).toEqual(["account-prompt", "switch-list", "account-signin"]);
    expect(Array.from(root.querySelectorAll<HTMLElement>(".wb-who .switch-row"), (li) => li.dataset.webid)).toEqual([team.webId, openfab.webId]);
    expect(root.querySelector(".wb-who .account-pop")).toBeNull();
    root.remove();
  });

  it("signed out, picking a remembered WebID hands the shell the identity to switch to; Sign in still opens the sign-in", () => {
    const { root, onSwitch, onSignIn } = signedOutWith("mom-home-test:pick", [team, openfab]);
    root.querySelector<HTMLButtonElement>(`.wb-who .switch-row[data-webid="${openfab.webId}"] .switch-pick`)!.click();
    expect(onSwitch).toHaveBeenCalledWith({ kind: "identity", identity: openfab });
    root.querySelector<HTMLButtonElement>(".wb-who .account-signin")!.click();
    expect(onSignIn).toHaveBeenCalledTimes(1);
    root.remove();
  });

  it("signed out, × forgets that WebID on this browser; the last one gone, the header is the plain sign-in again", () => {
    const { root, identities, onSwitch } = signedOutWith("mom-home-test:forget", [team]);
    root.querySelector<HTMLButtonElement>(".wb-who .switch-forget")!.click();
    expect(identities.list()).toEqual([]);
    expect(onSwitch).not.toHaveBeenCalled();
    expect(root.querySelector(".wb-who .switch-list")).toBeNull();
    expect(Array.from(root.querySelector(".wb-who .account")!.children, (c) => c.className)).toEqual(["account-prompt", "account-signin"]);
    root.remove();
  });
});

describe("tile A from the map's record (?space=)", () => {
  const record = () => ({ draft: { name: "Theirs", city: "Gent", lat: "51.05", lon: "3.72", country: "BE", place: "Gent", pinFrom: "file", filledFrom: "map" } as Draft, notCarried: [] });
  const mount = (over: Partial<PageOptions>) => {
    const root = document.createElement("div");
    document.body.append(root);
    const opts = { ...options("onboarding"), fromMap: "theirs", readMap: vi.fn(async (_id: string) => record()), ...over };
    renderPage(root, tree, opts);
    return { root, opts };
  };

  it("nothing typed: fills the form, and says to keep the name where it can be seen", async () => {
    const { root, opts } = mount({});
    await vi.waitFor(() => expect(root.querySelector<HTMLInputElement>("#f-name")!.value).toBe("Theirs"));
    expect(opts.readMap).toHaveBeenCalledWith("theirs");
    expect(root.querySelector<HTMLElement>("#import")!.hidden).toBe(false);
    expect(root.querySelector("#import-status")!.textContent).toContain("Keep the name");
    root.remove();
  });

  it("a name with accents, apostrophes, quotes and markup shows as it is, and can be changed", async () => {
    const name = `L'Établi d’Orléans "Fab & Co" <b>Łódź</b>`;
    const { root, opts } = mount({ readMap: async () => ({ draft: { ...record().draft, name }, notCarried: [] }) });
    const field = () => root.querySelector<HTMLInputElement>("#f-name")!;
    await vi.waitFor(() => expect(field().value).toBe(name));
    expect(field().readOnly || field().disabled).toBe(false);
    field().value = "Autre nom";
    field().dispatchEvent(new Event("input", { bubbles: true }));
    expect(opts.draft.name).toBe("Autre nom");
    root.remove();
  });

  it("a draft of this browser's own: asks first; Keep it keeps it, Replace it takes the map's", async () => {
    for (const [button, name] of [["#import-keep", "Mine"], ["#import-replace", "Theirs"]]) {
      const { root, opts } = mount({ draft: { name: "Mine" } });
      await vi.waitFor(() => expect(root.querySelector<HTMLElement>("#import-confirm")!.hidden).toBe(false));
      expect(root.querySelector("#import-confirm-q")!.textContent).toContain("what the map has");
      expect(opts.draft.name).toBe("Mine");
      root.querySelector<HTMLButtonElement>(button)!.click();
      expect(opts.draft.name).toBe(name);
      root.remove();
    }
  });

  it("not a listed space: says so and leaves the form empty", async () => {
    const { root, opts } = mount({ readMap: async () => ({ problem: "not-listed" as const }) });
    await vi.waitFor(() => expect(root.querySelector("#import-status")!.textContent).toContain("no unclaimed space"));
    expect(opts.draft).toEqual({});
    root.remove();
  });

  it("signed in, nothing is read: tile A is the pod's", () => {
    const readMap = vi.fn();
    renderPage(document.createElement("div"), tree, { ...options("workbench"), fromMap: "theirs", readMap });
    expect(readMap).not.toHaveBeenCalled();
  });
});
