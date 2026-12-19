/**
 * @file EditorLines.tsx
 * @description Quiet lines in the editor's place while a page's document loads, with the editor surface's padding and minimum height so the page does not change shape when the text arrives.
 * Used by: PageBody, PageEditor and SnapshotView (loading), PageSkeleton (in items/ui because the type registry draws it at start).
 */

const LINES = ['w-[92%]', 'w-[78%]', 'w-[86%]', 'w-[54%]'];

/** The lines that stand in for the editor (same padding and minimum height as the editor surface). */
export function EditorLines() {
  return (
    <div role="status" aria-label="Loading the page" className="min-h-[var(--editor-min,160px)] py-6">
      {LINES.map((width, index) => (
        <div key={index} className="flex h-[30px] items-center">
          <div className={`h-3 rounded-full bg-[var(--paper-3)] ${width}`} />
        </div>
      ))}
    </div>
  );
}
