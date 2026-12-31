/** The network's own list: what a CSV says, no line lost unseen, and never written where a stranger can read it. */
import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("./auth", () => ({ authFetch: vi.fn() }));
import { authFetch } from "./auth";
import { changeMemberList, MAX_MEMBERS, memberListUrl, mergeMembers, parseList, parseMembers, readListFile, readMemberList, serializeList, type Listed } from "./memberlist";
import { matchMembers, readMapSpaces, type MapSpace } from "./map-match";

const m = (name: string, more: Partial<Listed> = {}): Listed => ({ name, city: "", country: "", website: "", email: "", ...more });

describe("parseMembers", () => {
  it("Excel's semicolons and headings in another language, any order; quotes and line breaks kept inside a cell", () => {
    const { entries, skipped, partial } = parseMembers('\uFEFFVille;Nom;E-mail;Site web;Notes\r\nGand;"Labo; ""le grand""\nétage";a@b.example;labo.example;x\r\n');
    expect(entries).toEqual([m('Labo; "le grand"\nétage', { city: "Gand", email: "a@b.example", website: "https://labo.example/" })]);
    expect([skipped, partial]).toEqual([[], []]);
  });

  it("the team's import columns read as they are", () => {
    expect(parseMembers("name,lat,lon,street,postcode,city,country,url\nBUDA,50.8,3.2,Dam 1,8500,Kortrijk,BE,https://buda.example").entries)
      .toEqual([m("BUDA", { city: "Kortrijk", country: "BE", website: "https://buda.example/" })]);
  });

  it("no heading: names alone, or the name first and each cell by what it looks like", () => {
    expect(parseMembers("Lab One\n\nLab Two\n").entries.map((x) => x.name)).toEqual(["Lab One", "Lab Two"]);
    expect(parseMembers("Lab One, Ghent, BE, https://one.example, hi@one.example").entries)
      .toEqual([m("Lab One", { city: "Ghent", country: "BE", website: "https://one.example/", email: "hi@one.example" })]);
  });

  it("a name heading it doesn't know, beside ones it does", () => {
    expect(parseMembers("Our groups,City\nLab One,Ghent").entries).toEqual([m("Lab One", { city: "Ghent" })]);
  });

  it("says which lines it left out or read in part, by their line in the file", () => {
    const read = parseMembers('name,website,email\n"A\nB",,\n,https://x.example,\nC,javascript:alert(1),nope');
    expect(read.skipped).toEqual([4]);
    expect(read.partial).toEqual([5]);
    expect(read.entries[1]).toEqual(m("C"));
  });

  it("the same member twice is one, with what both lines say; the same name in another town is another", () => {
    const { entries } = parseMembers("name,city,email\nFab-Lab,Genève,\nfab lab,Geneve,a@b.example\nFab Lab,Lyon,");
    expect(entries.map((x) => [x.city, x.email])).toEqual([["Genève", "a@b.example"], ["Lyon", ""]]);
  });

  it("refuses a spreadsheet file, and a list too long rather than cutting it", () => {
    expect(() => parseMembers("PK\u0003\u0004xx")).toThrow(expect.objectContaining({ code: "not-text" }));
    expect(() => parseMembers(Array.from({ length: MAX_MEMBERS + 1 }, (_, i) => `Lab ${i}`).join("\n"))).toThrow(expect.objectContaining({ code: "too-big" }));
  });

  it("a file saved by Excel on Windows keeps its accents", async () => {
    const bytes = new Uint8Array([0x4e, 0x6f, 0xeb, 0x6c]); // "Noël" in windows-1252
    expect(await readListFile({ size: 4, arrayBuffer: async () => bytes.buffer } as unknown as Blob)).toBe("Noël");
  });
});

