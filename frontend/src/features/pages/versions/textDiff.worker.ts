/**
 * @file textDiff.worker.ts
 * @description Web worker that computes the character diff of two page texts with no time limit, so a big page is compared in full without freezing the tab. Answers with the changes as plain numbers (a class instance does not survive the message).
 * Used by: runTextDiff (textDiffRunner.ts).
 */
import { diff } from '@codemirror/merge';

interface Request {
  a: string;
  b: string;
}

self.onmessage = (event: MessageEvent<Request>) => {
  const changes = diff(event.data.a, event.data.b);
  self.postMessage(changes.map((c): [number, number, number, number] => [c.fromA, c.toA, c.fromB, c.toB]));
};
