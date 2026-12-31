/**
 * @file AppTabBar.tsx
 * @description The phone navigation, on Frameer's PhoneTabBar: labelled tabs (Drive, Pages, Tasks), the coral create button in the middle (the `create` slot) and a Spaces tab (a `node` tab) that holds the other views (Whiteboards, Bases) and search in a sheet. The current view is in coral (Photos lights Drive, which it belongs to). It hides while the keyboard is open or a page editor has focus (the editor's toolbar takes the bottom then). Tapping the current tab again scrolls the view to its top, or, when it is already at the top, opens the view's tree (its pane, in the drawer); the header has it too, as a button or in More.
 * Based on planneer@a73f6b2:frontend/src/components/layout/MobileDrawer.tsx (the drawer itself is Frameer's MobileDrawer)
 *
 * Used by: the app shell.
 */
import { useState } from 'react';
import { useRouter } from '@tanstack/react-router';
import { ChromeIcon } from '@frameer/components/ui/ChromeIcons';
import { LineIcon } from '@frameer/icons/LineIcon';
import { PhoneTabBar, type PhoneTab } from '@frameer/shell/PhoneTabBar';
import { scrollStageToTop } from '@frameer/shell/stageScroll';
import { FloatingPanel } from '@/items/ui/FloatingPanel';
import { MenuList, type MenuEntry } from '@/items/ui/MenuList';
import { useUIStore } from '@/stores/uiStore';
import { CreateFab } from './CreateFab';
import { getView, type ViewId } from './views';
import { useKeyboardInset } from '../useKeyboardInset';
import { useEditorChromeStore } from '@/editor/editorChromeStore';

/** Views with a tab of their own, left and right of the create button. */
const TAB_VIEWS: readonly ViewId[] = ['drive', 'pages', 'tasks'];
/** Views reached through the Spaces tab. */
const MORE_VIEWS: readonly ViewId[] = ['whiteboards', 'bases'];
/** The tab that lights for a view. Photos is a part of the Drive (its address, its tree, its folders), so Drive stays lit there, and the Files / Photos switch at the top of the Drive tab reaches it. */
const TAB_OF_VIEW: Partial<Record<ViewId, ViewId>> = { photos: 'drive' };

const TABS: readonly PhoneTab[] = TAB_VIEWS.map((id) => ({ id, label: getView(id).label, line: getView(id).line, href: getView(id).to }));

function SpacesTab({ activeView }: { activeView: ViewId }) {
  const router = useRouter();
  const setPaletteOpen = useUIStore((s) => s.setPaletteOpen);
  const setDrawerOpen = useUIStore((s) => s.setDrawerOpen);
  const [open, setOpen] = useState(false);
  const active = MORE_VIEWS.includes(activeView) && TAB_OF_VIEW[activeView] === undefined;
  const entries: MenuEntry[] = [
    ...MORE_VIEWS.map((id) => {
      const view = getView(id);
      return {
        id: `view-${id}`,
        label: view.label,
        icon: <LineIcon name={view.line} size={18} inherit />,
        checked: id === activeView ? true : undefined,
        onSelect: () => {
          setDrawerOpen(false);
          router.history.push(view.to);
        },
      };
    }),
    { id: 'search', label: 'Search', icon: <ChromeIcon name="search" className="h-4 w-4" strokeWidth={1.7} />, divider: true, onSelect: () => setPaletteOpen(true) },
  ];
  return (
    <>
      <button type="button" className="fr-tab" data-on={active} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(true)}>
        <ChromeIcon name="more" className="h-5 w-5" strokeWidth={1.8} aria-hidden="true" />
        <span>Spaces</span>
      </button>
      {open ? (
        <FloatingPanel sheet anchor={{ x: 0, y: 0 }} onClose={() => setOpen(false)} label="More views" role="menu" header={<p className="text-base font-semibold">Spaces</p>}>
          <MenuList entries={entries} onDone={() => setOpen(false)} />
        </FloatingPanel>
      ) : null}
    </>
  );
}

/** Whether any scroll container of the stage is scrolled down: the same containers `scrollStageToTop` scrolls. */
function stageScrolled(): boolean {
  return [...document.querySelectorAll<HTMLElement>('main#main [data-stage-scroll], main#main > div')].some((element) => element.scrollTop > 4);
}

export function AppTabBar({ activeView, onBrowse }: { activeView: ViewId; /** Opens the view's tree; absent when the view has none. */ onBrowse?: () => void }) {
  const { isKeyboardOpen, bottomInset } = useKeyboardInset();
  const setDrawerOpen = useUIStore((s) => s.setDrawerOpen);
  // While a page is being edited the editor's toolbar takes the bottom of the screen, also where no keyboard is detected (a tablet with a hardware keyboard).
  const editorFocused = useEditorChromeStore((s) => s.editorFocused);
  if (isKeyboardOpen || editorFocused) return null;
  const tabs: readonly PhoneTab[] = [...TABS, { id: 'spaces', label: 'Spaces', node: <SpacesTab activeView={activeView} /> }];
  return (
    <PhoneTabBar
      label="Views"
      tabs={tabs}
      activeId={TAB_VIEWS.includes(TAB_OF_VIEW[activeView] ?? activeView) ? (TAB_OF_VIEW[activeView] ?? activeView) : null}
      create={<CreateFab />}
      createAt={2}
      hideOnKeyboard={false}
      bottomInset={bottomInset}
      onNavigate={() => setDrawerOpen(false)}
      onActiveTap={() => (onBrowse && !stageScrolled() ? onBrowse() : scrollStageToTop())}
    />
  );
}
