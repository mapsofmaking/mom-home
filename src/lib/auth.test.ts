import { afterEach, describe, expect, it, vi } from "vitest";
import { completeLogin, getSession } from "./auth";

const ISSUER = "https://provider.example/";

/** The provider's configuration, then a refusal at the token endpoint: the key is made before that answer. */
const provider = async (input: RequestInfo | URL): Promise<Response> => {
  const url = input instanceof Request ? input.url : String(input);
  if (url === `${ISSUER}.well-known/openid-configuration`) {
    return Response.json({
      issuer: ISSUER,
      authorization_endpoint: `${ISSUER}auth`,
      token_endpoint: `${ISSUER}token`,
      jwks_uri: `${ISSUER}jwks`,
      subject_types_supported: ["public"],
      claims_supported: ["webid"],
      grant_types_supported: ["authorization_code"],
    });
  }
  if (url === `${ISSUER}token`) return Response.json({ error: "invalid_grant" }, { status: 400 });
  throw new Error(`Not expected: ${url}`);
};

describe("the key a session signs its requests with", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    localStorage.clear();
    history.replaceState(null, "", "/");
  });

  // @inrupt/solid-client-authn 5.0.0 and 5.0.1 made it extractable: a script running in the page could
  // copy it out and go on using the session elsewhere (issue 107).
  it("cannot be copied out of the browser", async () => {
    const fetched = vi.fn(provider);
    vi.stubGlobal("fetch", fetched);
    const made = vi.spyOn(crypto.subtle, "generateKey");

    // To the provider and back, by the library's own steps. `login` never resolves: it leaves the page.
    const redirectUrl = new URL("/", location.href).href;
    const sentTo = await new Promise<string>((handleRedirect, reject) => {
      getSession().login({ oidcIssuer: ISSUER, redirectUrl, clientId: "test-client", handleRedirect }).catch(reject);
    });
    history.replaceState(null, "", `/?code=a-code&state=${new URL(sentTo).searchParams.get("state")}`);
    await completeLogin();

    expect(fetched.mock.calls.map(([url]) => String(url))).toContain(`${ISSUER}token`);
    expect(made).toHaveBeenCalledTimes(1);
    const pair = (await made.mock.results[0].value) as CryptoKeyPair;
    expect(pair.privateKey.extractable).toBe(false);
    await expect(crypto.subtle.exportKey("jwk", pair.privateKey)).rejects.toThrow();
  });
});
