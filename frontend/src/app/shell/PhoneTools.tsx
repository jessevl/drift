/**
 * @file PhoneTools.tsx
 * @description What goes in the tools pill of the phone header (Frameer's `PhoneHeader` draws the pill; the contents are Drift's): the tree (the view's pane, folders, pages or lists, in the drawer) when the view has one, Search and a "More" button, flat icons, at most three; the sync state is the dot after the title. Where the tree takes a place, Focus moves into More, and comes back as its progress ring in Search's place while a session runs (Search is also in the Spaces tab); on Home, Focus keeps its place. In the Drive and Photos, whose tree is a second way to places the page itself shows, `browseInMore` moves the tree to the top of More and the pill is Search and More. More opens a menu with what the desktop bar spreads over buttons: the view's own tools (sort, filter, view options), the details panel and the inbox (the rail's bell: its unread count beside the entry and a dot on More).
 * Based on planneer@a73f6b2:frontend/src/components/layout/UnifiedHeader.tsx (the mobile header actions)
 *
 * Used by: the phone header.
 */
import { useState } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { ChromeIcon } from '@frameer/components/ui/ChromeIcons';
import { LineIcon } from '@frameer/icons/LineIcon';
import { PhoneTool } from '@frameer/shell/PhoneHeader';
import { useRegisteredStageTools } from '@frameer/shell/stageTools';
import { SuiteAppsList } from '@frameer/shell/AppSwitcher';
import { useSuiteApps } from '@frameer/shell/suiteApps';
import { fetchSuiteApps } from '@/api/suiteApi';
import { Bell, FolderTree, HardDrive, KeyRound, PanelRight, Settings, UserRound } from '@/items/icons/lucide';
import { anchorOf, type PanelAnchor } from '@/items/ui/anchor';
import { FloatingPanel } from '@/items/ui/FloatingPanel';
import { MenuList, type MenuEntry } from '@/items/ui/MenuList';
import { useNavigationStore } from '@/stores/navigationStore';
import { useUIStore } from '@/stores/uiStore';
import { FocusPill } from '@/features/focus/FocusPill';
import { useStartFocus } from '@/features/focus/useStartFocus';
import { drawn } from '@/items/icons/lucide';
import { usePomodoroStore } from '@/stores/pomodoroStore';
import { InboxPanel } from './InboxButton';
import { refreshInbox, useInboxFollow } from './useInbox';
import { AccountSheet } from './AccountMenu';

const FocusIcon = drawn('focus');

interface PhoneToolsProps {
  /** Opens the view's pane in the drawer; undefined when the view has none. */
  onBrowse?: () => void;
  browseLabel?: string;
  /** Puts the tree first in More instead of in the pill. */
  browseInMore?: boolean;
  /** Draws the Focus tool before Search (Tasks and Home). */
  showFocus?: boolean;
}

