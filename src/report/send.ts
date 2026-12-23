/**
 * One report, as the feedback service takes it: `POST <service>/api/reports`, multipart, no cookie and no token.
 * The format is shared with the Product app's service: change it in both together.
 */
import { cleanUrl, type SeenError } from "./errors";

export const MAX_MESSAGE = 5000;
const TIMEOUT_MS = 30_000;

export interface Report {
  v: 1;
  /** Kept on a retry, so a report whose answer was lost is stored once. */
  id: string;
  kind: "problem" | "idea";
  app: "home";
  message: string;
  email: string;
  page: string;
  /** The title on screen: home is one address, so `page` alone doesn't say where someone was. */
  view?: string;
  at: string;
  appVersion?: string;
  webid?: string;
  browser: { userAgent: string; language: string; viewport: string };
  errors?: SeenError[];
  analytics?: { distinctId: string; sessionId: string };
  /** For robots: a field no person sees. */
  website: string;
}

export type SendResult = { ok: true } | { ok: false; why: "email" | "message" | "picture" | "busy" | "offline" | "refused" };

/** What the page knows by itself. */
export function surroundings(): Pick<Report, "page" | "view" | "browser" | "appVersion"> {
  const view = (document.querySelector("#app .wb-step-title") ?? document.querySelector("#app h1, #app [data-view-title], #app h2"))?.textContent?.replace(/\s+/g, " ").trim().slice(0, 200);
  const version = import.meta.env.VITE_REVISION as string | undefined;
  return {
    page: cleanUrl(location.href),
    ...(view ? { view } : {}),
    browser: { userAgent: navigator.userAgent, language: navigator.language, viewport: `${window.innerWidth}x${window.innerHeight}` },
    ...(version ? { appVersion: version } : {}),
  };
}

export async function sendReport(
  service: string,
  report: Report,
  shot: Blob | null,
  fetchImpl: typeof fetch = (...a) => fetch(...a)
): Promise<SendResult> {
  const body = new FormData();
  body.set("report", JSON.stringify(report));
  if (shot) body.set("screenshot", shot, "screenshot.jpg");
  let res: Response;
  try {
    res = await fetchImpl(`${service}/api/reports`, { method: "POST", body, credentials: "omit", signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch {
    return { ok: false, why: "offline" };
  }
  if (res.ok) return { ok: true };
  if (res.status === 413) return { ok: false, why: "picture" };
  if (res.status === 429) return { ok: false, why: "busy" };
  const field = res.status === 400 ? ((await res.json().catch(() => null)) as { field?: string } | null)?.field : null;
  return { ok: false, why: field === "email" || field === "message" ? field : field === "screenshot" ? "picture" : "refused" };
}
