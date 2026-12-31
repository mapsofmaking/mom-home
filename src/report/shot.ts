/**
 * A picture of what the person sees, drawn by the browser from the page itself: no permission prompt, and it works
 * on a phone, where sharing the screen doesn't exist. The library loads only when someone opens the form.
 *
 * It is a redrawing, not a photo: a picture from another site that refuses to be copied comes out blank.
 *
 * Never in it: a passphrase, shown or not, and a network's members (its roster is private: docs/decisions.md,
 * 2026-12-15), the message to one of them included: it opens on their name. The person sees the picture before it goes, and can leave it out.
 */
export const HIDDEN = "#p-pass, #p-pass2, input[type=password], .wb-members, .wb-message-box, [data-report-hide]";
/** Ours, on top of the page: not what the report is about. */
const OURS = "[data-report-ui]";
/** The service takes 3 MB; under it, with room for the text. */
const MAX_BYTES = 2_800_000;

/** Blanks a copied node that must not be read. Its space stays, so the picture still looks like the page. */
export function blank(node: Node): void {
  if (!(node instanceof Element) || !node.matches(HIDDEN)) return;
  if (node instanceof HTMLInputElement) {
    node.value = "";
    node.removeAttribute("value");
  }
  // Not `visibility`: the copy carries each child's own computed "visible", which would win.
  (node as HTMLElement).style.setProperty("opacity", "0", "important");
}

const jpeg = (canvas: HTMLCanvasElement, quality: number) =>
  new Promise<Blob | null>((done) => canvas.toBlob(done, "image/jpeg", quality));

/** The visible part of the page as a JPEG, or null: a report goes without a picture rather than not at all. */
export async function takeShot(): Promise<Blob | null> {
  try {
    const { domToCanvas } = await import("modern-screenshot");
    const [x, y, width, height] = [window.scrollX, window.scrollY, document.documentElement.clientWidth, window.innerHeight];
    // Sharp on a phone, without a huge canvas for a long page.
    const scale = Math.min(window.devicePixelRatio || 1, 2, 12_000 / Math.max(document.body.scrollHeight, 1));
    const paper = getComputedStyle(document.body).backgroundColor;
    const page = await domToCanvas(document.body, {
      scale,
      timeout: 5_000,
      // Else the copy gets the browser's own 8px and everything shifts.
      style: { margin: "0" },
      backgroundColor: paper,
      filter: (node) => !(node instanceof Element && node.matches(OURS)),
      onCloneEachNode: blank,
    });
    const view = document.createElement("canvas");
    view.width = Math.round(width * scale);
    view.height = Math.round(height * scale);
    const ctx = view.getContext("2d")!;
    ctx.fillStyle = paper;
    ctx.fillRect(0, 0, view.width, view.height);
    ctx.drawImage(page, -Math.round(x * scale), -Math.round(y * scale));
    for (const quality of [0.85, 0.6, 0.35]) {
      const blob = await jpeg(view, quality);
      if (blob && blob.size <= MAX_BYTES) return blob;
    }
    return null;
  } catch {
    return null;
  }
}
