/**
 * @file InboxButton.tsx
 * @description The inbox: a bell on the rail with the number of unread notifications of the open workspace (mentions in record comments and long text, replies in threads you take part in), and its list in a floating panel (InboxPanel, also opened from the phone's More menu): who, what, where ("Launch › Venue"), an excerpt and when, unread ones marked; choosing one marks it read and opens the record. "Mark all read" clears the badge. New notifications arrive over realtime (useInboxFollow, mounted by the rail or the phone's tools).
 * Used by: the rail, PhoneTools.
 */
import { useState } from 'react';
import { useRouter } from '@tanstack/react-router';
import { RAIL_BUTTON } from '@frameer/shell/railStyles';
import type { DriftNotification } from '@/api/notificationsApi';
import { Bell } from '@/items/icons/lucide';
import { anchorOf, type PanelAnchor } from '@/items/ui/anchor';
import { FloatingPanel } from '@/items/ui/FloatingPanel';
import { PersonAvatar } from '@/items/ui/PersonAvatar';
import { relativeTime } from '@/lib/format';
import { useNotificationsStore } from '@/stores/notificationsStore';
import { usePeopleStore } from '@/stores/peopleStore';
import { notificationHref, notificationVerb } from './inboxModel';
import { refreshInbox, useInboxFollow } from './useInbox';

export function InboxButton() {
  const unread = useInboxFollow();
  const [anchor, setAnchor] = useState<PanelAnchor | null>(null);
  const label = unread === 0 ? 'Inbox' : `Inbox, ${unread} unread`;
  return (
    <>
      <button
        type="button"
        aria-label={label}
        title={label}
        aria-haspopup="dialog"
        data-testid="inbox-button"
        onClick={(event) => {
          refreshInbox();
          setAnchor(anchor ? null : anchorOf(event.currentTarget));
        }}
        className={`${RAIL_BUTTON} relative`}
      >
        <Bell className="h-[22px] w-[22px]" aria-hidden="true" />
        {unread > 0 ? (
          <span data-testid="inbox-unread" aria-hidden="true" className="absolute right-0.5 top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-[var(--coral-strong)] px-1 text-[10px] font-semibold text-[var(--color-button-primary-text)]">
            {unread > 99 ? '99+' : unread}
          </span>
        ) : null}
      </button>
      {anchor ? <InboxPanel anchor={anchor} onClose={() => setAnchor(null)} /> : null}
    </>
  );
}

/** The notifications in a floating panel at anchor. */
export function InboxPanel({ anchor, onClose }: { anchor: PanelAnchor; onClose: () => void }) {
  const router = useRouter();
  const unread = useNotificationsStore((s) => s.unread);
  const list = useNotificationsStore((s) => s.list);
  const loading = useNotificationsStore((s) => s.loading);
  const names = usePeopleStore((s) => s.names);

  const choose = (n: DriftNotification) => {
    if (n.read === '') void useNotificationsStore.getState().markRead([n.id]);
    onClose();
    const href = notificationHref(n);
    if (href) router.history.push(href);
  };

  return (
    <FloatingPanel anchor={anchor} onClose={onClose} label="Inbox" className="w-[340px] max-w-[calc(100vw-16px)]">
      <div className="flex items-center justify-between border-b border-[var(--line)] px-3 py-2">
        <h2 className="text-[13px] font-semibold text-[var(--ink)]">Inbox</h2>
        {unread > 0 ? (
          <button type="button" onClick={() => void useNotificationsStore.getState().markAllRead()} className="rounded text-xs font-medium text-[var(--coral-ink)] hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]">
            Mark all read
          </button>
        ) : null}
      </div>
      {list.length === 0 ? (
        <p className="px-3 py-6 text-center text-sm text-[var(--ink-2)]">{loading ? 'Loading…' : 'Nothing new. Mentions and replies to your comments show here.'}</p>
      ) : (
        <ul aria-label="Notifications" className="max-h-[420px] overflow-auto py-1">
          {list.map((n) => (
            <li key={n.id}>
              <button type="button" onClick={() => choose(n)} data-testid="notification" className="flex w-full gap-2 px-3 py-2 text-left hover:bg-[var(--hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--focus-ring)]">
                <PersonAvatar userId={n.actor} />
                <span className="min-w-0 flex-1">
                  <span className="block text-[13px] text-[var(--ink-2)]">
                    <b className="font-semibold text-[var(--ink)]">{names[n.actor] ?? 'Someone'}</b> {notificationVerb(n.kind)} <b className="font-medium text-[var(--ink)]">{n.title}</b>
                  </span>
                  {n.excerpt ? <span className="mt-0.5 line-clamp-2 block text-[12.5px] text-[var(--ink)]">{n.excerpt}</span> : null}
                  <span className="mt-0.5 block text-xs text-[var(--ink-2)]">{relativeTime(n.created)}</span>
                </span>
                {n.read === '' ? <span aria-label="Unread" className="mt-1.5 h-2 w-2 flex-none rounded-full bg-[var(--coral)]" /> : null}
              </button>
            </li>
          ))}
        </ul>
      )}
    </FloatingPanel>
  );
}
