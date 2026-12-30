/**
 * "Put it on the map", signed in (Story 14.4 AC1): one button and the steps it
 * runs, each shown as it goes. The panel (`#publish`) is redrawn in place by
 * the page, so nothing else on the screen moves while a step runs.
 *
 * What each step says, and each failure with its one way forward (AC5), is the
 * tree's (`onb:ui*` on `:keep`); this file decides which line, never what it says.
 */
import type { MoveSource, OnMap } from "../lib/onmap";
import type { MapReview } from "../lib/publish";
import type { Tile } from "../tree/parse";
import { bernard, esc } from "./html";
import { tileUi } from "./tilewords";
import { miniMapSlot } from "./minimap";
import { livePopup } from "./popup";

export const PUBLISH_UI_KEYS = [
  "uiPublishGo", "uiStepFile", "uiStepFileWorking", "uiStepFileWritten", "uiStepFileThere", "uiStepFileKept",
  "uiPublishDropped", "uiPublishIncomplete", "uiMissingName", "uiMissingTown", "uiMissingCountry",
  "uiMissingPin", "uiMissingArea", "uiPublishExpired", "uiPublishUnreachable", "uiPublishRefused", "uiPublishUnreadable",
  "uiStepPublic", "uiStepPublicWorking", "uiStepPublicDone", "uiStepPublicAlready", "uiPublicUnknown", "uiPublicNotPublic",
  "uiPublicBlocked", "uiPublicWider", "uiPublicNoControl", "uiPublicConflict", "uiPublicNoTag", "uiPublicGone", "uiPublicNoWac",
  "uiStepMap", "uiStepMapWorking", "uiStepMapDone", "uiMapRefused", "uiMapNameTaken", "uiMapDown",
  "uiMapMoveFrom", "uiMapMoveCopy", "uiMapMoveDownload", "uiMapMoveDownloadGo", "uiMapMoveNoDownload", "uiMapMoveCheck", "uiMapMoveNotYet", "uiMapMoveUnreadable", "uiMapMoveNotJson", "uiMapReviewPending", "uiMapReviewSkip", "uiMapReviewRefused", "uiMapReviewPendingNamed", "uiMapReviewRefusedNamed", "uiOnMapLive", "uiPinLate",
  "uiFileAddress", "uiCopy", "uiCopied", "uiSeeOnMap",
] as const;
export type PublishUiKey = (typeof PUBLISH_UI_KEYS)[number];
export const publishWords = (tile: Pick<Tile, "ui"> | undefined) => tileUi<PublishUiKey>(tile, "tile B (publish)");

/** Where each step is. A failed step says why, in words, and keeps the button for the retry. */
export type StepState = "idle" | "working" | "done" | "failed";

export interface PublishState {
  /** Step 1, the file (S1). */
  file: StepState;
  /** Step 2, anyone can read it (S2). Runs once the file is done. */
  pub: StepState;
  /** What the public step says about itself once done. */
  pubLine: string;
  /** The line under the steps: what happened, or why the step that failed did. Empty while idle. */
  message: string;
  /** What a done step says about itself (written, already there, kept). */
  fileLine: string;
  /** Left out of the file, said once the file is done. */
  dropped: string;
  /** The code of the public step's failure: a retry resumes there, except when the file was gone. */
  failedCode: string | null;
  /** Step 3, on the map (S3, #13). */
  map: StepState;
  /** Where the map put the space, once registered. */
  onMap: OnMap | null;
  /** The file's address, for the threshold. */
  fileUrl: string;
  /** The old file the map holds this name from (#87): the move is offered from it. Empty when the map didn't say. */
  moveFrom: string;
  /** What that old file turned out to be (probed once from here); "unknown" until the probe answers. */
  moveSource: MoveSource | "unknown";
  /** Maps of Making checks this claim by hand: waiting, or refused. Null: the map keeps no such check. */
  review: MapReview | null;
}

export const IDLE: PublishState = {
  file: "idle", pub: "idle", pubLine: "", message: "", fileLine: "", dropped: "", failedCode: null, map: "idle", onMap: null, fileUrl: "", moveFrom: "", moveSource: "unknown", review: null,
};

/** All three steps done: the threshold shows instead of the steps. */
export const onTheMap = (s: PublishState) => s.file === "done" && s.pub === "done" && s.map === "done" && s.onMap !== null;

