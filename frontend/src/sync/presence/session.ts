/**
 * @file session.ts
 * @description One presence session per open item in this browser tab: subscribes to `presence/<itemId>`, keeps the table of who is here, announces this person (join, a heartbeat while visible, leave on close or when the tab is hidden) and sends a throttled pointer or state payload.
 * Based on docs/api/presence.md (POST /api/items/{id}/presence)
 *
 * Nothing is stored: a failed or refused send (429) is dropped, as the next one replaces it. Sessions are shared by
 * `usePresence` (registry.ts), so the docked bar and an editor on the same item use one subscription.
 * Used by: registry.
 */
import type { PresenceBody, PresenceMessage } from '@/api/itemsApi';
import { applyPresence, dropStale, peopleOf, type PeerTable, type PresentPerson } from './table';

/** The two calls presence needs; the app wires them to the API, tests to a fake. */
export interface PresenceTransport {
  /** `onReady` runs once the subscription is active (or has failed): until then a newcomer's answer would be missed. */
  subscribe: (itemId: string, onMessage: (message: PresenceMessage) => void, onReady: () => void) => () => void;
  send: (itemId: string, body: PresenceBody) => Promise<void>;
}

/** What a client publishes about itself. Every part is optional: a bare announcement only says "I am here". */
export interface PresenceUpdate {
  x?: number;
  y?: number;
  tool?: string;
  state?: Record<string, unknown> | null;
}

export interface PresenceSnapshot {
  peers: PeerTable;
  people: PresentPerson[];
}

/** Least time between two sent updates; the server accepts one per 200 ms. */
export const SEND_INTERVAL_MS = 220;
/** How often an idle viewer repeats itself, so the others keep it in their table. */
export const HEARTBEAT_MS = 4000;
const SWEEP_MS = 2000;

const EMPTY: PresenceSnapshot = { peers: new Map(), people: [] };

export class PresenceSession {
  private snapshot: PresenceSnapshot = EMPTY;
  private readonly listeners = new Set<() => void>();
  private unsubscribe: (() => void) | null = null;
  private sweep: ReturnType<typeof setInterval> | null = null;
  private heartbeat: ReturnType<typeof setInterval> | null = null;
  private trailing: ReturnType<typeof setTimeout> | null = null;
  private lastSent = 0;
  private latest: PresenceUpdate = {};
  private announcing = false;
  /** True once the subscription is active. This person is announced only then, so the answers to the announcement arrive. */
  private listening = false;

  constructor(
    private readonly itemId: string,
    private readonly transport: PresenceTransport,
    /** One id per browser tab, so this tab skips its own messages and the user's other tabs show as separate peers. */
    private readonly tab: string,
    private readonly now: () => number = Date.now,
  ) {}

  /** The current table; the same object until something changes (for useSyncExternalStore). */
  getSnapshot = (): PresenceSnapshot => this.snapshot;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  /** Starts listening. */
  open(): void {
    this.unsubscribe = this.transport.subscribe(this.itemId, (message) => {
      // This tab's own message comes back from the server; it changes nothing.
      if (message.from === this.tab) return;
      const newcomer = !message.leave && !this.snapshot.peers.has(message.from);
      this.set(applyPresence(this.snapshot.peers, message, this.tab, this.now()));
      // Someone just arrived: answer at once, so they see who is here without waiting for the next heartbeat.
      if (newcomer && this.announcing && !this.hidden()) this.publish({});
    }, () => {
      // Announce only now: the others answer an arrival at once, and an answer sent before this tab listens is lost
      // until their next heartbeat.
      this.listening = true;
      if (this.announcing && !this.hidden()) this.startBeating();
    });
    this.sweep = setInterval(() => {
      const kept = dropStale(this.snapshot.peers, this.now());
      if (kept.size !== this.snapshot.peers.size) this.set(kept);
    }, SWEEP_MS);
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', this.onVisibility);
    if (typeof window !== 'undefined') window.addEventListener('pagehide', this.onPageHide);
  }

  /** Stops listening and, if this person was announced, tells the others they left. */
  close(): void {
    this.setAnnouncing(false);
    this.unsubscribe?.();
    this.unsubscribe = null;
    this.listening = false;
    if (this.sweep) clearInterval(this.sweep);
    this.sweep = null;
    if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', this.onVisibility);
    if (typeof window !== 'undefined') window.removeEventListener('pagehide', this.onPageHide);
    this.snapshot = EMPTY;
  }

  /** Whether this person is announced to the others. A viewer that only watches stays unseen. */
  setAnnouncing(on: boolean): void {
    if (on === this.announcing) return;
    this.announcing = on;
    if (on) {
      if (!this.hidden()) this.startBeating();
    } else {
      this.stopBeating();
      this.post({ leave: true });
    }
  }

  /** Publishes a pointer or state: the first of each interval at once, the latest when the interval ends. */
  publish(update: PresenceUpdate): void {
    this.latest = { ...this.latest, ...update };
    if (!this.announcing || !this.listening || this.hidden()) return;
    const wait = SEND_INTERVAL_MS - (this.now() - this.lastSent);
    if (wait <= 0) {
      this.sendLatest();
      return;
    }
    if (this.trailing) return;
    this.trailing = setTimeout(() => {
      this.trailing = null;
      this.sendLatest();
    }, wait);
  }

  private startBeating(): void {
    if (!this.listening || this.heartbeat) return;
    this.sendLatest();
    this.heartbeat = setInterval(() => this.sendLatest(), HEARTBEAT_MS);
  }

  private stopBeating(): void {
    if (this.heartbeat) clearInterval(this.heartbeat);
    this.heartbeat = null;
    if (this.trailing) clearTimeout(this.trailing);
    this.trailing = null;
  }

  private sendLatest(): void {
    this.lastSent = this.now();
    this.post({ ...this.latest });
  }

  private post(body: Omit<PresenceBody, 'from'>): void {
    void this.transport.send(this.itemId, { from: this.tab, ...body }).catch(() => undefined);
  }

  private hidden(): boolean {
    return typeof document !== 'undefined' && document.visibilityState === 'hidden';
  }

  /** Closing the tab or leaving the app does not unmount anything; tell the others before the page goes. */
  private onPageHide = (): void => {
    if (this.announcing) this.post({ leave: true });
  };

  private onVisibility = (): void => {
    if (!this.announcing) return;
    if (this.hidden()) {
      this.stopBeating();
      this.post({ leave: true });
    } else {
      this.startBeating();
    }
  };

  private set(peers: PeerTable): void {
    this.snapshot = { peers, people: peopleOf(peers) };
    for (const listener of this.listeners) listener();
  }
}
