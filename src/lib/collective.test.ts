/**
 * The network as a collective (#69), read from its pod, and the links to the backoffice. The pod here is a small
 * in-memory one; a stranger's read passes only a file whose rules say foaf:Agent.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Draft } from "../workbench/previews";

vi.mock("./auth", () => ({ authFetch: vi.fn() }));
const { authFetch } = await import("./auth");
const { describeFromCollective, inviteLink, parseCollectiveConfig, readCollective, readRoster } = await import("./collective");

const ROOT = "https://zz-net.pod.example/";
const MAAKBIB = readFileSync(join(__dirname, "fixtures/maakbib-config.ttl"), "utf8");

// Maakbib's pod since its collective moved to the layout of kit ADR 006 §10 (both files as read on 2026-12-15).
const MOVED = readFileSync(join(__dirname, "fixtures/maakbib-collective.ttl"), "utf8");
const NOTE = readFileSync(join(__dirname, "fixtures/maakbib-moved-config.ttl"), "utf8");
// What home wrote when it set networks up itself, until 2026-12-15.
const HOME = readFileSync(join(__dirname, "fixtures/home-config.ttl"), "utf8");

/** A pod of a few resources, read only. `status` forces an answer for a URL (a 401 on the roster, say). */
function fakePod(files: Record<string, string>, status: Record<string, number> = {}) {
  const calls: { method: string; url: string }[] = [];
  const answer = async (url: string, init: RequestInit = {}): Promise<Response> => {
    const method = (init.method ?? "GET").toUpperCase();
    calls.push({ method, url });
    if (status[url]) return new Response(null, { status: status[url] });
    if (method !== "GET" && method !== "HEAD") return new Response(null, { status: 405 });
    if (!(url in files)) return new Response(null, { status: 404 });
    return new Response(method === "HEAD" ? null : files[url], { status: 200, headers: { "Content-Type": "text/turtle" } });
  };
  /** A stranger: no session, so a file reads only when its own rules say anyone may. */
  const anonFetch = async (url: string): Promise<Response> =>
    url in files && /acl:agentClass foaf:Agent/.test(files[url + ".acl"] ?? "") ? new Response(files[url], { status: 200 }) : new Response(null, { status: 401 });
  vi.mocked(authFetch).mockImplementation((url, init) => answer(String(url), init));
  return { calls, anonFetch, fetch: answer };
}

const PUBLIC = "<#public> a acl:Authorization; acl:agentClass foaf:Agent; acl:mode acl:Read.";
const read = (pod: ReturnType<typeof fakePod>) => readCollective(ROOT, pod.fetch, pod.anonFetch);

beforeEach(() => vi.mocked(authFetch).mockReset());

