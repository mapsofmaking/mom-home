import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const podFetch = vi.fn();
vi.mock("../lib/auth", () => ({ authFetch: podFetch }));
const ph = {
  init: vi.fn(), opt_in_capturing: vi.fn(), opt_out_capturing: vi.fn(), reset: vi.fn(), capture: vi.fn(),
};
vi.mock("posthog-js/dist/module.no-external", () => ({ default: ph }));

const { cleanUrl, forgetErrors, lastErrors, note, watchErrors } = await import("./errors");
const { findEmail } = await import("./email");
const { parseSettings } = await import("./settings");
const { sendReport } = await import("./send");
const { blank } = await import("./shot");
const { mountReport } = await import("./button");
const analytics = await import("./analytics");
const { WORDS } = await import("./words");

const tick = () => new Promise((r) => setTimeout(r));
const ME = "https://atelier.pod.mapsofmaking.org/profile/card#me";

beforeEach(() => {
  document.body.innerHTML = '<div id="app"><h1>Say who you are</h1></div>';
  localStorage.clear();
  forgetErrors();
  vi.clearAllMocks();
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) { this.open = true; };
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) { this.open = false; };
  URL.createObjectURL = () => "blob:shot";
  URL.revokeObjectURL = () => {};
});
afterEach(() => vi.restoreAllMocks());

describe("settings", () => {
  it("is off without values, and refuses a personal PostHog key or a plain http service", () => {
    expect(parseSettings(null)).toEqual({ feedbackUrl: null, posthogKey: null });
    expect(parseSettings({ feedbackUrl: "http://x.org", posthogKey: "phx_secret" })).toEqual({ feedbackUrl: null, posthogKey: null });
    expect(parseSettings({ feedbackUrl: "https://f.org/", posthogKey: "phc_a1" })).toEqual({ feedbackUrl: "https://f.org", posthogKey: "phc_a1" });
  });
});

describe("errors", () => {
  it("takes sign-in values off addresses, the fragment's included", () => {
    expect(cleanUrl("https://home.org/?code=abc&state=x&space=9")).toBe("https://home.org/?space=9");
    expect(cleanUrl("https://home.org/#access_token=abc")).toBe("https://home.org/");
    expect(cleanUrl(ME)).toBe(ME);
  });
  it("keeps the last ten, console warnings included, and gives the console back", () => {
    const real = vi.fn();
    const before = console.warn;
    console.warn = real;
    const stop = watchErrors();
    console.warn("Could not read space.ttl:", new Error("403 at https://a.org/?code=zz"));
    expect(real).toHaveBeenCalledOnce();
    expect(lastErrors()[0].message).toBe("Could not read space.ttl: Error: 403 at https://a.org/");
    stop();
    expect(console.warn).toBe(real);
    console.warn = before;
    for (let i = 0; i < 12; i++) note(`e${i}`);
    expect(lastErrors()).toHaveLength(10);
    expect(lastErrors()[9].message).toBe("e11");
  });
});

describe("the email", () => {
  const turtle = (body: string) =>
    podFetch.mockImplementation(async () => {
      const res = new Response(`@prefix v: <http://www.w3.org/2006/vcard/ns#>. ${body}`, { headers: { "Content-Type": "text/turtle" } });
      Object.defineProperty(res, "url", { value: ME.split("#")[0] });
      return res;
    });
  const account = (webId: string) =>
    vi.fn(async (url: string) => {
      const at = "https://pod.mapsofmaking.org/.account/";
      const answers: Record<string, unknown> = {
        [at]: { controls: { account: { webId: at + "w" }, password: { create: at + "p" } } },
        [at + "w"]: { webIdLinks: { [webId]: "x" } },
        [at + "p"]: { passwordLogins: { "atelier@example.org": "x" } },
      };
      return new Response(JSON.stringify(answers[url]));
    }) as unknown as typeof fetch;

  it("comes from the profile, written straight or as a node", async () => {
    turtle("<#me> v:hasEmail <mailto:a@example.org>.");
    expect(await findEmail(ME)).toEqual({ email: "a@example.org", from: "profile" });
    turtle("<#me> v:hasEmail <#mail>. <#mail> v:value <mailto:b@example.org>.");
    expect(await findEmail(ME)).toEqual({ email: "b@example.org", from: "profile" });
  });
  it("else from the account, only when that account holds this WebID", async () => {
    turtle("<#me> v:fn \"Atelier\".");
    expect(await findEmail(ME, { plainFetch: account(ME) })).toEqual({ email: "atelier@example.org", from: "account" });
    expect(await findEmail(ME, { plainFetch: account("https://other.pod.mapsofmaking.org/profile/card#me") })).toBeNull();
  });
  it("never asks our server about a WebID from elsewhere, and never throws", async () => {
    podFetch.mockRejectedValue(new Error("down"));
    const plain = account(ME);
    expect(await findEmail("https://else.org/card#me", { plainFetch: plain })).toBeNull();
    expect(plain).not.toHaveBeenCalled();
  });
});