export function PhoneTools({ onBrowse, browseLabel = 'Browse', browseInMore = false, showFocus = false }: PhoneToolsProps) {
  const tools = useRegisteredStageTools().filter((tool) => !tool.desktopOnly && !tool.phoneSwitch);
  const setPaletteOpen = useUIStore((s) => s.setPaletteOpen);
  const panelOpen = useNavigationStore((s) => s.sidePanelOpen);
  const togglePanel = useNavigationStore((s) => s.toggleSidePanel);
  const navigate = useNavigate();
  const [anchor, setAnchor] = useState<PanelAnchor | null>(null);
  const [inboxAt, setInboxAt] = useState<PanelAnchor | null>(null);
  const [accountOpen, setAccountOpen] = useState(false);
  const unread = useInboxFollow();
  // A phone has no rail, so the other installed suite apps are listed at the end of More.
  const suiteApps = useSuiteApps(fetchSuiteApps);
  const dot = unread > 0 || tools.some((tool) => tool.dot);
  const focusRunning = usePomodoroStore((s) => s.status !== 'idle');
  const startFocus = useStartFocus();
  // The pill holds three tools: the tree takes Focus's place, Focus goes into More (and its ring into Search's place while it runs).
  const focusInMore = showFocus && onBrowse !== undefined && !browseInMore;

  const entries = (at: PanelAnchor): MenuEntry[] => [
    ...(onBrowse && browseInMore ? [{ id: 'browse', label: browseLabel, icon: <FolderTree className="h-4 w-4" strokeWidth={1.7} />, onSelect: onBrowse }] : []),
    ...(focusInMore && !focusRunning ? [{ id: 'focus', label: 'Focus', icon: <FocusIcon className="h-4 w-4" aria-hidden="true" />, onSelect: startFocus }] : []),
    ...(focusInMore && focusRunning ? [{ id: 'search', label: 'Search', icon: <ChromeIcon name="search" className="h-4 w-4" strokeWidth={1.7} />, onSelect: () => setPaletteOpen(true) }] : []),
    ...tools.map((tool, index) => {
      const Icon = tool.icon;
      const icon = tool.line ? <LineIcon name={tool.line} size={16} inherit /> : Icon ? <Icon className="h-4 w-4" strokeWidth={1.7} /> : undefined;
      return { id: tool.id, label: tool.label, icon, checked: tool.active, divider: index === 0 && focusInMore, onSelect: () => tool.onClick(at) };
    }),
    { id: 'details', label: panelOpen ? 'Hide details' : 'Details', icon: <PanelRight className="h-4 w-4" strokeWidth={1.7} />, divider: true, onSelect: togglePanel },
    {
      id: 'inbox',
      label: 'Inbox',
      icon: <Bell className="h-4 w-4" strokeWidth={1.7} />,
      hint: unread > 0 ? (unread > 99 ? '99+' : String(unread)) : undefined,
      onSelect: () => {
        refreshInbox();
        setInboxAt(at);
      },
    },
    // The account menu of the desktop rail has no place on a phone: its entries live here, and Account opens the same menu as a sheet.
    { id: 'settings', label: 'Settings', icon: <Settings className="h-4 w-4" strokeWidth={1.7} />, divider: true, onSelect: () => void navigate({ to: '/settings' }) },
    { id: 'storage', label: 'Storage', icon: <HardDrive className="h-4 w-4" strokeWidth={1.7} />, onSelect: () => void navigate({ to: '/settings/$section', params: { section: 'storage' } }) },
    { id: 'security', label: 'Security', icon: <KeyRound className="h-4 w-4" strokeWidth={1.7} />, onSelect: () => void navigate({ to: '/settings/$section', params: { section: 'security' } }) },
    { id: 'account', label: 'Account', icon: <UserRound className="h-4 w-4" strokeWidth={1.7} />, onSelect: () => setAccountOpen(true) },
  ];

  return (
    <>
      {onBrowse && !browseInMore ? (
        <PhoneTool label={browseLabel} onClick={onBrowse}>
          <FolderTree className="h-[18px] w-[18px]" strokeWidth={1.7} aria-hidden="true" />
        </PhoneTool>
      ) : null}
      {showFocus && !focusInMore ? <FocusPill flat /> : null}
      {focusInMore && focusRunning ? (
        <FocusPill flat />
      ) : (
        <PhoneTool label="Search" onClick={() => setPaletteOpen(true)}>
          <ChromeIcon name="search" className="h-[18px] w-[18px]" strokeWidth={1.7} aria-hidden="true" />
        </PhoneTool>
      )}
      <PhoneTool
        label={unread > 0 ? `More, ${unread} unread in the inbox` : 'More'}
        aria-haspopup="menu"
        aria-expanded={anchor !== null}
        onClick={(event) => setAnchor(anchorOf(event.currentTarget))}
      >
        <span className="relative flex h-full w-full items-center justify-center">
          <ChromeIcon name="more" className="h-[18px] w-[18px]" strokeWidth={1.7} aria-hidden="true" />
          {dot ? <span aria-hidden="true" className="absolute right-2 top-2 h-1.5 w-1.5 rounded-full bg-[var(--coral)]" /> : null}
        </span>
      </PhoneTool>
      {anchor ? (
        <FloatingPanel anchor={anchor} onClose={() => setAnchor(null)} label="More" role="menu" className="w-[220px]">
          <MenuList entries={entries(anchor)} onDone={() => setAnchor(null)} />
          <SuiteAppsList current="drift" apps={suiteApps} onNavigate={() => setAnchor(null)} />
        </FloatingPanel>
      ) : null}
      <AccountSheet isOpen={accountOpen} onClose={() => setAccountOpen(false)} />
      {inboxAt ? <InboxPanel anchor={inboxAt} onClose={() => setInboxAt(null)} /> : null}
    </>
  );
}
