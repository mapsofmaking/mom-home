import { describe, expect, it } from "vitest";
import type { Identity } from "./auth";
import { leavingForProvider, switchTarget } from "./switch";

const teamWebId = "https://mom-team.pod.mapsofmaking.org/profile/card#me";
const team: Identity = { webId: teamWebId, issuer: "https://pod.mapsofmaking.org/", name: "mom-team" };
const openfab: Identity = { webId: "https://openfab.example/profile/card#me", issuer: "https://idp.openfab.example/", name: "OpenFab" };

describe("switchTarget: where the account menu's choice goes (solid-kit-core 0.3)", () => {
  it("a remembered WebID goes as the identity itself, the object core can switch to silently, not its issuer", () => {
    const target = switchTarget({ kind: "identity", identity: openfab }, [team, openfab], teamWebId);
    expect(target).toBe(openfab);
    expect(typeof target).toBe("object");
  });

  it("a remembered WebID whose provider is not known yet still goes as the object: core reads it from the profile", () => {
    const unknown: Identity = { webId: "https://elsewhere.example/profile/card#me", issuer: "", name: null };
    expect(switchTarget({ kind: "identity", identity: unknown }, [unknown], null)).toBe(unknown);
  });

  it("signed out (no current WebID), a remembered WebID goes the same way", () => {
    expect(switchTarget({ kind: "identity", identity: team }, [team, openfab], null)).toBe(team);
  });

  it("\"Another WebID…\" goes to the current provider as a string: a normal sign-in, where it offers its accounts", () => {
    expect(switchTarget({ kind: "another" }, [team, openfab], teamWebId)).toBe("https://pod.mapsofmaking.org/");
  });

  it("\"Another WebID…\" with the current provider not known yet, and \"Another provider…\": the sign-in form asks", () => {
    expect(switchTarget({ kind: "another" }, [{ ...team, issuer: "" }], teamWebId)).toBeNull();
    expect(switchTarget({ kind: "another" }, [], teamWebId)).toBeNull();
    expect(switchTarget({ kind: "provider" }, [team, openfab], teamWebId)).toBeNull();
  });
});

describe("leavingForProvider: a silent switch that fell back to a normal sign-in", () => {
  it("is true only when completeLogin says the page is leaving for the provider", () => {
    expect(leavingForProvider({ loggedIn: false, webId: null, redirecting: true })).toBe(true);
    expect(leavingForProvider({ loggedIn: false, webId: null })).toBe(false);
    expect(leavingForProvider({ loggedIn: false, webId: null, offline: true })).toBe(false);
    expect(leavingForProvider({ loggedIn: true, webId: teamWebId })).toBe(false);
    expect(leavingForProvider(null)).toBe(false);
  });
});