describe("the picture", () => {
  it("blanks the message to a member, which opens on their name", () => {
    document.body.innerHTML = '<div class="wb-message-box"><p>Hello Ingegno</p></div>';
    blank(document.body.firstElementChild!);
    expect(document.querySelector<HTMLElement>(".wb-message-box")!.style.opacity).toBe("0");
  });
  it("blanks passphrases and a network's members, nothing else", () => {
    document.body.innerHTML = '<input id="p-pass" type="text" value="Rock-Paper"><ul class="wb-members"></ul><p>kept</p>';
    const [pass, members, kept] = [...document.body.children] as HTMLElement[];
    [pass, members, kept].forEach(blank);
    expect((pass as HTMLInputElement).value).toBe("");
    expect(pass.outerHTML).not.toContain("Rock");
    expect(members.style.opacity).toBe("0");
    expect(kept.style.opacity).toBe("");
  });
});

describe("statistics", () => {
  it("load nothing before a yes, and stop on a no", async () => {
    analytics.resume("phc_a");
    await tick();
    expect(ph.init).not.toHaveBeenCalled();

    analytics.setAnswer("phc_a", true);
    await vi.waitFor(() => expect(ph.init).toHaveBeenCalled());
    expect(ph.init.mock.calls[0][1]).toMatchObject({ api_host: "https://eu.i.posthog.com", disable_session_recording: true, autocapture: false, person_profiles: "never" });
    document.body.insertAdjacentHTML("beforeend", '<button id="fold">Fold</button>');
    document.querySelector<HTMLElement>("#fold")!.click();
    expect(ph.capture).toHaveBeenCalledExactlyOnceWith("pressed", { control: "fold" });

    analytics.setAnswer("phc_a", false);
    expect(ph.opt_out_capturing).toHaveBeenCalled();
    document.querySelector<HTMLElement>("#fold")!.click();
    expect(ph.capture).toHaveBeenCalledOnce();
  });
  it("know nothing of a report, and a report nothing of them", async () => {
    analytics.setAnswer("phc_a", true);
    const send = vi.fn(async (..._: any[]) => ({ ok: true }) as const);
    mountReport({ settings: { feedbackUrl: "https://f.org", posthogKey: "phc_a" }, webId: () => ME, shoot: async () => null, find: async () => null, send });
    document.querySelector<HTMLElement>(".rp-open")!.click();
    document.querySelector<HTMLTextAreaElement>("#rp-message")!.value = "x";
    document.querySelector<HTMLInputElement>("#rp-email")!.value = "a@example.org";
    document.querySelector<HTMLElement>("#rp-send")!.click();
    await vi.waitFor(() => expect(send).toHaveBeenCalled());
    expect(send.mock.calls[0][1]).not.toHaveProperty("analytics");
    expect(ph.capture).not.toHaveBeenCalled();
    analytics.setAnswer("phc_a", false);
  });
  it("cleans every address in an event", () => {
    expect(analytics.cleanProperties({ $current_url: "https://h.org/?space=9&code=1", $set_once: { a: ["https://h.org/?state=2"] }, n: 1 }))
      .toEqual({ $current_url: "https://h.org/", $set_once: { a: ["https://h.org/"] }, n: 1 });
  });
  it("names a press by our own ids, never by its text", () => {
    document.body.innerHTML = '<button data-tile="keep" aria-current="true">Atelier</button><button id="fold"><b>Fold</b></button><a href="https://x.org">Atelier</a>';
    const [tile, fold, link] = [...document.body.children];
    expect(analytics.pressed(fold.firstChild)).toEqual({ control: "fold", step: "keep" });
    expect(analytics.pressed(tile)).toEqual({ control: "tile:keep", step: "keep" });
    expect(analytics.pressed(link)).toBeNull();
  });
  it("asks once, with two equal buttons", () => {
    const settings = { feedbackUrl: null, posthogKey: "phc_a" };
    const first = mountReport({ settings, webId: () => null });
    const buttons = [...document.querySelectorAll<HTMLElement>(".rp-ask button")];
    expect(new Set(buttons.map((b) => b.className)).size).toBe(1);
    buttons.find((b) => b.dataset.stats === "no")!.click();
    first.destroy();
    mountReport({ settings, webId: () => null });
    expect(document.querySelector(".rp-ask")).toBeNull();
  });
});

