/**
 * What this deploy says about reports and usage statistics: `/report.json`, written when the container starts
 * (deploy/docker-entrypoint.d/41-report.sh). Not compiled in, so the same image runs with or without them.
 *
 * Absent, or empty, both are off: no button that leads nowhere, and no question about statistics nobody collects.
 */
export interface ReportSettings {
  /** The service that receives reports, with no trailing slash; null: no button. */
  feedbackUrl: string | null;
  /** PostHog's PROJECT key (`phc_…`), public by design. Never a personal key (`phx_…`): this file is readable by anyone. */
  posthogKey: string | null;
}

const OFF: ReportSettings = { feedbackUrl: null, posthogKey: null };

export function parseSettings(raw: unknown): ReportSettings {
  if (!raw || typeof raw !== "object") return OFF;
  const { feedbackUrl, posthogKey } = raw as Record<string, unknown>;
  const url = typeof feedbackUrl === "string" ? feedbackUrl.trim().replace(/\/+$/, "") : "";
  const key = typeof posthogKey === "string" ? posthogKey.trim() : "";
  return {
    // Plain http only on this machine: a report holds an email and a picture of the page.
    feedbackUrl: /^https:\/\/[^\s]+$/i.test(url) || /^http:\/\/localhost(:\d+)?$/i.test(url) ? url : null,
    posthogKey: /^phc_\w+$/.test(key) ? key : null,
  };
}

export async function loadSettings(fetchImpl: typeof fetch = (...a) => fetch(...a)): Promise<ReportSettings> {
  if (import.meta.env.DEV && import.meta.env.VITE_FEEDBACK_URL) {
    return parseSettings({ feedbackUrl: import.meta.env.VITE_FEEDBACK_URL, posthogKey: import.meta.env.VITE_POSTHOG_KEY });
  }
  try {
    const res = await fetchImpl("/report.json", { cache: "no-cache" });
    return res.ok ? parseSettings(await res.json()) : OFF;
  } catch {
    return OFF;
  }
}
