/**
 * @file people.ts
 * @description Pure helpers of the People pages: the status line ("23 people · 9 suggested"), photo counts, the analysis progress line and share, whether the settings card has something running to watch, which person a merge keeps, the key answers of the review queue, a photo's aspect ratio and the box drawn by hand with "Tag someone".
 * Used by: the People view, the person page, the review queue, the People and faces group of Settings › Compass, Quick Look's People section.
 */
import type { FaceBox, FacePerson, FaceProgress, PeopleSettings } from "@/api/facesApi";

const plural = (n: number, one: string, many: string) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;

export const photoCount = (n: number): string => plural(n, "photo", "photos");

/** The footer of the People view. */
export function peopleStatus(people: number, suggested: number): string {
  const parts = [plural(people, "person", "people")];
  if (suggested > 0) parts.push(`${suggested.toLocaleString("en-US")} suggested`);
  return parts.join(" · ");
}

/** 0..100, whole. */
export function progressPercent(progress: FaceProgress): number {
  if (progress.total <= 0) return 0;
  return Math.min(100, Math.round((progress.analysed / progress.total) * 100));
}

export function progressLine(progress: FaceProgress): string {
  return `Analysed ${progress.analysed.toLocaleString("en-US")} of ${photoCount(progress.total)}`;
}

/** The one-line, honest state of the analysis for Settings, and whether "Analyse now" applies. */
export function statusLine(settings: PeopleSettings): { text: string; canAnalyseNow: boolean } {
  const st = settings.status;
  const n = (v: number) => v.toLocaleString("en-US");
  if (!settings.compass || st?.state === "no-compass") return { text: "Waiting for Compass", canAnalyseNow: false };
  if (settings.paused || st?.state === "paused") return { text: "Paused", canAnalyseNow: false };
  if (!st) return { text: progressLine(settings.progress), canAnalyseNow: false };
  switch (st.state) {
    case "done":
      return { text: `Done · ${photoCount(st.total)}, ${st.faces === 1 ? "1 face" : `${n(st.faces)} faces`}`, canAnalyseNow: false };
    case "analysing":
      return { text: `Analysing ${n(Math.min(st.analysed + 1, st.total))} of ${photoCount(st.total)}`, canAnalyseNow: false };
    case "waiting": {
      const at = st.until ? new Date(st.until) : null;
      const time = at ? `${String(at.getHours()).padStart(2, "0")}:${String(at.getMinutes()).padStart(2, "0")}` : "tonight";
      return { text: `Waiting until ${time} (Only at night is on)`, canAnalyseNow: true };
    }
    default:
      return { text: `Starting · ${n(st.analysed)} of ${photoCount(st.total)} analysed`, canAnalyseNow: true };
  }
}

/** The quiet paragraph under the People view. */
export function privacyLine(progress: FaceProgress, hiddenCount: number, nightOnly: boolean): string {
  const parts = ["Faces are found on this server and never leave it."];
  if (progress.total > 0 && progress.analysed < progress.total) {
    parts.push(`${progress.analysed.toLocaleString("en-US")} of ${progress.total.toLocaleString("en-US")} photos analysed; ${nightOnly ? "the rest finish tonight" : "the rest follow soon"}.`);
  }
  if (hiddenCount > 0) parts.push(`Hidden people: ${hiddenCount.toLocaleString("en-US")}.`);
  return parts.join(" ");
}

/** The person a merge keeps: a named one first, then the one with the most faces. */
export function mergeTarget(selected: readonly FacePerson[]): FacePerson | null {
  let best: FacePerson | null = null;
  for (const person of selected) {
    if (!best) {
      best = person;
      continue;
    }
    const named = person.name !== "" && best.name === "";
    const sameKind = (person.name !== "") === (best.name !== "");
    if (named || (sameKind && person.faceCount > best.faceCount)) best = person;
  }
  return best;
}

export type ReviewAction = "yes" | "no" | "skip";

/** Y, N and S answer the review question; anything with a modifier is left to the browser. */
export function reviewKeyAction(event: Pick<KeyboardEvent, "key" | "metaKey" | "ctrlKey" | "altKey">): ReviewAction | null {
  if (event.metaKey || event.ctrlKey || event.altKey) return null;
  switch (event.key.toLowerCase()) {
    case "y":
      return "yes";
    case "n":
      return "no";
    case "s":
      return "skip";
    default:
      return null;
  }
}

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

/** The box between two points (fractions of the photo) dragged in any direction, clamped to the photo; null when it is too small to be a face. */
export function boxBetween(a: { x: number; y: number }, b: { x: number; y: number }): FaceBox | null {
  const x0 = clamp01(Math.min(a.x, b.x));
  const y0 = clamp01(Math.min(a.y, b.y));
  const x1 = clamp01(Math.max(a.x, b.x));
  const y1 = clamp01(Math.max(a.y, b.y));
  if (x1 - x0 < 0.01 || y1 - y0 < 0.01) return null;
  // Four decimals are a tenth of a pixel on a 1,000 px photo, and keep float noise out of what is stored.
  const r = (v: number) => Math.round(v * 10_000) / 10_000;
  return { x: r(x0), y: r(y0), w: r(x1 - x0), h: r(y1 - y0) };
}

/** A face box as CSS percentages over its photo. */
export function boxStyle(box: FaceBox): { left: string; top: string; width: string; height: string } {
  const pct = (v: number) => `${(v * 100).toFixed(2)}%`;
  return { left: pct(box.x), top: pct(box.y), width: pct(box.w), height: pct(box.h) };
}

/** Whether the People settings card has something running that it should watch (analysis, a turn-off). */
export function peopleBusy(settings: PeopleSettings | null): boolean {
  if (!settings) return false;
  if (settings.purging) return true;
  if (settings.status?.state === "waiting") return false; // nothing changes until the night or a click: no polling
  return settings.enabled && !settings.paused && settings.compass && settings.progress.analysed < settings.progress.total;
}

/** width / height of the upright photo from `meta`, or 4:3 while the server does not know it. */
export function photoAspect(meta: unknown): number {
  if (typeof meta === "object" && meta !== null) {
    const { width, height } = meta as { width?: unknown; height?: unknown };
    if (typeof width === "number" && typeof height === "number" && width > 0 && height > 0) return width / height;
  }
  return 4 / 3;
}