const marker = (state: StepState) =>
  state === "done"
    ? `<span class="sp-unlock-marker tint" aria-hidden="true">✓</span>`
    : state === "working"
      ? `<span class="sp-unlock-marker now" aria-hidden="true">…</span>`
      : state === "failed"
        ? `<span class="sp-unlock-marker" aria-hidden="true">!</span>`
        : `<span class="sp-unlock-marker" aria-hidden="true"></span>`;

/**
 * The map kept another record of this name (409 name_taken): pressing again asks the same question and gets the
 * same answer, so the button goes (#82). A reload brings it back, for when the other record has gone.
 */
export const nameTaken = (s: PublishState) =>
  s.map === "failed" && (s.failedCode === "map-name-taken" || s.failedCode === "map-move-unproven");

/** The line the old file needs (#87), as it is copied: at its top level, or its `movedTo` inside an existing "mom". */
export const movedToLine = (fileUrl: string) => `"mom": { "movedTo": ${JSON.stringify(fileUrl)} }`;

/**
 * name_taken with the old address known (#87): the way to move. The line to add to the old file (copied), the
 * old file with it written in (a download, so nobody hand-edits JSON), and one button once it's in place.
 * Editing the old file stays the space's: home never writes where the map reads it from.
 */
function renderMove(ui: ReturnType<typeof publishWords>, state: PublishState): string {
  const checking = state.moveSource === "unknown";
  const line = movedToLine(state.fileUrl);
  return `
    <p class="wb-aside" id="publish-status" role="status" tabindex="-1">${esc(state.message)}</p>
    <button type="button" class="copyable" id="copy-moved" data-copy="${esc(line)}" aria-label="${esc(ui("uiMapMoveCopy"))}: ${esc(line)}">${esc(line)}${COPY_ICON}</button>
    ${checking ? "" : `<p class="wb-aside">${esc(ui("uiMapMoveDownload"))}</p>`}
    <p class="wb-aside" id="move-status" role="status"></p>
    <div class="wb-form-actions">
      ${checking ? "" : `<button type="button" class="btn btn-ghost" id="move-download">${esc(ui("uiMapMoveDownloadGo"))}</button>`}
      <button type="button" class="btn btn-primary wb-cta" id="move-check">${esc(ui("uiMapMoveCheck"))}</button>
    </div>`;
}

/** Bernard's line above the panel: `before` until the file is written, then that it is (#82). */
export const publishLead = (tile: Pick<Tile, "lines">, state: PublishState | null | undefined, before: string | undefined) =>
  state?.file === "done" ? (tile.lines.saidFileIn ?? before) : before;

/** The panel's inside: the steps, the line under them, the button. Pure, so the page can redraw it in place. */
export function renderPublishPanel(tile: Tile, state: PublishState): string {
  const ui = publishWords(tile);
  const failed = state.file === "failed" || state.pub === "failed" || state.map === "failed";
  const line = (name: string, step: StepState, detail: string) =>
    `<li class="sp-unlock-step">${marker(step)}<span class="sp-unlock-body"><strong>${esc(name)}</strong>${
      detail ? ` <span class="wb-aside">${esc(detail)}</span>` : ""
    }</span></li>`;
  // Before the press there is only Bernard's line and the button: an empty step marker reads as a checkbox
  // to tick, and the step's name repeats Bernard (Nicolas, 2026-11-03). Each step shows once it has started.
  const detail = (step: StepState, working: string, done: string) => (step === "working" ? working : step === "done" ? done : "");
  // Waiting for a person's check is not a failure: the step stays open.
  const waiting = nameTaken(state) && state.review === "pending";
  const steps =
    state.file === "idle"
      ? ""
      : `
    <ol class="wb-steps" aria-label="${esc(ui("uiPublishGo"))}">
      ${line(ui("uiStepFile"), state.file, detail(state.file, ui("uiStepFileWorking"), state.fileLine))}
      ${state.pub === "idle" ? "" : line(ui("uiStepPublic"), state.pub, detail(state.pub, ui("uiStepPublicWorking"), state.pubLine))}
      ${state.map === "idle" ? "" : line(ui("uiStepMap"), waiting ? "working" : state.map, detail(state.map, ui("uiStepMapWorking"), ui("uiStepMapDone")))}
    </ol>`;
  const working = state.file === "working" || state.pub === "working" || state.map === "working";
  const status = failed ? state.message : state.dropped;
  // name_taken is not an error to fix here: said quietly, with no button (#74, #82).
  const taken = nameTaken(state);
  // A claim checked by hand: said first, on its own, so "it's waiting" isn't lost in the steps that skip the wait.
  // No address: a network the map knows only from the spaces that name it. There is no old file to speak of.
  const named = state.moveFrom ? "" : "Named";
  const review = taken && state.review
    ? `
    <p class="wb-aside" id="publish-review" role="status" tabindex="-1">${esc(ui(`${state.review === "pending" ? "uiMapReviewPending" : "uiMapReviewRefused"}${named}`, { address: state.moveFrom }))}</p>`
    : "";
  // Only a file the map can read as JSON can carry the line; for any other, the message says what to do instead.
  if (taken && state.moveFrom && (state.moveSource === "unknown" || state.moveSource === "movable")) return `${steps}${review}${renderMove(ui, state)}`;
  // Waiting, and the old file can't carry the line (or there is none): there is nothing to do but wait.
  if (review && (named || state.review === "pending")) return `${steps}${review}`;
  return `${steps}${review}
    <p class="${failed && !taken ? "hint is-error" : "wb-aside"}" id="publish-status" role="status" tabindex="-1">${esc(status)}</p>
    ${taken ? "" : `<div class="wb-form-actions"><button type="button" class="btn btn-primary wb-cta" id="publish-go"${
      working ? ' disabled aria-busy="true"' : ""
    }>${esc(ui("uiPublishGo"))}</button></div>`}`;
}

