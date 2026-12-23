/**
 * The last errors of this page, kept in memory only, to go with a report the person chooses to send.
 *
 * `console.warn` counts too: this app catches most failures, shows a kind sentence and puts the real reason
 * there, so listening to uncaught errors alone would send reports with no reason in them.
 */
export interface SeenError {
  message: string;
  stack?: string;
  at: string;
}

const MAX = 10;
const MAX_MESSAGE = 1000;
const MAX_STACK = 4000;
/** Sign-in values: spent or not, they never leave in a report. */
const SECRET = ["code", "state", "access_token", "id_token", "refresh_token", "token", "resetToken", "record"];

/** An address without its sign-in values, in the query or in the fragment. */
export function cleanUrl(value: string): string {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return value;
  }
  url.username = url.password = "";
  for (const k of SECRET) url.searchParams.delete(k);
  // This app's fragments carry one-shot inputs (a forwarded draft), never a place on the page.
  url.hash = /[=&]/.test(url.hash) || url.hash.length > 100 ? "" : url.hash;
  return url.href;
}

export const cleanText = (text: string): string => text.replace(/https?:\/\/[^\s"'<>)]+/g, cleanUrl);

const seen: SeenError[] = [];
export const lastErrors = (): SeenError[] => seen.map((e) => ({ ...e }));
export const forgetErrors = (): void => void (seen.length = 0);

function textOf(value: unknown): string {
  if (value instanceof Error) return `${value.name}: ${value.message}`;
  if (typeof value === "string") return value;
  try {
    return JSON.stringify(value) ?? String(value);
  } catch {
    return String(value);
  }
}

export function note(...args: unknown[]): void {
  const message = cleanText(args.map(textOf).join(" ")).slice(0, MAX_MESSAGE);
  if (!message.trim()) return;
  const stack = args.find((a): a is Error => a instanceof Error)?.stack;
  seen.push({ message, ...(stack ? { stack: cleanText(stack).slice(0, MAX_STACK) } : {}), at: new Date().toISOString() });
  if (seen.length > MAX) seen.shift();
}

/** Starts listening; returns how to stop. The console keeps working as before. */
export function watchErrors(): () => void {
  const onError = (e: ErrorEvent) => note(e.error ?? e.message);
  const onRejection = (e: PromiseRejectionEvent) => note(e.reason);
  window.addEventListener("error", onError);
  window.addEventListener("unhandledrejection", onRejection);
  const { warn, error } = console;
  console.warn = (...args: unknown[]) => (note(...args), warn.apply(console, args));
  console.error = (...args: unknown[]) => (note(...args), error.apply(console, args));
  return () => {
    window.removeEventListener("error", onError);
    window.removeEventListener("unhandledrejection", onRejection);
    Object.assign(console, { warn, error });
  };
}