describe("on the pod", () => {
  const ROOT = "https://net.pod.example/";
  const URL_ = memberListUrl(ROOT);
  let file: string | null;
  let version = 0;
  const writes: string[] = [];
  beforeEach(() => {
    file = null;
    writes.length = 0;
    vi.mocked(authFetch).mockImplementation(async (_u, init) => {
      const h = (init?.headers ?? {}) as Record<string, string>;
      if (init?.method === "PUT") {
        if (h["If-None-Match"] === "*" && file !== null) return new Response("", { status: 412 });
        if (h["If-Match"] && h["If-Match"] !== `"${version}"`) return new Response("", { status: 412 });
        file = String(init.body);
        writes.push(file);
        version++;
        return new Response("", { status: 201 });
      }
      if (file === null) return new Response("", { status: 404 });
      return new Response(init?.method === "HEAD" ? null : file, { status: 200, headers: { ETag: `"${version}"` } });
    });
  });
  const stranger = (status: number) => vi.fn(async () => new Response("", { status }));

  it("is read back as written, whatever the names hold", () => {
    const list = [m('A "quoted" \\ <lab>\n.', { city: "Gent", country: "BE", website: "https://a.example/", email: "a@b.example" }), m("B")];
    expect(parseList(serializeList(list, URL_), URL_)).toEqual(list);
  });

  it("the first time: made empty, a stranger refused, then filled", async () => {
    const anon = vi.fn(async () => {
      expect(file).not.toContain("Secret Lab");
      return new Response("", { status: 401 });
    });
    expect(await changeMemberList(ROOT, () => [m("Secret Lab")], anon)).toEqual([m("Secret Lab")]);
    expect(anon).toHaveBeenCalledWith(URL_, expect.objectContaining({ credentials: "omit" }));
    expect(await readMemberList(ROOT)).toEqual([m("Secret Lab")]);
  });

  it("a stranger can read it, or it can't be told: nobody's details are written", async () => {
    await expect(changeMemberList(ROOT, () => [m("Secret Lab")], stranger(200))).rejects.toMatchObject({ code: "public" });
    await expect(changeMemberList(ROOT, () => [m("Secret Lab")], stranger(500))).rejects.toMatchObject({ code: "refused" });
    expect(writes.join()).not.toContain("Secret Lab");
  });

  it("a change starts from what the pod holds, not from what the screen had", async () => {
    file = serializeList([m("From another tab")], URL_);
    const list = await changeMemberList(ROOT, (now) => mergeMembers(now, [m("Mine")]), stranger(403));
    expect(list.map((x) => x.name)).toEqual(["From another tab", "Mine"]);
  });

  it("a file that isn't a list is left alone", async () => {
    file = "<#x> <http://schema.org/name> \"something else\" .";
    await expect(changeMemberList(ROOT, () => [m("A")], stranger(401))).rejects.toMatchObject({ code: "unreadable" });
    expect(writes).toEqual([]);
  });
});

describe("matching the map", () => {
  const s = (id: string, name: string, city = "", website = ""): MapSpace => ({ id, name, city, website, unclaimed: true });

  it("same website, else same name with no other town; two that fit is no match", () => {
    const spaces = [s("a", "Fab Lab", "Ghent"), s("b", "Fab Lab", "Lyon"), s("c", "Ingegno", "Drongen", "http://www.ingegno.example/"), s("d", "Solo", "")];
    const ids = (list: Listed[]) => matchMembers(list, spaces).map((x) => x?.id ?? null);
    expect(ids([m("FABLAB")])).toEqual([null]);
    expect(ids([m("Fab-lab", { city: "ghent" }), m("Fab Lab"), m("Fab Lab", { city: "Paris" })])).toEqual(["a", null, null]);
    expect(ids([m("Another name", { website: "https://ingegno.example" }), m("solo", { city: "Paris" }), m("Ingegno")])).toEqual(["c", "d", "c"]);
  });

  it("asks the map for its spaces without sending the list; the canary and strange ids are left out", async () => {
    const row = (id: string, source: string) => ({ s: { value: `urn:mak:space/${id}` }, name: { value: id }, source: { value: source } });
    const f = vi.fn(async (_u: string) => new Response(JSON.stringify({ results: { bindings: [row("a", "self-registered"), row("b", "scraped-vow"), row("c", "canary"), row("d/e", "x")] } })));
    expect((await readMapSpaces(f as unknown as typeof fetch)).map((x) => [x.id, x.unclaimed])).toEqual([["a", false], ["b", true]]);
    await expect(readMapSpaces((async () => new Response("", { status: 502 })) as unknown as typeof fetch)).rejects.toThrow("502");
  });
});
