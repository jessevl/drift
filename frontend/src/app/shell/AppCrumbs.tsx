/**
 * @file AppCrumbs.tsx
 * @description The stage's breadcrumb: Frameer's PillHeader fed with Drift's trail (`crumbsFor`), flat in the docked bar on desktop (the phone bar takes the last crumb as its title). While the pane docks the bar's trail starts below the view (`belowView`, `crumbsBelowView`): the pane's heading beside it names the view; on the view's own landing its crumb stays for screen readers only (it titles the stage), with its count. What stays Drift's goes through the two slots: `renderCrumb` draws a crumb with the open item's glyph, its name (a click opens Move; F2 or the pencil beside it renames) and the dim file extension, and makes a folder crumb take dropped items (resting on it for a moment goes there); `renderSeparator` makes the chevron of a drive folder a button that lists the folders next to it.
 * Based on planneer@a73f6b2:frontend/src/components/layout/UnifiedHeader.tsx
 *
 * Used by: the docked bar and the phone header.
 */
import { useLayoutEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { useLocation, useRouter } from '@tanstack/react-router';
import { ChromeIcon } from '@frameer/components/ui/ChromeIcons';
import { AppLink } from '@frameer/shell/AppLink';
import { PillHeader, type Crumb as PillCrumb, type CrumbContext } from '@frameer/shell/PillHeader';
import { useDropTarget, type DropTargetSpec } from '@/items/dnd/useItemDnd';
import { ItemGlyph } from '@/items/ItemGlyph';
import { ItemName } from '@/items/ui/ItemName';
import { hasOwnTitleRow, shownName } from '@/items/registry';
import { MoveTitleName, RenameTitleButton, TitleIconButton, TitleName } from '@/items/ui/ItemTitle';
import { anchorOf, type PanelAnchor } from '@/items/ui/anchor';
import { FloatingPanel } from '@/items/ui/FloatingPanel';
import { MenuList, type MenuEntry } from '@/items/ui/MenuList';
import type { ItemsSnapshot } from '@/stores/selectors/tree';
import { useCrumbTrail } from './useCrumbTrail';
import { siblingFolders } from './crumbSiblings';
import { collapseTrail, crumbsBelowView, type Crumb } from './crumbs';
import { folderHref } from './tree/treeRows';

/** The section landings have no heading of their own: the bar's title names the stage (`aria-labelledby="stage-title"`). */
const LANDINGS = new Set(['/pages', '/whiteboards', '/bases']);

const NO_DROP: DropTargetSpec = { id: '\u0000none', name: '', container: null };

/** Whether a crumb's text is cut short (an ellipsis shows). */
function isCut(nav: HTMLElement): boolean {
  return Array.from(nav.querySelectorAll<HTMLElement>('li *')).some((el) => el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).textOverflow === 'ellipsis');
}

/** The chevron before a crumb. On a drive folder it is a button that opens the folders next to it. */
function CrumbChevron({ crumb, snapshot, onOpen }: { crumb: Crumb; snapshot: ItemsSnapshot; onOpen: (href: string) => void }) {
  const [anchor, setAnchor] = useState<PanelAnchor | null>(null);
  const spoken = crumb.nameType ? shownName(crumb.label, crumb.nameType) : crumb.label;
  const icon = <ChromeIcon name="chevronRight" strokeWidth={1.7} aria-hidden="true" className="h-[13px] w-[13px] flex-shrink-0 text-[var(--ink-3)]" />;
  const siblings = crumb.siblings;
  if (!siblings) return <span className="max-sm:hidden">{icon}</span>;
  const entries: MenuEntry[] = siblingFolders(snapshot, siblings.parentId, siblings.currentId).map((folder) => ({
    id: folder.id,
    label: folder.name,
    icon: <span aria-hidden="true" style={{ background: folder.color }} className="h-2.5 w-2.5 rounded-full" />,
    hint: String(folder.count),
    checked: folder.current,
    onSelect: () => onOpen(folderHref(folder.id)),
  }));
  return (
    <>
      <button
        type="button"
        aria-label={`Folders next to ${spoken}`}
        aria-haspopup="menu"
        aria-expanded={anchor !== null}
        onClick={(event) => setAnchor(anchor ? null : anchorOf(event.currentTarget))}
        className="flex h-6 w-5 flex-shrink-0 items-center justify-center rounded-md hover:bg-[var(--hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none max-sm:hidden"
      >
        {icon}
      </button>
      {anchor && entries.length > 0 ? (
        <FloatingPanel anchor={anchor} onClose={() => setAnchor(null)} label={`Folders next to ${spoken}`} role="menu" className="min-w-[220px] p-1.5">
          <MenuList entries={entries} onDone={() => setAnchor(null)} />
        </FloatingPanel>
      ) : null}
    </>
  );
}

