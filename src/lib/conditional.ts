/**
 * Saving a pod document only if nobody changed it meanwhile comes from
 * solid-kit-core. This file only hands it the app's signed-in fetch, so
 * `import … from "./conditional"` keeps working everywhere.
 */
import { createConditional } from "solid-kit-core";
import { authFetch } from "./auth";

export type { ConditionalError } from "solid-kit-core";

export const { readWithEtag, writeIfMatch, updateDocument } = createConditional({
  // Looked up at each call, so a test whose vi.mock("./auth") has no authFetch still loads.
  fetch: (input, init) => authFetch(input, init),
});
