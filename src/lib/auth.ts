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
import { createAuth } from "solid-kit-core";
import { APP_NAME, SESSION_ID } from "../config";

export {
  clientIdFor,
  discoverOidcIssuer,
  redirectUrlFrom,
  resolveOidcIssuer,
  type LoginState,
} from "solid-kit-core";

const auth = createAuth({ sessionId: SESSION_ID, clientName: APP_NAME, restoreAddress: false });

export const { completeLogin, loginWithIdentifier, logout, getSession, authFetch } = auth;