/** One crumb's content. A folder crumb takes dropped items; resting on it for a moment goes there. */
function CrumbContent({ crumb, onOpen, titleId }: { crumb: Crumb; onOpen: (href: string) => void; titleId: boolean }) {
  if (crumb.collapsed) return <CollapsedCrumb crumbs={crumb.collapsed} onOpen={onOpen} />;
  return <CrumbBody crumb={crumb} onOpen={onOpen} titleId={titleId} />;
}

/** The folders a narrow bar folded away, in one menu behind a "…". */
function CollapsedCrumb({ crumbs, onOpen }: { crumbs: readonly Crumb[]; onOpen: (href: string) => void }) {
  const [anchor, setAnchor] = useState<PanelAnchor | null>(null);
  const entries: MenuEntry[] = crumbs.flatMap((crumb) => (crumb.href ? [{ id: crumb.key, label: crumb.label, onSelect: () => onOpen(crumb.href as string) }] : []));
  return (
    <>
      <button
        type="button"
        aria-label="Folders in between"
        aria-haspopup="menu"
        aria-expanded={anchor !== null}
        onClick={(event) => setAnchor(anchor ? null : anchorOf(event.currentTarget))}
        className="flex h-7 min-w-7 items-center justify-center rounded-md px-1 text-[var(--ink-2)] hover:bg-[var(--hover)] hover:text-[var(--ink)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none"
      >
        …
      </button>
      {anchor && entries.length > 0 ? (
        <FloatingPanel anchor={anchor} onClose={() => setAnchor(null)} label="Folders in between" role="menu" className="min-w-[220px] p-1.5">
          <MenuList entries={entries} onDone={() => setAnchor(null)} />
        </FloatingPanel>
      ) : null}
    </>
  );
}

function CrumbBody({ crumb, onOpen, titleId }: { crumb: Crumb; onOpen: (href: string) => void; titleId: boolean }) {
  const spec = crumb.drop;
  const dnd = useDropTarget(spec ? { ...spec, onHoverOpen: crumb.href && !crumb.current ? () => onOpen(crumb.href as string) : undefined } : NO_DROP);
  const dropping = spec !== undefined && dnd.hovered && !dnd.refused;
  const content = (
    <>
      {crumb.item && crumb.styleTarget ? (
        <TitleIconButton item={crumb.styleTarget}>
          <ItemGlyph item={crumb.item} size="sm" />
        </TitleIconButton>
      ) : crumb.item ? (
        <ItemGlyph item={crumb.item} size="sm" />
      ) : null}
      {crumb.styleTarget ? (
        <TitleName item={crumb.styleTarget} action="move" />
      ) : crumb.moveTarget && !hasOwnTitleRow(crumb.moveTarget.type) ? (
        // Files in the Drive: the crumb is where the open file's name is renamed (F2 or the pencil).
        <TitleName item={crumb.moveTarget} action="move" />
      ) : crumb.moveTarget ? (
        // A view with its own title row (a base) renames there; the pencil starts that field.
        <span className="group/name flex min-w-0 items-center">
          <MoveTitleName item={crumb.moveTarget} />
          <RenameTitleButton item={crumb.moveTarget} />
        </span>
      ) : crumb.nameType ? (
        <ItemName name={crumb.label} type={crumb.nameType} />
      ) : (
        <span className={crumb.unseen ? 'sr-only' : 'truncate'}>{crumb.label}</span>
      )}
    </>
  );
  return (
    <div
      {...(spec ? { onDragEnter: dnd.onDragEnter, onDragOver: dnd.onDragOver, onDragLeave: dnd.onDragLeave, onDrop: dnd.onDrop } : {})}
      className={`flex min-w-0 items-center rounded-full ${dropping ? 'bg-[var(--coral-soft)] shadow-[0_0_0_2px_var(--coral),0_0_0_7px_var(--coral-soft)]' : ''}`}
    >
      {crumb.href && !crumb.current ? (
        <AppLink href={crumb.href} className="flex min-w-0 items-center gap-2 rounded-md px-0.5 text-[var(--ink-2)] hover:text-[var(--ink)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none">
          {content}
        </AppLink>
      ) : (
        <span id={titleId ? 'stage-title' : undefined} aria-current={crumb.current ? 'page' : undefined} className={`flex min-w-0 items-center gap-2 ${crumb.unseen ? '' : 'px-0.5'} ${crumb.current ? 'font-semibold text-[var(--ink)]' : 'text-[var(--ink-2)]'}`}>
          {content}
        </span>
      )}
      {/* An unseen crumb's count is all the bar shows, so it starts where a crumb's name would. */}
      {crumb.unseen && crumb.count ? (
        <span data-testid="landing-count" className="px-0.5 text-[12.5px] text-[var(--ink-2)]">
          {crumb.count}
        </span>
      ) : null}
    </div>
  );
}