describe("sending", () => {
  const report = { id: "r1" } as never;
  it("posts the report and the picture, without cookies", async () => {
    const post = vi.fn(async (_url: string, _init: RequestInit) => new Response("{}", { status: 201 }));
    expect(await sendReport("https://f.org", report, new Blob(["x"]), post as never)).toEqual({ ok: true });
    const [url, init] = post.mock.calls[0];
    expect(url).toBe("https://f.org/api/reports");
    expect(init.credentials).toBe("omit");
    expect([...(init.body as FormData).keys()]).toEqual(["report", "screenshot"]);
  });
  it.each([[413, "{}", "picture"], [429, "{}", "busy"], [400, '{"field":"email"}', "email"], [403, "no", "refused"], [500, "", "refused"]])(
    "a %i is said as such",
    async (status, body, why) => {
      expect(await sendReport("https://f.org", report, null, (async () => new Response(body, { status })) as never)).toEqual({ ok: false, why });
    }
  );
});

describe("the form", () => {
  const mount = (over = {}) => {
    const send = vi.fn(async (..._: any[]) => ({ ok: true }) as any);
    const find = vi.fn(async () => null as any);
    const handle = mountReport({
      settings: { feedbackUrl: "https://f.org", posthogKey: null },
      webId: () => ME, shoot: async () => new Blob(["shot"]), find, send, ...over,
    });
    document.querySelector<HTMLElement>(".rp-open")!.click();
    const $ = <T extends HTMLElement>(s: string) => document.querySelector<T>(s)!;
    const type = (s: string, v: string) => {
      const el = $<HTMLInputElement>(s);
      el.value = v;
      el.dispatchEvent(new Event("input", { bubbles: true }));
    };
    const submit = async () => {
      $("form.rp-form").dispatchEvent(new Event("submit", { cancelable: true, bubbles: true }));
      await tick();
    };
    return { send, find, handle, $, type, submit };
  };

  it("no service, no button", () => {
    mountReport({ settings: { feedbackUrl: null, posthogKey: null }, webId: () => null });
    expect(document.querySelector(".rp-open")).toBeNull();
  });

  it("asks for the email when the WebID leads to none, and won't send without one", async () => {
    const { $, type, submit, send } = mount();
    await tick();
    expect($("#rp-email-hint").textContent).toBe(WORDS.emailNone);
    type("#rp-message", "It broke");
    await submit();
    expect(send).not.toHaveBeenCalled();
    expect($("#rp-email-err").textContent).toBe(WORDS.emailBad);
    type("#rp-email", "a@example.org");
    await submit();
    expect(send.mock.calls[0][1]).toMatchObject({ v: 1, app: "home", kind: "problem", message: "It broke", email: "a@example.org", webid: ME, view: "Say who you are", website: "" });
    expect(send.mock.calls[0][2]).toBeInstanceOf(Blob);
    expect($(".rp-done").hidden).toBe(false);
  });

  it("fills in the email it finds, but never over what was typed", async () => {
    let answer!: (v: unknown) => void;
    const { $, type } = mount({ find: () => new Promise((r) => (answer = r)) });
    type("#rp-email", "typed@example.org");
    answer({ email: "found@example.org", from: "profile" });
    await tick();
    expect($<HTMLInputElement>("#rp-email").value).toBe("typed@example.org");
  });

  it("leaves the picture out when asked", async () => {
    const { $, type, submit, send } = mount();
    await tick();
    type("#rp-message", "x");
    type("#rp-email", "a@example.org");
    $("#rp-shot-toggle").click();
    await submit();
    expect(send.mock.calls[0][2]).toBeNull();
  });

  it("keeps the text and the id when sending fails; a changed report is a new one", async () => {
    const send = vi.fn(async (..._: any[]) => ({ ok: false, why: "offline" }) as const);
    const { $, type, submit } = mount({ send });
    await tick();
    type("#rp-message", "Still here");
    type("#rp-email", "a@example.org");
    await submit();
    await submit();
    expect($<HTMLTextAreaElement>("#rp-message").value).toBe("Still here");
    expect($("#rp-fail").textContent).toBe(WORDS.failOffline);
    type("#rp-message", "Still here, and more");
    await submit();
    const ids = send.mock.calls.map((c) => c[1].id);
    expect(ids[1]).toBe(ids[0]);
    expect(ids[2]).not.toBe(ids[0]);
  });

  it("forgets the person at sign-out", async () => {
    const { $, type, handle } = mount();
    type("#rp-message", "private");
    type("#rp-email", "a@example.org");
    handle.forget();
    await tick();
    expect($<HTMLTextAreaElement>("#rp-message").value + $<HTMLInputElement>("#rp-email").value).toBe("");
    expect($("#rp-also").textContent).toBe("");
  });

  it.each([[{ ok: true }], [{ ok: false, why: "offline" }]])("closed while it sends, shows the answer %j at the next opening", async (result) => {
    let answer!: (v: unknown) => void;
    const send = vi.fn(() => new Promise<any>((r) => (answer = r)));
    const { $, type, submit } = mount({ send });
    type("#rp-message", "It broke");
    type("#rp-email", "a@example.org");
    await submit();
    $("[data-rp-close]").click();
    $(".rp-open").click();
    expect($<HTMLButtonElement>("#rp-send").disabled).toBe(true);
    $("[data-rp-close]").click();
    answer(result);
    await tick();
    $(".rp-open").click();
    expect($(".rp-done").hidden).toBe(!result.ok);
    expect($("#rp-fail").hidden).toBe(result.ok);
    $("[data-rp-close]").click();
    $(".rp-open").click();
    expect($(".rp-form").hidden).toBe(false);
  });

  it("signed out while it sends: the next person finds an empty form that works", async () => {
    let answer!: (v: unknown) => void;
    const { $, type, submit, handle } = mount({ send: () => new Promise<any>((r) => (answer = r)) });
    type("#rp-message", "private");
    type("#rp-email", "a@example.org");
    await submit();
    handle.forget();
    $(".rp-open").click();
    answer({ ok: true });
    await tick();
    expect($<HTMLTextAreaElement>("#rp-message").value).toBe("");
    expect($(".rp-done").hidden).toBe(true);
    expect($<HTMLButtonElement>("#rp-send").disabled).toBe(false);
  });

  it("shows the errors as they are sent, stack included", () => {
    const err = new Error("no pod");
    err.stack = "at readPod (main.ts:1)";
    note(err);
    const { $ } = mount();
    expect($("#rp-also").textContent).toContain("Error: no pod\nat readPod (main.ts:1)");
  });

  it("survives the screen being replaced", () => {
    const { $, type } = mount();
    type("#rp-message", "half written");
    document.querySelector("#app")!.innerHTML = "<h1>Another screen</h1>";
    expect($<HTMLTextAreaElement>("#rp-message").value).toBe("half written");
  });
});
