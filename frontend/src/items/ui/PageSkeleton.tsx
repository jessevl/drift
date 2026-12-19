/**
 * @file PageSkeleton.tsx
 * @description A page's stand-in while its view, the workspace or its document is still arriving: the real title row (when the name is known) and quiet lines in the editor's place, laid out in the same column as the page body so nothing moves when the body lands.
 * Used by: the type registry (the page's `Skeleton` slot, drawn by ItemView).
 */
import { EditorLines } from '@/items/ui/EditorLines';
import { LineIcon } from '@frameer/icons/LineIcon';
import { STAGE_SCROLL, stageScroll } from '@frameer/shell/stageScroll';

export function PageSkeleton({ name }: { name?: string }) {
  return (
    <div data-page-scroll {...stageScroll} className={`h-full overflow-hidden ${STAGE_SCROLL}`} data-testid="page-skeleton">
      <div className="px-4 md:px-10">
        <div className="relative mx-auto w-full flex-none text-base" style={{ maxWidth: 820 }}>
          <div className="flex min-w-0 items-center gap-3 pt-[30px]">
            <span aria-hidden="true" className="flex flex-none items-center justify-center text-[var(--ink-2)]">
              <LineIcon name="pages" size={30} />
            </span>
            <h1 className="min-w-0 flex-1 truncate text-[32px] md:text-[40px] font-bold leading-tight tracking-[-0.03em] text-[var(--ink)]">{name ?? ''}</h1>
          </div>
          <div className="mt-3 border-b border-[var(--line)] pb-3">
            <div className="h-6" />
          </div>
          <div className="pt-2 pb-32">
            <EditorLines />
          </div>
        </div>
      </div>
    </div>
  );
}
