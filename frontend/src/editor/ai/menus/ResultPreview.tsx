/**
 * @file ResultPreview.tsx
 * @description An AI result that is not a word diff, drawn the way it would land: paragraphs, bullets, to-dos with empty boxes, or a small table with its header row.
 * Used by: RewriteReview.
 */
import type { AiActionId } from './aiActions';

interface Props {
  mode: AiActionId;
  texts: string[];
  rows?: string[][] | undefined;
}

export function ResultPreview({ mode, texts, rows }: Props) {
  if (mode === 'table' && rows && rows.length > 1) {
    const [head, ...body] = rows;
    return (
      <div className="overflow-x-auto" data-testid="ai-result-table">
        <table className="w-full border-collapse text-[13.5px]">
          <thead>
            <tr>
              {head?.map((cell, i) => (
                <th key={i} className="border border-[var(--line-2)] bg-[var(--paper-3)] px-2 py-1 text-left font-semibold">
                  {cell}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {body.map((row, r) => (
              <tr key={r}>
                {row.map((cell, i) => (
                  <td key={i} className="border border-[var(--line-2)] px-2 py-1">
                    {cell}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }
  if (mode === 'list' || mode === 'todo' || mode === 'keypoints') {
    const [lead, ...rest] = mode === 'keypoints' ? texts : ['', ...texts];
    return (
      <div className="flex flex-col gap-1.5" data-testid="ai-result-list">
        {lead ? <p>{lead}</p> : null}
        <ul className="flex flex-col gap-1">
          {rest.map((item, i) => (
            <li key={i} className="flex items-start gap-2">
              {mode === 'todo' ? (
                <span aria-hidden="true" className="mt-[3px] h-[15px] w-[15px] flex-none rounded-[4px] border-[1.5px] border-[var(--ink-3)]" />
              ) : (
                <span aria-hidden="true" className="mt-[9px] h-[5px] w-[5px] flex-none rounded-full bg-[var(--ink-2)]" />
              )}
              <span>{item}</span>
            </li>
          ))}
        </ul>
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-2" data-testid="ai-rewrite-summary">
      {texts.map((text, i) => (
        <p key={i}>{text}</p>
      ))}
    </div>
  );
}