describe("done is read from the pod (#69)", () => {
  it("Maakbib's hand-made config.ttl (public) is done: its roster is members.ttl, followed", async () => {
    const pod = fakePod({ [ROOT + "config.ttl"]: MAAKBIB, [ROOT + "config.ttl.acl"]: PUBLIC, [ROOT + "members.ttl"]: "", [ROOT + "inbox/"]: "" });
    expect(await read(pod)).toMatchObject({ state: "done", collective: { name: "MaakBib", roster: ROOT + "members.ttl", inbox: ROOT + "inbox/" } });
    expect(pod.calls.map((c) => c.url)).not.toContain(ROOT + "membres.ttl");
  });

  it("a network home set up before 2026-12-15 (config.ttl, membres.ttl) is done as before, and only read", async () => {
    const pod = fakePod({ [ROOT + "config.ttl"]: HOME, [ROOT + "config.ttl.acl"]: PUBLIC, [ROOT + "membres.ttl"]: "", [ROOT + "inbox/"]: "" });
    expect(await read(pod)).toMatchObject({
      state: "done", configUrl: ROOT + "config.ttl",
      collective: { name: "ZZ Net", group: ROOT + "config.ttl#zz-net", roster: ROOT + "membres.ttl", inbox: ROOT + "inbox/", slogan: "Join the ZZ Net network", sharing: false },
      link: "https://backoffice.mapsofmaking.org/?collective=" + ROOT + "config.ttl",
    });
    expect(pod.calls.map((c) => `${c.method} ${c.url.slice(ROOT.length)}`)).toEqual(["GET collective.ttl", "GET config.ttl", "HEAD membres.ttl", "HEAD inbox/"]);
  });

  const moved = (extra: Record<string, string> = {}) => ({
    [ROOT + "collective.ttl"]: MOVED, [ROOT + "collective.ttl.acl"]: PUBLIC,
    [ROOT + "config.ttl"]: NOTE, [ROOT + "collective/members.ttl"]: "", [ROOT + "inbox/"]: "", ...extra,
  });

  it("a collective in collective.ttl is done: read there, not from the note its config.ttl keeps", async () => {
    expect(await read(fakePod(moved()))).toMatchObject({
      state: "done", configUrl: ROOT + "collective.ttl",
      collective: { name: "MaakBib", group: ROOT + "collective.ttl#maakbib", roster: ROOT + "collective/members.ttl" },
      link: "https://backoffice.mapsofmaking.org/?collective=" + ROOT + "collective.ttl",
    });
  });

  it("a collective.ttl that can't be read, or lacks something, never falls back to config.ttl", async () => {
    for (const [code, said] of [[401, "expired"], [403, "no-control"], [500, "refused"]] as const) {
      const pod = fakePod(moved({ [ROOT + "config.ttl"]: HOME }), { [ROOT + "collective.ttl"]: code });
      await expect(read(pod)).rejects.toMatchObject({ code: said });
    }
    const files: Record<string, string> = moved();
    delete files[ROOT + "collective.ttl.acl"];
    expect(await read(fakePod(files))).toMatchObject({ state: "incomplete", missing: ["public"] });
  });

  it("a note with no collective.ttl behind it is unreadable, never \"not set up\"", async () => {
    await expect(read(fakePod({ [ROOT + "config.ttl"]: NOTE }))).rejects.toMatchObject({ code: "unreadable" });
  });

  it("neither file (404) is not set up; a file with something missing says what, whoever wrote it", async () => {
    expect(await read(fakePod({}))).toEqual({ state: "none" });
    for (const [config, roster] of [[HOME, "membres.ttl"], [MAAKBIB, "members.ttl"]]) {
      const half = fakePod({ [ROOT + "config.ttl"]: config, [ROOT + "config.ttl.acl"]: PUBLIC, [ROOT + "inbox/"]: "" });
      expect(await read(half)).toMatchObject({ state: "incomplete", missing: ["roster"] });
      const closed = fakePod({ [ROOT + "config.ttl"]: config, [ROOT + roster]: "", [ROOT + "inbox/"]: "" });
      expect(await read(closed)).toMatchObject({ state: "incomplete", missing: ["public"] });
    }
  });

  it("reads the schema words under http:// (Maakbib) and https:// (what home wrote)", () => {
    expect(parseCollectiveConfig(MAAKBIB, ROOT + "config.ttl").slogan).toBe("Sluit aan bij het MaakBib-netwerk");
    expect(parseCollectiveConfig(HOME, ROOT + "config.ttl")).toMatchObject({ slogan: "Join the ZZ Net network", description: "A network of test workshops." });
  });

  it("a 401 is the session and a 403 this account not allowed: never \"missing\"", async () => {
    for (const [code, said] of [[401, "expired"], [403, "no-control"]] as const) {
      for (const url of [ROOT + "members.ttl", ROOT + "inbox/", ROOT + "config.ttl"]) {
        const pod = fakePod({ [ROOT + "config.ttl"]: MAAKBIB, [ROOT + "config.ttl.acl"]: PUBLIC, [ROOT + "members.ttl"]: "", [ROOT + "inbox/"]: "" }, { [url]: code });
        await expect(read(pod)).rejects.toMatchObject({ code: said, status: code });
      }
    }
  });

  it("a config.ttl that doesn't parse is unreadable, and says why", async () => {
    const pod = fakePod({ [ROOT + "config.ttl"]: MAAKBIB.replace(/@prefix schema:.*\n/, "") });
    await expect(read(pod)).rejects.toMatchObject({ code: "unreadable", message: expect.stringContaining("@prefix schema: <http://schema.org/>") });
  });

  it("refuses a config whose roster or inbox is on another server: nothing is asked there", async () => {
    const elsewhere = MAAKBIB.replace("<members.ttl>", "<https://elsewhere.example/members.ttl>");
    const pod = fakePod({ [ROOT + "config.ttl"]: elsewhere });
    await expect(read(pod)).rejects.toMatchObject({ code: "unreadable", message: expect.stringContaining("outside this pod") });
    expect(pod.calls.some((c) => c.url.startsWith("https://elsewhere.example/"))).toBe(false);
  });
});