const COPY_ICON = `<svg class="copy-icon" viewBox="0 0 16 16" aria-hidden="true"><path d="M5 1h8a2 2 0 0 1 2 2v8h-2V3H5zM1 5a2 2 0 0 1 2-2h7a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2zm2 0v8h7V5z"/></svg>`;

/**
 * The threshold, "You're on the map" (Story 14.4 AC4b): Bernard, the pin as the map
 * draws it (read back, labelled live; its card and a small map under it, S6), the file's address to copy,
 * and Bernard pointing at tile C, which is the one way on. `next` is tile C.
 */
export function renderThreshold(tile: Tile, state: PublishState, locality: string, next: Tile | undefined): string {
  const ui = publishWords(tile);
  const on = state.onMap!;
  const place = on.pin?.city || locality;
  const pin = on.pin
    ? `<p class="wf-label">${esc(ui("uiOnMapLive"))}</p>
       <div class="wb-frame wb-frame-live">
         ${miniMapSlot(on.pin.lat, on.pin.lon)}
         ${livePopup(on.pin)}
       </div>
       <p class="wb-pin ok"><span class="wb-pin-line">${esc(on.pin.name)} · ${esc(on.pin.lat.toFixed(5))}, ${esc(on.pin.lon.toFixed(5))}${
         on.pin.city ? ` · ${esc(on.pin.city)}` : ""
       }</span></p>`
    : `<p class="wb-aside">${esc(ui("uiPinLate"))}</p>`;
  // Wide, two columns: what is on the map on the left, the way on beside it (Nicolas, live 2026-11-03).
  return `
    ${bernard((tile.lines.saidDone ?? "").replace("{locality}", place))}
    <div class="wb-arrived">
      <div class="wb-arrived-where">
        ${pin}
        <p class="wf-label">${esc(ui("uiFileAddress"))}</p>
        <button type="button" class="copyable" id="copy-address" data-copy="${esc(state.fileUrl)}" aria-label="${esc(ui("uiCopy"))}: ${esc(state.fileUrl)}">${esc(state.fileUrl)}${COPY_ICON}</button>
        <p class="wb-aside" id="copy-status" role="status"></p>
      </div>
      <div class="wb-arrived-next">
        ${bernard(tile.lines.sayNext ?? "")}
        <div class="wb-out">
          ${next ? `<button type="button" class="btn btn-primary wb-cta" data-go="${esc(next.id)}">${esc(next.title)}</button>` : ""}
          <a class="btn" href="${esc(on.link)}" target="_blank" rel="noopener">${esc(ui("uiSeeOnMap"))}</a>
        </div>
      </div>
    </div>`;
}

/** The panel in its box: the page redraws `#publish`'s inside in place, so the box is what is found. */
export function renderPublishBox(tile: Tile, state: PublishState): string {
  return `<div id="publish">${renderPublishPanel(tile, state)}</div>`;
}

/** The step's body when signed in with the pod made: Bernard, then the panel. */
export function renderPublish(tile: Tile, state: PublishState, locality = "", next?: Tile): string {
  if (onTheMap(state)) return renderThreshold(tile, state, locality, next);
  return `
    ${bernard(publishLead(tile, state, tile.lines.sayPublish))}
    ${renderPublishBox(tile, state)}`;
}
