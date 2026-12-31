/**
 * @file checkAhead.ts
 * @description Finds out which files of a pick a folder has already before any of them is sent, so uploading a library again costs seconds instead of hours, and a photo that is there gets the date it lacked.
 *
 * The server first compares names and sizes. Only a file that matches both is read and hashed here, because hashing
 * everything would take longer than it saves.
 * Used by: the upload manager.
 */
import { KNOWN_MAX_FILES, type KnownFile, type KnownQuery } from '@/api/uploadBatch';
import { modifiedOf } from '@/api/uploadsApi';

/** The browser hashes a file only as a whole, in memory. */
const HASH_LIMIT_BYTES = 256 * 1024 * 1024;
const HASHES_AT_ONCE = 2;
/** Hashed files per question: few enough to see the count move. */
const HASHED_PER_QUESTION = 25;

export interface CheckDeps {
  known: (workspace: string, parent: string, files: readonly KnownQuery[]) => Promise<KnownFile[]>;
  /** The SHA-256 of a file; null when the browser offers none (a page without HTTPS). */
  hash: (file: File) => Promise<string | null>;
}

interface Candidate {
  id: string;
  file: File;
}

const query = ({ file }: Candidate): KnownQuery => ({ name: file.name, size: file.size, modified: Number(modifiedOf(file)) });

/**
 * Reports a verdict for every file as soon as it is known: `new` (send it), `taken` (ask) or `same` (nothing to send).
 * A file that cannot be told apart is `new`: the server compares it when it arrives. Throws only when the first question fails.
 */
export async function checkAhead(deps: CheckDeps, workspace: string, parent: string, files: readonly Candidate[], onVerdict: (id: string, verdict: KnownFile) => void): Promise<void> {
  const unsure: Candidate[] = [];
  for (let i = 0; i < files.length; i += KNOWN_MAX_FILES) {
    const chunk = files.slice(i, i + KNOWN_MAX_FILES);
    const answers = await deps.known(workspace, parent, chunk.map(query));
    chunk.forEach((candidate, k) => {
      const answer = answers[k] ?? { state: 'new' };
      // The item has the id this very upload chose, so there is nothing to compare.
      if (answer.state === 'maybe' && answer.item === candidate.id) onVerdict(candidate.id, { ...answer, state: 'same' });
      else if (answer.state === 'maybe' && candidate.file.size <= HASH_LIMIT_BYTES) unsure.push(candidate);
      else onVerdict(candidate.id, answer.state === 'maybe' ? { state: 'new' } : answer);
    });
  }

  for (let i = 0; i < unsure.length; i += HASHED_PER_QUESTION) {
    const chunk = unsure.slice(i, i + HASHED_PER_QUESTION);
    const hashes = await hashAll(deps, chunk);
    const hashed = chunk.flatMap((candidate, k) => (hashes[k] ? [{ candidate, sha256: hashes[k] }] : []));
    let answers: KnownFile[] = [];
    if (hashed.length > 0) {
      answers = await deps.known(workspace, parent, hashed.map(({ candidate, sha256 }) => ({ ...query(candidate), sha256 }))).catch(() => []);
    }
    const byId = new Map(hashed.map(({ candidate }, k) => [candidate.id, answers[k]]));
    for (const { id } of chunk) {
      const answer = byId.get(id);
      onVerdict(id, answer && answer.state !== 'maybe' ? answer : { state: 'new' });
    }
  }
}

async function hashAll(deps: CheckDeps, files: readonly Candidate[]): Promise<Array<string | null>> {
  const out: Array<string | null> = files.map(() => null);
  let next = 0;
  await Promise.all(
    Array.from({ length: HASHES_AT_ONCE }, async () => {
      while (next < files.length) {
        const at = next++;
        const candidate = files[at];
        if (candidate) out[at] = await deps.hash(candidate.file).catch(() => null);
      }
    }),
  );
  return out;
}
