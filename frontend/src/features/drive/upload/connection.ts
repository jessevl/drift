/**
 * @file connection.ts
 * @description Holds the uploads back while they cannot succeed: when the server does not answer it asks again at growing intervals and goes on by itself, and when the session ended or the storage is full it waits for the user. A file never fails because the connection did.
 *
 * A file may still be what breaks the connection (a proxy that chokes on it, say). When the server turns out to be fine right
 * after a request broke off, the files of that request are blamed, and the manager gives up on one that is blamed too often.
 * Used by: the upload manager.
 */
import type { HoldReason } from '@/stores/uploadStore';

const FIRST_WAIT_MS = 2000;
const LONGEST_WAIT_MS = 60_000;

interface ConnectionEvents {
  /** Whether the server answers. */
  probe: () => Promise<boolean>;
  onChange: (hold: HoldReason | null) => void;
  /** The server was fine all along: these files were in the requests that broke off. */
  onBlame: (ids: string[]) => void;
  onRelease: () => void;
}

export class Connection {
  private reason: HoldReason | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private suspects = new Set<string>();
  /** Failed requests and probes since the server last did something for us; sets the pace. */
  private misses = 0;
  private probed = false;
  private probing = false;

  constructor(private readonly events: ConnectionEvents) {}

  get held(): HoldReason | null {
    return this.reason;
  }

  /** A request with these files broke off or was put off. */
  trouble(ids: readonly string[]): void {
    if (this.reason && this.reason !== 'server') return;
    if (!this.probed) for (const id of ids) this.suspects.add(id);
    if (this.reason) return;
    this.change('server');
    this.schedule();
  }

  /** Only the user can help: sign in again, or free up space. */
  block(reason: 'signin' | 'full'): void {
    this.clear();
    this.change(reason);
  }

  /** The server did what it was asked. */
  worked(): void {
    this.misses = 0;
  }

  /** Goes on, whatever held the uploads. */
  release(): void {
    if (!this.reason) return;
    this.clear();
    this.change(null);
    this.events.onRelease();
  }

  /** Asks the server now instead of at the next turn, for example when the user comes back to the page. */
  async probeNow(): Promise<void> {
    if (this.reason !== 'server' || this.probing) return;
    this.probing = true;
    const fine = await this.events.probe();
    this.probing = false;
    if (this.held !== 'server') return;
    if (fine) {
      if (!this.probed) this.events.onBlame([...this.suspects]);
      this.release();
      return;
    }
    this.probed = true;
    this.suspects.clear();
    this.schedule();
  }

  private schedule(): void {
    if (this.timer) clearTimeout(this.timer);
    const wait = Math.min(LONGEST_WAIT_MS, FIRST_WAIT_MS * 2 ** this.misses++);
    // Spread out, or every tab and phone of a household asks a restarted server in the same moment.
    this.timer = setTimeout(() => void this.probeNow(), wait * (0.75 + Math.random() / 2));
  }

  private change(reason: HoldReason | null): void {
    if (this.reason === reason) return;
    this.reason = reason;
    this.events.onChange(reason);
  }

  private clear(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.suspects = new Set();
    this.probed = false;
  }
}
