/**
 * Usage statistics with PostHog, only after a yes.
 *
 * Nothing of PostHog is loaded, stored or called before the person agrees: storing an id in someone's browser for
 * statistics needs their consent first (ePrivacy, GDPR), and a no must cost them nothing. The answer is kept in this
 * browser and can be changed from the report form.
 *
 * What it gets is where people go and what they press. Never what they type, the page's words, or who they are:
 * - a press is sent as our own name for the control and the step, never its text: a space's page shows names,
 *   addresses, a WebID;
 * - no session recording: the screen can show a network's private members (docs/decisions.md, 2026-12-15);
 * - no profile, no WebID, no email; addresses lose their sign-in values before they go.
 */
import type { PostHog } from "posthog-js/dist/module.no-external";
import { cleanUrl } from "./errors";

/** The EU servers, said to the person in words.ts: change both together. */
export const POSTHOG_HOST = "https://eu.i.posthog.com";
const KEY = "mom-home:statistics";

export type Answer = "yes" | "no" | null;

export function answer(): Answer {
  try {
    const kept = localStorage.getItem(KEY);
    return kept === "yes" || kept === "no" ? kept : null;
  } catch {
    // No storage: nothing can be remembered, so nothing is collected and nothing is asked at every visit.
    return "no";
  }
}

/** Every address in an event, at any depth, without its sign-in values. */
export function cleanProperties<T>(value: T): T {
  if (typeof value === "string") return (/^https?:\/\//.test(value) ? cleanUrl(value) : value) as T;
  if (Array.isArray(value)) return value.map(cleanProperties) as T;
  if (value && typeof value === "object" && Object.getPrototypeOf(value) === Object.prototype) {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, cleanProperties(v)])) as T;
  }
  return value;
}

let client: PostHog | null = null;
let wanted = false;

/** What was pressed, by the names our code gives it. Null when it has none: its text could be someone's. */
export function pressed(target: EventTarget | null): { control: string; step?: string } | null {
  const control = target instanceof Element ? target.closest<HTMLElement>("button, a, summary, [data-tile]") : null;
  const tile = control?.dataset.tile;
  const name = tile ? `tile:${tile}` : control?.id;
  if (!name) return null;
  const step = document.querySelector<HTMLElement>("[data-tile][aria-current]")?.dataset.tile;
  return { control: name, ...(step ? { step } : {}) };
}

function onPress(e: Event): void {
  const what = client && wanted ? pressed(e.target) : null;
  if (what) client!.capture("pressed", what);
}

async function start(key: string): Promise<void> {
  wanted = true;
  if (client) {
    client.opt_in_capturing({ captureEventName: false });
    return;
  }
  // The build that never fetches more code from elsewhere.
  const { default: posthog } = await import("posthog-js/dist/module.no-external");
  // A no that came while it loaded wins.
  if (!wanted || client) return;
  posthog.init(key, {
    api_host: POSTHOG_HOST,
    persistence: "localStorage",
    person_profiles: "never",
    // PostHog's own click capture either sends the page's words or, masked, says nothing useful: see `pressed`.
    autocapture: false,
    capture_pageview: true,
    capture_pageleave: true,
    capture_exceptions: false,
    capture_dead_clicks: false,
    enable_heatmaps: false,
    capture_performance: false,
    disable_session_recording: true,
    disable_surveys: true,
    disable_product_tours: true,
    disable_conversations: true,
    disable_external_dependency_loading: true,
    advanced_disable_flags: true,
    before_send: (event) => (event ? { ...event, properties: cleanProperties(event.properties) } : event),
  });
  client = posthog;
  document.addEventListener("click", onPress, true);
  client.opt_in_capturing({ captureEventName: false });
}

function stop(): void {
  wanted = false;
  if (!client) return;
  client.reset();
  client.opt_out_capturing();
}

/** At load: starts only on a yes given before. */
export function resume(key: string | null): void {
  if (key && answer() === "yes") void start(key).catch(() => {});
}

export function setAnswer(key: string, yes: boolean): void {
  try {
    localStorage.setItem(KEY, yes ? "yes" : "no");
  } catch {
    return;
  }
  if (yes) void start(key).catch(() => {});
  else stop();
}

/** To find the visit a report came from. Null without a yes. */
export function visit(): { distinctId: string; sessionId: string } | null {
  if (!client || !wanted) return null;
  return { distinctId: client.get_distinct_id(), sessionId: client.get_session_id() };
}

/** The report's id among the visit's events: from PostHog to the report, with nothing of its content. */
export function markReport(id: string): void {
  if (client && wanted) client.capture("report_sent", { report_id: id });
}
