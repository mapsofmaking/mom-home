/**
 * The email of the person signed in, so a report doesn't ask for what we can read. Two places, in order:
 *
 * 1. Their profile, if it gives one (`vcard:hasEmail`, `foaf:mbox`, `schema:email`). Most don't.
 * 2. Their account on the pod server: the email they sign in with, read with the server's own cookie. Only for a
 *    WebID on that server, and only when that account says the WebID is its own: the cookie can be someone else's
 *    on a shared computer.
 *
 * Null when neither answers: the form then asks. Read-only, never throws, and never sent anywhere from here.
 */
import { getSolidDataset, getStringNoLocaleAll, getThing, getUrlAll, type Thing } from "@inrupt/solid-client";
import { DEFAULT_IDENTIFIER } from "../config";
import { authFetch } from "../lib/auth";
import { isEmail } from "../lib/register";

export interface FoundEmail {
  email: string;
  from: "profile" | "account";
}

const VCARD = "http://www.w3.org/2006/vcard/ns#";
const PROPERTIES = [VCARD + "hasEmail", VCARD + "email", "http://xmlns.com/foaf/0.1/mbox", "https://schema.org/email", "http://schema.org/email"];
const TIMEOUT_MS = 8_000;

function asEmail(value: string): string | null {
  let text = value.trim();
  if (/^mailto:/i.test(text)) {
    text = text.slice(7).split("?")[0];
    try {
      text = decodeURIComponent(text);
    } catch {
      /* kept as written */
    }
  }
  return isEmail(text) ? text : null;
}

async function fromProfile(webId: string, fetchFn: typeof fetch): Promise<string | null> {
  const profile = await getSolidDataset(webId.split("#")[0], { fetch: fetchFn });
  const me = getThing(profile, webId);
  if (!me) return null;
  const values = (thing: Thing, p: string) => [...getUrlAll(thing, p), ...getStringNoLocaleAll(thing, p)];
  for (const p of PROPERTIES) {
    for (const value of values(me, p)) {
      const direct = asEmail(value);
      if (direct) return direct;
      // vcard's longer form: a node of its own that holds the address in vcard:value.
      const node = /^https?:/i.test(value) ? getThing(profile, value) : null;
      for (const inner of node ? values(node, VCARD + "value") : []) {
        const email = asEmail(inner);
        if (email) return email;
      }
    }
  }
  return null;
}

async function fromAccount(webId: string, server: string, fetchFn: typeof fetch): Promise<string | null> {
  const home = new URL(server);
  const host = new URL(webId).host;
  if (host !== home.host && !host.endsWith(`.${home.host}`)) return null;
  const read = async (url: unknown): Promise<Record<string, any> | null> => {
    if (typeof url !== "string") return null;
    const at = new URL(url, home);
    if (at.origin !== home.origin) return null;
    const res = await fetchFn(at.href, { credentials: "include", headers: { Accept: "application/json" }, signal: AbortSignal.timeout(TIMEOUT_MS) });
    return res.ok ? await res.json() : null;
  };
  const controls = (await read(".account/"))?.controls;
  const links = (await read(controls?.account?.webId))?.webIdLinks;
  if (!links || !Object.keys(links).includes(webId)) return null;
  const logins = (await read(controls?.password?.create))?.passwordLogins;
  return Object.keys(logins ?? {}).map(asEmail).find((e) => e !== null) ?? null;
}

export async function findEmail(
  webId: string,
  { server = DEFAULT_IDENTIFIER, podFetch = authFetch as typeof fetch, plainFetch = ((...a) => fetch(...a)) as typeof fetch } = {}
): Promise<FoundEmail | null> {
  const profile = await fromProfile(webId, podFetch).catch(() => null);
  if (profile) return { email: profile, from: "profile" };
  const account = await fromAccount(webId, server, plainFetch).catch(() => null);
  return account ? { email: account, from: "account" } : null;
}
