import { describe, expect, it, vi } from "vitest";
import { claimLink, markMembers, readMembers, type Member } from "./members";

const NET = "https://zz-net.pod.example/space.ttl";
const answer = (status: number, body: unknown) => {
  const calls: string[] = [];
  const fetchImpl = async (url: string) => {
    calls.push(url);
    return new Response(typeof body === "string" ? body : JSON.stringify(body), { status });
  };
  return { calls, fetchImpl };
};

describe("a network's members on the map (#74)", () => {
  it("asks the map by the network's own file, through home's /api/ proxy", async () => {
    const map = answer(200, { id: "network_zz-net", members: [] });
    expect(await readMembers(NET, map.fetchImpl)).toEqual([]);
    expect(map.calls).toEqual([`/api/network-members?url=${encodeURIComponent(NET)}`]);
  });

  it("keeps what the map says of each one: its card, its file, a pod or not, and how to reach it (email, then Matrix)", async () => {
    const map = answer(200, {
      members: [
        { id: "ingegno", name: "Ingegno", endpoint_url: "https://gitlab.example/ingegno.json", media_type: "application/json",
          contact: [{ type: "facebook", value: "https://fb.example/i" }, { type: "matrix", value: "#i:matrix.org" }, { type: "email", value: "hello@ingegno.example" }, { type: "phone", value: "  " }] },
        { id: "weld-done", name: "", endpoint_url: "https://weld-done.pod.example/space.ttl", media_type: "text/turtle", contact: [] },
        { id: "../bad", name: "Bad id" },
      ],
    });
    expect(await readMembers(NET, map.fetchImpl)).toEqual([
      { id: "ingegno", name: "Ingegno", endpoint: "https://gitlab.example/ingegno.json", onPod: false,
        contact: [{ type: "email", value: "hello@ingegno.example" }, { type: "matrix", value: "#i:matrix.org" }], webId: null, standing: "invite" },
      { id: "weld-done", name: "weld-done", endpoint: "https://weld-done.pod.example/space.ttl", onPod: true, contact: [], webId: null, standing: "invite" },
    ]);
  });

  it("a network the map doesn't know is no members; a map that fails says so", async () => {
    expect(await readMembers(NET, answer(404, { detail: { error: "not_a_network" } }).fetchImpl)).toEqual([]);
    await expect(readMembers(NET, answer(502, "").fetchImpl)).rejects.toMatchObject({ code: "map-down", status: 502 });
    await expect(readMembers(NET, answer(200, "<html>").fetchImpl)).rejects.toMatchObject({ code: "map-down" });
    await expect(readMembers(NET, async () => { throw new TypeError("offline"); })).rejects.toMatchObject({ code: "unreachable" });
  });

  it("where each one stands: the account's own request from the map, then the roster", async () => {
    const card = (id: string) => `https://${id}.pod.example/profile/card#me`;
    const list = await readMembers(NET, answer(200, {
      members: [
        { id: "in", webid: card("in"), asked: true },
        { id: "waiting", webid: card("waiting"), asked: true },
        { id: "claims", webid: card("claims"), asked: false },
        { id: "file", webid: null, asked: false },
      ],
    }).fetchImpl);
    expect(list.map((m) => m.standing)).toEqual(["asked", "asked", "invite", "invite"]);
    const marked = await markMembers(list, async () => new Set([card("in"), card("someone-else")]));
    expect(marked.map((m) => [m.id, m.standing])).toEqual([["in", "member"], ["waiting", "asked"], ["claims", "invite"], ["file", "invite"]]);
    // A roster that can't be read: nobody is called a member, and who asked is still known.
    expect((await markMembers(list, async () => null)).map((m) => m.standing)).toEqual(["asked", "asked", "invite", "invite"]);
  });

  it("a map without the new fields: everyone to invite, as before, and the roster isn't read", async () => {
    const list = await readMembers(NET, answer(200, { members: [{ id: "a" }, { id: "b", asked: "yes" }] }).fetchImpl);
    const roster = vi.fn(async () => new Set<string>());
    expect((await markMembers(list, roster)).map((m) => m.standing)).toEqual(["invite", "invite"]);
    expect(roster).not.toHaveBeenCalled();
  });

  it("a claim link only for a member still on a file, to home with ?from=", () => {
    const file: Member = { id: "ingegno", name: "Ingegno", endpoint: "https://gitlab.example/ingegno.json", onPod: false, contact: [], webId: null, standing: "invite" };
    expect(claimLink(file)).toBe("https://home.mapsofmaking.org/?from=https%3A%2F%2Fgitlab.example%2Fingegno.json");
    expect(claimLink({ ...file, onPod: true })).toBeNull();
    expect(claimLink({ ...file, endpoint: "javascript:alert(1)" })).toBeNull();
  });
});
