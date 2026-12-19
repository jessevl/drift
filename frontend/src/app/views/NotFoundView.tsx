/**
 * @file NotFoundView.tsx
 * @description What an address that leads nowhere shows, inside the app's own layout: the section's picture, "Nothing here" and one way back (Photos for a Photos address, otherwise Drive).
 * Used by: the root route (notFoundComponent).
 */
import { EmptyState } from '@frameer/components/ui/EmptyState';
import { AppLink } from '@frameer/shell/AppLink';
import { photosHref } from '@/lib/photosZoom';

const LINK = 'inline-flex h-10 items-center rounded-full bg-[var(--color-button-primary-bg)] px-5 text-[14px] font-semibold text-[var(--color-button-primary-text)] no-underline outline-none hover:bg-[var(--color-button-primary-bg-hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]';

export function NotFoundView() {
  const photos = typeof window !== 'undefined' && window.location.pathname.startsWith('/drive/photos');
  return (
    <div className="flex h-full min-h-[60dvh] items-center justify-center">
      <EmptyState
        kind={photos ? 'photos' : 'folder'}
        testId="not-found"
        title="Nothing here"
        action={
          <AppLink href={photos ? photosHref('all') : '/drive'} className={LINK}>
            {photos ? 'Back to Photos' : 'Back to Drive'}
          </AppLink>
        }
      >
        This address does not lead anywhere.
      </EmptyState>
    </div>
  );
}
