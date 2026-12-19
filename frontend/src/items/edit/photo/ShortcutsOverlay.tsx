/**
 * @file ShortcutsOverlay.tsx
 * @description The editor's list of keyboard shortcuts, opened with ? or the keyboard button in the top bar: a dialog over the photo, closed with Esc, the close button or a click outside.
 * Used by: the photo editor.
 */
import { X } from '@/items/icons/lucide';
import { Kbd } from './controls';
import { FOCUS } from './focus';
import { TOOLS } from './toolList';

const MOD = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘' : 'Ctrl';

const GROUPS: { title: string; rows: [string[], string][] }[] = [
  {
    title: 'Compare',
    rows: [
      [['\\'], 'Hold to see the original'],
      [['S'], 'Split view'],
      [['Y'], 'Side by side'],
      [['J'], 'Show clipped highlights and shadows'],
    ],
  },
  {
    title: 'View',
    rows: [
      [['+', '−'], 'Zoom in and out (or pinch, or Ctrl/⌘ and scroll)'],
      [['0'], 'Fit the photo (Esc too, when zoomed)'],
      [['Space'], 'Hold and drag to pan (or scroll, or drag with two fingers)'],
      [['Double-click'], 'Zoom to 200 % or back to fit'],
    ],
  },
  {
    title: 'Tools',
    rows: [
      [['1', '–', '8'], TOOLS.map((t) => t.label).join(', ')],
      [['C'], 'Crop'],
      [['H'], 'Heal'],
      [['M'], 'Masks'],
      [['O'], 'Show where the mask applies'],
      [['Delete'], 'Remove the selected spot'],
    ],
  },
  {
    title: 'Edit',
    rows: [
      [[MOD, 'Z'], 'Undo'],
      [['⇧', MOD, 'Z'], 'Redo'],
      [[MOD, 'C'], 'Copy edits'],
      [[MOD, 'V'], 'Paste edits'],
      [['←', '→'], 'Nudge a focused slider (Shift: ten steps)'],
      [['Double-click'], 'Reset a slider'],
      [['Esc'], 'Cancel editing'],
      [['?'], 'This list'],
    ],
  },
];

export function ShortcutsOverlay({ onClose }: { onClose: () => void }) {
  return (
    <div className="absolute inset-0 z-20 flex items-center justify-center bg-[var(--scrim)] p-4" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div role="dialog" aria-modal="true" aria-labelledby="shortcuts-title" className="motion-pop flex max-h-full w-[560px] max-w-full flex-col overflow-hidden rounded-[20px] bg-[var(--paper)] text-[var(--ink)] shadow-[var(--shadow-float)]">
        <div className="flex items-center justify-between border-b border-[var(--line)] px-5 py-3.5">
          <h2 id="shortcuts-title" className="m-0 text-[15px] font-semibold">
            Keyboard shortcuts
          </h2>
          <button type="button" aria-label="Close" autoFocus onClick={onClose} className={`flex h-8 w-8 items-center justify-center rounded-full text-[var(--ink-2)] hover:bg-[var(--hover)] hover:text-[var(--ink)] ${FOCUS}`}>
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
        <div className="grid gap-x-8 gap-y-4 overflow-y-auto px-5 py-4 sm:grid-cols-2">
          {GROUPS.map((g) => (
            <section key={g.title} aria-label={g.title} className={g.title === 'Edit' ? 'sm:col-span-2' : ''}>
              <h3 className="m-0 mb-1.5 text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--ink-2)]">{g.title}</h3>
              <dl className="m-0 grid grid-cols-[auto_1fr] items-center gap-x-3 gap-y-1.5 text-[13px]">
                {g.rows.map(([keys, what]) => (
                  <div key={what} className="contents">
                    <dt className="flex gap-1">
                      {keys.map((k) => (k === '–' ? <span key={k} className="text-[var(--ink-2)]">–</span> : <Kbd key={k}>{k}</Kbd>))}
                    </dt>
                    <dd className="m-0 text-[var(--ink-2)]">{what}</dd>
                  </div>
                ))}
              </dl>
            </section>
          ))}
        </div>
      </div>
    </div>
  );
}
