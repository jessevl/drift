/**
 * @file uploadRuns.ts
 * @description The upload requests under way, with a watch on them: a connection can die without a word, so a request that stands still too long is stopped and reported as broken.
 * Used by: the upload manager.
 */

const WATCH_MS = 15_000;

export interface Run {
  ids: readonly string[];
  /** Stops it; what the server has stays there. */
  stop: () => void;
  /** Stops it and has the server throw away what it holds. */
  terminate?: () => Promise<void>;
  /** When it last got further, and how long it may stand still (ms). */
  movedAt: number;
  patience: number;
}

export class UploadRuns {
  private readonly runs = new Set<Run>();
  private timer: ReturnType<typeof setInterval> | null = null;

  constructor(private readonly onStall: (ids: readonly string[]) => void) {}

  get size(): number {
    return this.runs.size;
  }

  has(run: Run): boolean {
    return this.runs.has(run);
  }

  begin(run: Run): void {
    this.runs.add(run);
    this.timer ??= setInterval(() => this.watch(), WATCH_MS);
  }

  /** Whether the request was still wanted when it ended: an answer to one that was paused or cancelled is ignored. */
  end(run: Run): boolean {
    const wanted = this.runs.delete(run);
    if (this.runs.size === 0 && this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    return wanted;
  }

  /** Stops every request and returns the files they carried. */
  stopAll(forGood = false): string[] {
    return [...this.runs].flatMap((run) => this.halt(run, forGood));
  }

  /** Stops the request a file is in and returns the other files it carried. */
  stopWith(id: string, forGood = false): string[] {
    const run = [...this.runs].find((candidate) => candidate.ids.includes(id));
    return run ? this.halt(run, forGood).filter((other) => other !== id) : [];
  }

  watch(): void {
    const now = Date.now();
    for (const run of [...this.runs]) if (now - run.movedAt >= run.patience) this.onStall(this.halt(run, false));
  }

  private halt(run: Run, forGood: boolean): string[] {
    this.end(run);
    if (forGood && run.terminate) void run.terminate().catch(() => undefined);
    else run.stop();
    return [...run.ids];
  }
}
