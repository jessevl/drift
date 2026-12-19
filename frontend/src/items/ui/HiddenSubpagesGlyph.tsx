/**
 * @file HiddenSubpagesGlyph.tsx
 * @description The sign for "this page's subpages are hidden in the sidebar": two stacked pages crossed by a slash. One drawing so the tree row, the Subpages header and the toggle button say the same thing.
 *
 * Used by: the Pages tree rows, the subpage tools.
 */
export function HiddenSubpagesGlyph({ size = 14 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="flex-none">
      <rect x="5" y="1.8" width="8.2" height="9.2" rx="1.8" />
      <path d="M3.2 4.6A1.8 1.8 0 0 0 2.8 5.8v6.6A1.8 1.8 0 0 0 4.6 14.2h5.6" />
      <path d="M2 14 14.2 2" strokeWidth="1.6" />
    </svg>
  );
}
