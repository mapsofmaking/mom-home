/**
 * Sign-in comes from solid-kit-core (solid-kit ADR 015): one package, versioned,
 * instead of a copy of the kit's auth.ts that drifted. This file only makes the
 * app's one session, so `import { authFetch } from "./auth"` and
 * `vi.mock("./auth")` keep working everywhere.
 *
 * restoreAddress is off: mom-home has no hash routes, and its fragment and
 * `?from=` carry one-shot inputs (forwarded draft, invitation file) that
 * main.ts takes off the address at load; putting an old address back after a
 * reload would show them again.
 */
import { createAuth, createIdentities } from "solid-kit-core";
import { APP_NAME, SESSION_ID } from "../config";

export {
  clientIdFor,
  discoverOidcIssuer,
  redirectUrlFrom,
  resolveOidcIssuer,
  type Identities,
  type Identity,
  type LoginState,
  type SwitchTarget,
} from "solid-kit-core";

const auth = createAuth({ sessionId: SESSION_ID, clientName: APP_NAME, restoreAddress: false });

export const { completeLogin, loginWithIdentifier, logout, switchTo, endAppSession, getSession, authFetch } = auth;

/**
 * The WebIDs signed in on this browser, for the account menu's "switch". Keyed by the session id: apps on
 * one origin share localStorage, and a list shared with another app would offer its accounts here.
 */
export const identities = createIdentities(`${SESSION_ID}:identities`);
