/**
 * "Report a problem", on every screen, and the one question about usage statistics.
 *
 * It lives next to `#app`, never inside: every screen replaces what `#app` holds, and a half-written report must
 * survive that. The form is drawn once and hidden, not removed, so closing it loses nothing either.
 */
import { esc } from "../workbench/html";
import { isEmail } from "../lib/register";
import * as analytics from "./analytics";
import { findEmail, type FoundEmail } from "./email";
import { lastErrors, type SeenError } from "./errors";
import { MAX_MESSAGE, sendReport, surroundings, type Report, type SendResult } from "./send";
import type { ReportSettings } from "./settings";
import { takeShot } from "./shot";
import { WORDS as W } from "./words";

export interface ReportDeps {
  settings: ReportSettings;
  /** The WebID signed in now, asked when the form opens. */
  webId: () => string | null;
  shoot?: () => Promise<Blob | null>;
  find?: (webId: string) => Promise<FoundEmail | null>;
  send?: (service: string, report: Report, shot: Blob | null) => Promise<SendResult>;
}

export interface ReportHandle {
  /** Signed out or switched: nothing of the last person stays in the form. */
  forget(): void;
  destroy(): void;
}

const FAILURES: Record<Exclude<Extract<SendResult, { ok: false }>["why"], "email" | "message">, string> = {
  offline: W.failOffline,
  busy: W.failBusy,
  picture: W.failPicture,
  refused: W.failRefused,
};

/** An error as it is sent, its stack included (most browsers start the stack with the message). */
const seenError = (e: SeenError): string => (!e.stack ? e.message : e.stack.includes(e.message) ? e.stack : `${e.message}\n${e.stack}`);

const formHtml = `
  <form class="wb-form rp-form" novalidate method="post" action="#">
    <h2 class="rp-title" id="rp-title" tabindex="-1">${esc(W.title)}</h2>
    <p class="wb-aside">${esc(W.lead)}</p>
    <div class="wb-field">
      <label for="rp-message">${esc(W.message)}</label>
      <textarea id="rp-message" name="message" rows="4" maxlength="${MAX_MESSAGE}" required aria-describedby="rp-message-hint rp-message-err"></textarea>
      <span class="hint" id="rp-message-hint">${esc(W.messageHint)}</span>
      <span class="hint is-error" id="rp-message-err" hidden></span>
    </div>
    <div class="wb-field">
      <label for="rp-email">${esc(W.email)}</label>
      <input id="rp-email" name="email" type="email" autocomplete="email" required aria-describedby="rp-email-hint rp-email-err" />
      <span class="hint" id="rp-email-hint" role="status"></span>
      <span class="hint is-error" id="rp-email-err" hidden></span>
    </div>
    <p class="rp-website" aria-hidden="true"><label>Website <input name="website" tabindex="-1" autocomplete="off" /></label></p>
    <div class="wb-field">
      <span class="rp-label">${esc(W.picture)}</span>
      <img class="rp-shot" id="rp-shot" alt="${esc(W.picture)}" hidden />
      <span class="hint" id="rp-shot-hint" role="status"></span>
      <button type="button" class="inline-link" id="rp-shot-toggle" hidden></button>
    </div>
    <details class="rp-also"><summary>${esc(W.also)}</summary><dl id="rp-also"></dl></details>
    <p class="hint is-error" id="rp-fail" role="alert" hidden></p>
    <div class="wb-form-actions">
      <button type="submit" class="btn btn-primary" id="rp-send">${esc(W.send)}</button>
      <button type="button" class="btn" data-rp-close>${esc(W.cancel)}</button>
    </div>
    <p class="wb-aside" id="rp-stats" hidden><span></span> <button type="button" class="inline-link"></button></p>
  </form>
  <div class="rp-done" hidden>
    <h2 class="rp-title" tabindex="-1">${esc(W.sent)}</h2>
    <p class="wb-aside">${esc(W.sentDetail)}</p>
    <div class="wb-form-actions">
      <button type="button" class="btn btn-primary" data-rp-close>${esc(W.cancel)}</button>
      <button type="button" class="inline-link" id="rp-another">${esc(W.another)}</button>
    </div>
  </div>`;