describe("the roster, read for the members list", () => {
  const ROSTER = ROOT + "collective/members.ttl";
  const A = "https://a.pod.example/profile/card#me", B = "https://b.pod.example/profile/card#me", C = "https://c.pod.example/profile/card#me";
  const collective = parseCollectiveConfig(MOVED, ROOT + "collective.ttl");
  const listed = (group: string, who: string) => `<${group}> <http://xmlns.com/foaf/0.1/member> <${who}> .\n`;

  it("the members under the collective's IRI and the one it had before its move, not another group's; one GET", async () => {
    const pod = fakePod({ [ROSTER]: listed("../collective.ttl#maakbib", A) + listed("../config.ttl#maakbib", B) + listed("../config.ttl#other", C) });
    expect([...(await readRoster(collective, ROOT, pod.fetch))!]).toEqual([A, B]);
    expect(pod.calls.map((c) => `${c.method} ${c.url}`)).toEqual(["GET " + ROSTER]);
  });

  it("a collective still in config.ttl: only its own IRI; an empty roster is an answer", async () => {
    const before = parseCollectiveConfig(MAAKBIB, ROOT + "config.ttl");
    const pod = fakePod({ [ROOT + "members.ttl"]: listed(before.group, A) + listed(ROOT + "collective.ttl#maakbib", B) });
    expect([...(await readRoster(before, ROOT, pod.fetch))!]).toEqual([A]);
    expect((await readRoster(collective, ROOT, fakePod({ [ROSTER]: "" }).fetch))!.size).toBe(0);
  });

  it("a network home set up before 2026-12-15: its members are found in membres.ttl", async () => {
    const before = parseCollectiveConfig(HOME, ROOT + "config.ttl");
    const pod = fakePod({ [ROOT + "membres.ttl"]: listed(before.group, A) });
    expect([...(await readRoster(before, ROOT, pod.fetch))!]).toEqual([A]);
  });

  it("can't be read (refused, gone, no answer, not Turtle): null, and nothing it holds in the console", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    for (const code of [401, 403, 404, 500]) expect(await readRoster(collective, ROOT, fakePod({}, { [ROSTER]: code }).fetch)).toBeNull();
    expect(await readRoster(collective, ROOT, async () => { throw new TypeError("offline"); })).toBeNull();
    expect(await readRoster(collective, ROOT, fakePod({ [ROSTER]: listed(collective.group, A) + `<${B}> <${C}>` }).fetch)).toBeNull();
    expect(warn).toHaveBeenCalled();
    expect(JSON.stringify(warn.mock.calls)).not.toContain("profile/card");
    warn.mockRestore();
  });

  it("a roster outside this pod is never asked for", async () => {
    const pod = fakePod({});
    expect(await readRoster({ ...collective, roster: "https://elsewhere.example/members.ttl" }, ROOT, pod.fetch)).toBeNull();
    expect(pod.calls).toEqual([]);
  });
});

describe("the links to the backoffice", () => {
  it("the invitation: the collective's address, encoded as the backoffice's appLink does", () => {
    expect(inviteLink("https://zz-net.pod.example/config.ttl")).toBe("https://backoffice.mapsofmaking.org/?collective=https://zz-net.pod.example/config.ttl");
    expect(inviteLink("https://pod.example/a b/config.ttl?x=1&y#z")).toBe("https://backoffice.mapsofmaking.org/?collective=https://pod.example/a%20b/config.ttl%3Fx%3D1%26y%23z");
    expect(new URL(inviteLink("https://pod.example/a b/config.ttl")).searchParams.get("collective")).toBe("https://pod.example/a b/config.ttl");
  });
});

describe("tile A's description, from the collective's (docs/decisions.md, 2026-12-23)", () => {
  const files = (config: string) => ({ [ROOT + "collective.ttl"]: config, [ROOT + "collective.ttl.acl"]: PUBLIC });
  const withDescription = (text: string) => HOME.replace('"A network of test workshops."', text);

  it("fills a network's empty description, even while the roster or inbox is missing", async () => {
    const state = await read(fakePod(files(HOME)));
    expect(state.state).toBe("incomplete");
    const draft: Draft = { kind: "network", name: "ZZ Net" };
    expect(describeFromCollective(draft, state)).toBe(true);
    expect(draft).toEqual({ kind: "network", name: "ZZ Net", description: "A network of test workshops." });
  });

  it("an empty draft becomes a network's; line breaks and accents fit the one-line field", async () => {
    const draft: Draft = {};
    expect(describeFromCollective(draft, await read(fakePod(files(withDescription(`"""L'Été des\n  ateliers"""`)))))).toBe(true);
    expect(draft).toEqual({ kind: "network", description: "L'Été des ateliers" });
  });

  it("never replaces a typed description, nor touches a space's draft", async () => {
    const state = await read(fakePod(files(HOME)));
    for (const draft of [{ kind: "network", description: "Mine" }, { name: "A space" }] as Draft[]) {
      const before = { ...draft };
      expect(describeFromCollective(draft, state)).toBe(false);
      expect(draft).toEqual(before);
    }
  });

  it("no collective, none readable, or no description in it: left empty", async () => {
    const states = [null, await read(fakePod({})), await read(fakePod(files(withDescription('" "'))))];
    for (const state of states) {
      const draft: Draft = { kind: "network" };
      expect(describeFromCollective(draft, state)).toBe(false);
      expect(draft).toEqual({ kind: "network" });
    }
  });
});