/** The breadcrumb, flat in the docked bar (desktop). `belowView` leaves the view's crumb out (the docked pane's heading names it). The phone bar shows the last crumb as its title instead (PhoneStageHeader). */
export function AppCrumbs({ belowView = false }: { belowView?: boolean }) {
  const { pathname } = useLocation();
  const router = useRouter();
  const { trail: full, snapshot } = useCrumbTrail();
  const whole = belowView ? crumbsBelowView(full) : full;
  // A bar too narrow for the trail folds the folders after the first into one "…" (the open folder's name stays whole):
  // one more folded crumb per pass until nothing is cut short, before the browser paints.
  const root = useRef<HTMLDivElement>(null);
  // `pass` counts the bar's width changes, so a new width is measured again even when nothing was folded.
  const [fold, setFold] = useState({ key: '', hide: 0, pass: 0 });
  const wholeKey = whole.map((crumb) => crumb.key).join('/');
  const hide = fold.key === wholeKey ? fold.hide : 0;
  const trail = collapseTrail(whole, hide);
  const most = whole.length - 2;
  useLayoutEffect(() => {
    const nav = root.current?.querySelector('nav');
    if (!nav) return;
    // The widths are read in the next frame's animation callbacks, not here: here they forced a layout of their own inside
    // the click that changed the route (11 ms at 4x CPU), before the page's view had even rendered. There the layout is the
    // one that frame draws with anyway, and a fold (flushSync) still lands before its paint, so the crumbs never show cut.
    const frame = requestAnimationFrame(() => {
      let next = hide;
      while (next < most && isCut(nav)) {
        next += 1;
        const value = next;
        flushSync(() => setFold((current) => ({ key: wholeKey, hide: value, pass: current.pass })));
      }
    });
    // A wider or narrower bar starts again from the whole trail. The first report only notes the width, after the
    // browser's layout, so nothing here reads layout while React commits.
    let width = -1;
    const observer = new ResizeObserver(() => {
      const now = nav.clientWidth;
      if (width >= 0 && Math.abs(now - width) >= 2) setFold((current) => ({ key: wholeKey, hide: 0, pass: current.pass + 1 }));
      width = now;
    });
    observer.observe(nav.parentElement ?? nav);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, [wholeKey, hide, most, fold.pass]);
  // Frameer's crumbs carry what it draws itself; Drift's own fields are read back by position in the two slots.
  const crumbs: PillCrumb[] = trail.map((crumb) => ({
    key: crumb.key,
    label: crumb.label,
    href: crumb.href,
    current: crumb.current === true,
    count: crumb.count && !crumb.unseen ? <span data-testid="landing-count">{crumb.count}</span> : undefined,
  }));
  const open = (href: string) => router.history.push(href);
  const titleIdOf = (crumb: Crumb) => LANDINGS.has(pathname) && crumb.current === true;
  return (
    <div ref={root} className="contents">
      <PillHeader
        crumbs={crumbs}
        bar
        titleId={false}
        renderCrumb={(_, context: CrumbContext) => {
          const crumb = trail[context.index];
          return crumb ? <CrumbContent crumb={crumb} onOpen={open} titleId={titleIdOf(crumb)} /> : context.content;
        }}
        renderSeparator={(_, context) => {
          const crumb = trail[context.index];
          return crumb ? <CrumbChevron crumb={crumb} snapshot={snapshot} onOpen={open} /> : null;
        }}
      />
    </div>
  );
}
