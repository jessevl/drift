/**
 * @file facesApi.ts
 * @description People and faces: the workspace's People settings (owner-only switch, Only at night, Pause, the one-time member notice), the people and suggested groups, a person with who they are often with, rename, hide, merge and remove, the faces of one photo, the faces nobody has named yet (paged), "Tag someone", the answers to a face (yes, no, skip, someone else) and the review queue.
 * Based on docs/api/people.md
 *
 * Face crops (`thumb`, `cover`) arrive as ready-to-use addresses with their token, so an <img> needs nothing more.
 * Used by: the People pages, the People and faces group of Settings › Compass, Quick Look's info panel, the people store.
 */
import { ClientResponseError } from "pocketbase";
import { pb } from "./client";

export interface FaceBox {
  /** Fractions of the upright photo, 0..1. */
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface FacePerson {
  id: string;
  /** "" for a suggested group. */
  name: string;
  hidden: boolean;
  faceCount: number;
  coverFace: string;
  /** The cover's face crop, or "". */
  cover: string;
}

export interface Face {
  id: string;
  item: string;
  box: FaceBox;
  person: string;
  personName?: string;
  assignedBy: "auto" | "user" | "cluster" | "";
  suggested?: { id: string; name: string; score: number };
  manual: boolean;
  thumb: string;
}

export interface FaceProgress {
  analysed: number;
  total: number;
}

/** The honest state of the analysis (the server's `status`, present while People is on). */
export interface FaceStatus {
  state: "no-compass" | "analysing" | "waiting" | "paused" | "done" | "idle";
  analysed: number;
  total: number;
  faces: number;
  /** When a waiting scan starts by itself (RFC 3339). */
  until?: string;
}

export interface PeopleSettings {
  enabled: boolean;
  nightOnly: boolean;
  paused: boolean;
  /** The caller is the workspace owner. */
  canManage: boolean;
  /** Show the one-time member notice. */
  notice: boolean;
  /** Compass finds faces now: without it nothing is analysed and People shows what it already knows. */
  compass: boolean;
  progress: FaceProgress;
  status?: FaceStatus;
  purging: boolean;
}

export interface PeopleList {
  people: FacePerson[];
  suggested: FacePerson[];
  hidden?: FacePerson[];
  hiddenCount: number;
  reviewCount: number;
  progress: FaceProgress;
}

export interface OftenWith {
  id: string;
  name: string;
  cover: string;
  count: number;
}

export interface PersonDetail {
  person: FacePerson;
  oftenWith: OftenWith[];
}

export interface ReviewEntry {
  face: Face;
  /** The photo; `thumbs`, `thumbHash` and `meta` are there when the server sends the listed item. */
  item: { id: string; name: string; takenLocal?: string; thumbs?: Record<string, string> | null; thumbHash?: string; meta?: unknown };
  person: FacePerson;
  refs: string[];
}

export interface ReviewQueue {
  total: number;
  items: ReviewEntry[];
}

/** One answer to a face: who it is, who it is not, or later. */
export type FaceAnswer = { person: string } | { name: string } | { reject: string } | { skip: true } | { hide: true };

const ws = (workspace: string) => ({ workspace });
const send = <T>(path: string, workspace: string, options: { method?: string; body?: unknown; query?: Record<string, string> } = {}): Promise<T> =>
  pb.send<T>(path, { method: options.method ?? "GET", body: options.body, query: { ...ws(workspace), ...(options.query ?? {}) }, requestKey: null });

export const fetchPeopleSettings = (workspace: string): Promise<PeopleSettings> => send("/api/people/settings", workspace);

export const savePeopleSettings = (workspace: string, patch: Partial<Pick<PeopleSettings, "enabled" | "nightOnly" | "paused">>): Promise<PeopleSettings> =>
  send("/api/people/settings", workspace, { method: "PATCH", body: patch });

/** "Analyse now": runs the scan at once even when Only at night is on (workspace owner). */
export const analyseNow = (workspace: string): Promise<PeopleSettings> => send("/api/people/analyse-now", workspace, { method: "POST" });

export const dismissPeopleNotice = (workspace: string): Promise<void> => send("/api/people/notice", workspace, { method: "POST" });

export const fetchPeopleList = (workspace: string, withHidden = false): Promise<PeopleList> =>
  send("/api/people", workspace, withHidden ? { query: { hidden: "1" } } : {});

export const fetchPerson = (workspace: string, id: string): Promise<PersonDetail> => send(`/api/people/${encodeURIComponent(id)}`, workspace);

export const updatePerson = (workspace: string, id: string, patch: { name?: string; hidden?: boolean; coverFace?: string }): Promise<FacePerson> =>
  send(`/api/people/${encodeURIComponent(id)}`, workspace, { method: "PATCH", body: patch });

export const mergePeople = (workspace: string, into: string, from: readonly string[]): Promise<FacePerson> =>
  send("/api/people/merge", workspace, { method: "POST", body: { into, from } });

export const hidePeople = (workspace: string, ids: readonly string[], hidden: boolean): Promise<void> =>
  send("/api/people/hide", workspace, { method: "POST", body: { ids, hidden } });

export const removePerson = (workspace: string, id: string): Promise<void> => send(`/api/people/${encodeURIComponent(id)}`, workspace, { method: "DELETE" });

export const fetchFaces = async (workspace: string, item: string): Promise<Face[]> =>
  (await send<{ faces: Face[] }>("/api/faces", workspace, { query: { item } })).faces;

/** One page of the faces that belong to nobody yet, best quality first. `total` comes with the first page only. */
export interface UnassignedPage {
  faces: Face[];
  /** Cursor of the next page, "" at the end. */
  next: string;
  total?: number;
}

export const fetchUnassignedFaces = (workspace: string, options: { after?: string; limit?: number } = {}): Promise<UnassignedPage> =>
  send("/api/faces", workspace, { query: { unassigned: "1", ...(options.after ? { after: options.after } : {}), ...(options.limit ? { limit: String(options.limit) } : {}) } });

export const tagFace = (workspace: string, body: { item: string; box: FaceBox; person?: string; name?: string }): Promise<Face> =>
  send("/api/faces", workspace, { method: "POST", body });

export const answerFace = (workspace: string, id: string, answer: FaceAnswer): Promise<Face> =>
  send(`/api/faces/${encodeURIComponent(id)}`, workspace, { method: "PATCH", body: answer });

export const deleteFace = (workspace: string, id: string): Promise<void> => send(`/api/faces/${encodeURIComponent(id)}`, workspace, { method: "DELETE" });

export const fetchReview = (workspace: string, limit = 20): Promise<ReviewQueue> => send("/api/people/review", workspace, { query: { limit: String(limit) } });

/** The person who already has the name, when a rename answered 409; otherwise null. */
export function nameConflict(error: unknown): string | null {
  if (!(error instanceof ClientResponseError) || error.status !== 409) return null;
  const data = error.response?.data as { conflict?: unknown } | undefined;
  return typeof data?.conflict === "string" ? data.conflict : null;
}

/** Calls back when a background job changed what People shows (the server's `people:<workspace>` realtime topic). */
export function subscribeToPeople(workspace: string, callback: () => void): () => void {
  const unsubscribe = pb.realtime.subscribe(`folders/people:${workspace}`, () => callback());
  return () => {
    void unsubscribe.then((fn) => fn()).catch(() => undefined);
  };
}