export function mountReport(deps: ReportDeps): ReportHandle {
  const { settings, webId, shoot = takeShot, find = findEmail, send = sendReport } = deps;
  const root = document.createElement("div");
  // wb-page: the design system's tokens and controls live under it.
  root.className = "rp wb-page";
  root.dataset.reportUi = "";
  document.body.append(root);
  const key = settings.posthogKey;

  /* ---- the question about statistics: asked once, and in nobody's way ---- */
  const bar = document.createElement("section");
  const drawStats = () => {
    const line = root.querySelector<HTMLElement>("#rp-stats");
    if (!line || !key) return;
    const on = analytics.answer() === "yes";
    line.hidden = false;
    line.querySelector("span")!.textContent = on ? W.statsOn : W.statsOff;
    line.querySelector("button")!.textContent = on ? W.statsTurnOff : W.statsTurnOn;
  };
  const decide = (yes: boolean) => {
    if (key) analytics.setAnswer(key, yes);
    bar.remove();
    drawStats();
  };
  if (key) {
    analytics.resume(key);
    if (analytics.answer() === null) {
      bar.className = "rp-ask";
      bar.setAttribute("aria-label", W.statsTitle);
      // Two equal buttons: a no is as easy as a yes.
      bar.innerHTML = `<p>${esc(W.stats)}</p><div class="rp-ask-row">
        <button type="button" class="btn" data-stats="no">${esc(W.statsNo)}</button>
        <button type="button" class="btn" data-stats="yes">${esc(W.statsYes)}</button></div>`;
      bar.addEventListener("click", (e) => {
        const said = (e.target as Element).closest<HTMLElement>("[data-stats]")?.dataset.stats;
        if (said) decide(said === "yes");
      });
      root.append(bar);
    }
  }
  if (!settings.feedbackUrl) return { forget: () => {}, destroy: () => root.remove() };
  const service = settings.feedbackUrl;

  /* ---- the button and its form ---- */
  const opener = document.createElement("button");
  opener.type = "button";
  opener.className = "btn rp-open";
  opener.textContent = W.open;
  opener.setAttribute("aria-haspopup", "dialog");
  const dialog = document.createElement("dialog");
  dialog.className = "rp-dialog";
  dialog.setAttribute("aria-labelledby", "rp-title");
  dialog.innerHTML = formHtml;
  root.append(opener, dialog);

  const $ = <T extends HTMLElement>(selector: string) => dialog.querySelector<T>(selector)!;
  const form = $<HTMLFormElement>("form");
  const done = $(".rp-done");
  const message = $<HTMLTextAreaElement>("#rp-message");
  const email = $<HTMLInputElement>("#rp-email");
  const emailHint = $("#rp-email-hint");
  const sendButton = $<HTMLButtonElement>("#rp-send");
  const fail = $("#rp-fail");
  const image = $<HTMLImageElement>("#rp-shot");
  const shotHint = $("#rp-shot-hint");
  const toggle = $<HTMLButtonElement>("#rp-shot-toggle");

  let shot: Blob | null = null;
  let withShot = true;
  let shotUrl: string | null = null;
  /** What the page was when the form opened: that is what the report is about. */
  let context: Omit<Report, "id" | "kind" | "message" | "email" | "website"> | null = null;
  let id: string | null = null;
  let emailTyped = false;
  let sending = false;
  /** An answer came while the form was closed: the next opening shows it, or a report that arrived is sent twice. */
  let unseen = false;
  /** Goes up at each opening and at each sign-out: an answer from before is dropped. */
  let turn = 0;

  const error = (field: HTMLElement, text: string | null) => {
    const at = $(`#${field.id}-err`);
    at.textContent = text ?? "";
    at.hidden = !text;
    if (text) field.setAttribute("aria-invalid", "true");
    else field.removeAttribute("aria-invalid");
  };
  const failed = (text: string | null) => {
    fail.textContent = text ?? "";
    fail.hidden = !text;
  };

  const idle = () => {
    sending = false;
    sendButton.disabled = false;
    sendButton.textContent = W.send;
  };

  const drawShot = (state: "taking" | "ready") => {
    image.hidden = !(state === "ready" && shot && withShot);
    toggle.hidden = !(state === "ready" && shot);
    toggle.textContent = withShot ? W.pictureRemove : W.pictureAdd;
    shotHint.textContent = state === "taking" ? W.pictureTaking : !shot ? W.pictureFailed : withShot ? W.pictureHint : "";
  };
  const setShot = (blob: Blob | null) => {
    if (shotUrl) URL.revokeObjectURL(shotUrl);
    shot = blob;
    shotUrl = blob ? URL.createObjectURL(blob) : null;
    if (shotUrl) image.src = shotUrl;
    else image.removeAttribute("src");
  };

  const drawAlso = () => {
    if (!context) return;
    const rows: [string, string][] = [
      ["Page", [context.view, context.page].filter(Boolean).join(" · ")],
      ["Time", new Date(context.at).toLocaleString()],
      ["Browser", `${context.browser.userAgent} · ${context.browser.language} · ${context.browser.viewport}`],
    ];
    if (context.webid) rows.push(["WebID", context.webid]);
    rows.push(["Errors on this page", context.errors?.map((e) => seenError(e)).join("\n\n") || "None"]);
    $("#rp-also").innerHTML = rows.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join("");
  };

  const lookUpEmail = async (now: number, who: string | null) => {
    if (emailTyped && email.value.trim()) return;
    if (!who) {
      emailHint.textContent = W.emailAsk;
      return;
    }
    emailHint.textContent = W.emailLooking;
    const found = await find(who).catch(() => null);
    if (now !== turn) return;
    // Typed while we looked: what the person wrote stands.
    if (emailTyped) {
      emailHint.textContent = W.emailAsk;
      return;
    }
    email.value = found?.email ?? "";
    if (found) error(email, null);
    emailHint.textContent = !found ? W.emailNone : found.from === "profile" ? W.emailProfile : W.emailAccount;
  };

  const picture = async (now: number) => {
    setShot(null);
    withShot = true;
    drawShot("taking");
    const blob = await shoot().catch(() => null);
    if (now !== turn) return;
    setShot(blob);
    drawShot("ready");
  };

  const open = () => {
    if (sending || unseen) {
      unseen = false;
      dialog.showModal();
      (form.hidden ? done : form).querySelector<HTMLElement>("h2")!.focus();
      return;
    }
    const now = ++turn;
    const who = webId();
    const errors = lastErrors();
    context = {
      v: 1,
      app: "home",
      at: new Date().toISOString(),
      ...surroundings(),
      ...(who ? { webid: who } : {}),
      ...(errors.length ? { errors } : {}),
    };
    id = null;
    form.hidden = false;
    done.hidden = true;
    failed(null);
    drawAlso();
    drawStats();
    void picture(now);
    void lookUpEmail(now, who);
    dialog.showModal();
    message.focus();
  };

  opener.addEventListener("click", open);
  // A report changed after a failed try is another report; unchanged, it keeps its id and is stored once.
  form.addEventListener("input", (e) => {
    id = null;
    if (e.target === email) emailTyped = true;
    if (e.target === email || e.target === message) error(e.target as HTMLElement, null);
  });
  dialog.addEventListener("click", (e) => {
    const target = (e.target as Element).closest<HTMLElement>("button");
    if (!target) return;
    if (target.dataset.rpClose !== undefined) dialog.close();
    else if (target.id === "rp-another") {
      dialog.close();
      open();
    } else if (target === toggle) {
      withShot = !withShot;
      id = null;
      drawShot("ready");
    } else if (target.closest("#rp-stats")) decide(analytics.answer() !== "yes");
  });

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (sending || !context) return;
    failed(null);
    const text = message.value.trim();
    const address = email.value.trim();
    error(message, text ? null : W.messageEmpty);
    error(email, isEmail(address) ? null : W.emailBad);
    if (!text) return message.focus();
    if (!isEmail(address)) return email.focus();
    id ??= crypto.randomUUID();
    const report: Report = {
      ...context,
      id,
      kind: "problem",
      message: text,
      email: address,
      website: (form.elements.namedItem("website") as HTMLInputElement).value,
    };
    const now = turn;
    sending = true;
    sendButton.disabled = true;
    sendButton.textContent = W.sending;
    const result = await send(service, report, withShot ? shot : null).catch((): SendResult => ({ ok: false, why: "offline" }));
    // Signed out meanwhile: the form is already another person's.
    if (now !== turn) return;
    idle();
    unseen = !dialog.open;
    if (result.ok) {
      message.value = "";
      setShot(null);
      form.hidden = true;
      done.hidden = false;
      done.querySelector<HTMLElement>("h2")!.focus();
    } else if (result.why === "email") {
      error(email, W.emailBad);
      email.focus();
    } else if (result.why === "message") {
      error(message, W.messageEmpty);
      message.focus();
    } else failed(FAILURES[result.why]);
  });

  return {
    forget: () => {
      turn++;
      if (dialog.open) dialog.close();
      form.reset();
      form.hidden = false;
      done.hidden = true;
      failed(null);
      idle();
      unseen = false;
      setShot(null);
      context = null;
      id = null;
      emailTyped = false;
      error(message, null);
      error(email, null);
      $("#rp-also").innerHTML = "";
    },
    destroy: () => {
      turn++;
      setShot(null);
      root.remove();
    },
  };
}
