/**
 * @file uploadLine.ts
 * @description The line of files waiting to be sent: first come, first served, with files that already had a turn in front; and the picking of small files that can travel in one request.
 * Used by: the upload manager.
 */
import type { UploadTask } from '@/stores/uploadStore';

type Lookup = (id: string) => UploadTask | undefined;

export class UploadLine {
  private readonly front = new Set<string>();
  private readonly back = new Set<string>();
  /** The most files a request may hold that carries this one. */
  private readonly limits = new Map<string, number>();

  get size(): number {
    return this.front.size + this.back.size;
  }

  add(id: string, front: boolean): void {
    if (front) {
      this.back.delete(id);
      this.front.add(id);
    } else if (!this.front.has(id)) this.back.add(id);
  }

  remove(id: string): void {
    this.front.delete(id);
    this.back.delete(id);
  }

  limit(id: string, files: number | null): void {
    if (files === null) this.limits.delete(id);
    else this.limits.set(id, Math.min(files, this.limits.get(id) ?? files));
  }

  /** Takes the next file; ids `lookup` does not know (cancelled ones) leave the line. */
  next(lookup: Lookup): UploadTask | undefined {
    for (const id of this) {
      this.remove(id);
      const task = lookup(id);
      if (task) return task;
    }
    return undefined;
  }

  /** Takes the small files that can go with `first`: the same folder and answer for conflicts, within the limits. */
  batch(first: UploadTask, lookup: Lookup, most: { files: number; bytes: number }): UploadTask[] {
    const group = [first];
    let bytes = first.size;
    let files = Math.min(most.files, this.limits.get(first.id) ?? most.files);
    for (const id of this) {
      if (group.length >= files) break;
      const next = lookup(id);
      const limit = this.limits.get(id) ?? most.files;
      const fits =
        next?.mode === 'batch' && bytes + next.size <= most.bytes && group.length < limit && next.workspace === first.workspace && next.parent === first.parent && next.conflict === first.conflict;
      if (!next || !fits) continue;
      group.push(next);
      bytes += next.size;
      files = Math.min(files, limit);
      this.remove(id);
    }
    return group;
  }

  private *[Symbol.iterator](): Generator<string> {
    yield* this.front;
    yield* this.back;
  }
}
