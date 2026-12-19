/**
 * @file RewriteReview.tsx
 * @description The AI card's review: Compass's answer shows as it is written, then before anything changes: a rewrite or translation block by block as a word diff against the page's text (what goes struck through, what comes in on a green fill), a list, to-dos or table as it will look, a summary or key points with the AI mark. "Use this" puts a rewrite or translation in, "Replace" puts a list, to-dos or table in place of the blocks, "Add below" adds a summary under them and "Add here" adds what "/" asked for on its line, each in one step (Undo takes it back). "Keep mine" or "Discard" closes. The page never changes on its own. Blocks that are not text are named as left alone.
 * Used by: AiPagePanel.
 */
import { useEffect, useRef, useState } from 'react';
import { AiBlock, AiStreamingText } from '@frameer/components/ui/ai';
import { Button } from '@frameer/components';
import { aiRewrite, aiWrite, type AiResult } from '@/api/compassApi';
import { changesAnything, wordDiff } from '@/items/ai/wordDiff';
import type { RewriteTarget } from './rewriteTarget';
import { resultLabel } from './rewriteModes';
import { AI_ACTIONS, isRewriteMode, type AiActionId } from './menus/aiActions';
import { ResultPreview } from './menus/ResultPreview';

interface Props {
  workspace: string;
  mode: AiActionId;
  target: RewriteTarget;
  /** Translate's language; the page's title for Key points and Continue writing. */
  to?: string;
  title?: string;
  /** The result lands on the "/" line (Add here). */
  here?: boolean;
  tools: React.ReactNode;
  /** Takes the focus when it opens (asked from the keyboard), so Tab reaches Use this. */
  autoFocus?: boolean;
  onAccept: (result: AiResult) => void;
  onRetry: () => void;
  onClose: () => void;
}

type State = { phase: 'writing'; text: string } | { phase: 'done'; texts: string[]; rows?: string[][]; model: string } | { phase: 'failed' };

const HEADINGS = new Set(['HeadingOne', 'HeadingTwo', 'HeadingThree']);

function Diff({ before, after, heading }: { before: string; after: string; heading: boolean }) {
  return (
    <p data-testid="ai-rewrite-diff" className={`whitespace-pre-wrap ${heading ? 'font-semibold' : ''}`}>
      {wordDiff(before, after).map((part, k) =>
        part.kind === 'same' ? (
          <span key={k}>{part.text}</span>
        ) : part.kind === 'out' ? (
          <del key={k} className="text-[var(--ink-3)] decoration-[var(--ink-3)]">
            {part.text}
          </del>
        ) : (
          <ins key={k} className="rounded-[3px] bg-[var(--color-success-bg)] text-[var(--color-success-fg)] no-underline">
            {part.text}
          </ins>
        ),
      )}
    </p>
  );
}

export function RewriteReview({ workspace, mode, target, to, title, here = false, tools, autoFocus = false, onAccept, onRetry, onClose }: Props) {
  const [state, setState] = useState<State>({ phase: 'writing', text: '' });
  const root = useRef<HTMLDivElement>(null);
  const { label, writing } = resultLabel(mode);
  const action = AI_ACTIONS[mode];
  const summary = action.lands === 'insert';
  // A translation, a list, to-dos or a table show as the result itself, not as a word diff.
  const preview = !isRewriteMode(mode);

  useEffect(() => {
    // A new ask gets a new panel (keyed by request), so the state starts fresh without being reset here.
    const abort = new AbortController();
    const texts = target.parts.map((part) => part.text);
    const onText = (soFar: string) => setState({ phase: 'writing', text: soFar });
    (isRewriteMode(mode) ? aiRewrite(workspace, mode, texts, onText, abort.signal) : aiWrite(workspace, mode, texts, { ...(to ? { to } : {}), ...(title ? { title } : {}) }, onText, abort.signal)).then(
      (r) => setState({ phase: 'done', texts: r.blocks.map((b) => b.trim()), ...(r.rows ? { rows: r.rows } : {}), model: r.model }),
      () => !abort.signal.aborted && setState({ phase: 'failed' }),
    );
    return () => abort.abort();
  }, [workspace, mode, target, to, title]);

  useEffect(() => {
    if (autoFocus) root.current?.focus();
  }, [autoFocus]);
  // When the result is ready, the keyboard goes on to its first button.
  useEffect(() => {
    if (autoFocus && state.phase !== 'writing') root.current?.querySelector<HTMLButtonElement>('[data-ai-primary]')?.focus();
  }, [autoFocus, state.phase]);

  const skippedLine =
    target.skipped > 0 && !here ? (
      <p className="mt-2 text-[13px] text-[var(--ink-2)]">
        {target.skipped === 1 ? '1 block that is not text stays as it is.' : `${target.skipped} blocks that are not text stay as they are.`}
      </p>
    ) : null;

  let body: React.ReactNode;
  if (state.phase === 'failed') {
    body = (
      <AiBlock
        label={label}
        tools={tools}
        testId="ai-rewrite"
        about={false}
        footer={
          <div className="flex justify-end">
            <Button type="button" variant="secondary" size="sm" onClick={onRetry} data-ai-primary="">
              Try again
            </Button>
          </div>
        }
      >
        <p>No {summary ? 'summary' : 'rewrite'} this time. Try again in a moment.</p>
      </AiBlock>
    );
  } else if (state.phase === 'writing') {
    body = (
      <AiBlock label={label} state={state.text ? 'ready' : 'loading'} loadingText={writing} tools={tools} testId="ai-rewrite">
        <AiStreamingText as="div" className="whitespace-pre-wrap" text={state.text} />
      </AiBlock>
    );
  } else {
    const { texts, rows, model } = state;
    const changed = summary || preview ? texts.some((t) => t !== '') || (rows?.length ?? 0) > 1 : target.parts.some((part, i) => changesAnything(part.text, texts[i] ?? part.text));
    const yes = here ? 'Add here' : summary ? 'Add below' : preview && action.lands === 'replace' && mode !== 'translate' ? 'Replace' : 'Use this';
    const footer = changed ? (
      <div className="flex justify-end gap-2">
        <Button type="button" variant="secondary" size="sm" onClick={onClose}>
          {summary ? 'Discard' : 'Keep mine'}
        </Button>
        <Button type="button" size="sm" onClick={() => onAccept({ blocks: texts, ...(rows ? { rows } : {}), model })} data-testid="ai-rewrite-accept" data-ai-primary="">
          {yes}
        </Button>
      </div>
    ) : null;
    body = (
      <AiBlock label={label} model={model} source={here ? 'the page above' : 'the text you chose'} tools={tools} testId="ai-rewrite" footer={footer}>
        {summary || preview ? (
          <ResultPreview mode={mode} texts={texts} rows={rows} />
        ) : changed ? (
          <div className="flex flex-col gap-2">
            {target.parts.map((part, i) => (
              <Diff key={part.blockId} before={part.text} after={texts[i] ?? part.text} heading={HEADINGS.has(part.type)} />
            ))}
          </div>
        ) : (
          <p>{mode === 'fix' ? 'No mistakes found: nothing to change.' : 'Nothing to change.'}</p>
        )}
        {skippedLine}
      </AiBlock>
    );
  }
  return (
    <div ref={root} tabIndex={-1} className="outline-none">
      {body}
    </div>
  );
}
