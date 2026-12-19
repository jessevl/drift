/**
 * @file ShareDialog.tsx
 * @description The share dialog: a header with the item's glass icon and what it is, one segment for Public links and Request files (folders only), then the tab's cards. An album or smart folder has no public link: it offers Copy link (its in-app address, which opens for workspace members) and the people of the workspace. Public links shows the active links with Revoke, a card for the new link and a confirmation with the address and Copy; Request files asks strangers for files. Opened from the item menu, the selection pill, Quick Look and the side panel through `shareDialogStore`; rendered once by the item overlay host.
 *
 * Used by: ItemOverlays.
 */
import { useEffect, useState } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { Modal } from '@frameer/components';
import { FloatingPanel } from '@/items/ui/FloatingPanel';
import { useIsMobile } from '@frameer/shell/useShellMode';
import { ItemGlyph } from '@/items/ItemGlyph';
import { glyphKindOf, kindLabel } from '@/items/glyphKinds';
import { LineIcon } from '@frameer/icons/LineIcon';
import { X } from '@/items/icons/lucide';
import { baseName, hasBlob, isContainerType, isNativeType } from '@/items/registry';
import type { Item } from '@/items/types';
import { countLabel, formatBytes } from '@/lib/format';
import { isWarmItem, useShareDialogStore } from '@/stores/shareDialogStore';
import { useWorkspaceStore } from '@/stores/workspaceStore';
import { canSendCopy, sendFiles } from '@/items/actions/sendFiles';
import { downloadItems } from '@/items/actions/operations';
import { fetchMembers, type Member } from '@/api/membersApi';
import { Avatar } from '@/items/ui/Avatar';
import { hrefOf } from '@/items/hrefs';
import { copyText } from './sharingFormat';
import { LinkPanel } from './LinkPanel';
import { RequestPanel } from './RequestPanel';

type Tab = 'link' | 'request';

const TABS: { id: Tab; label: string; icon: 'copylink' | 'invite' }[] = [
  { id: 'link', label: 'Public links', icon: 'copylink' },
  { id: 'request', label: 'Request files', icon: 'invite' },
];

/** "Folder · 42 items" or "PDF · 412 KB": what the thing being shared is. */
function describe(item: Item): string {
  const kind = kindLabel(glyphKindOf(item));
  const count = item.nativeCount + item.lazyCount;
  // A native item's own size is its document's (an album's is a few bytes), which says nothing to a person.
  const extent = isContainerType(item.type) ? (count > 0 ? countLabel(count) : '') : item.size > 0 && !isNativeType(item.type) ? formatBytes(item.size) : '';
  return [kind, extent].filter(Boolean).join(' · ');
}

export function ShareDialog() {
  const shown = useShareDialogStore((s) => s.item);
  const item = isWarmItem(shown) ? null : shown;
  const close = useShareDialogStore((s) => s.close);
  const phone = useIsMobile();
  // A phone shows it as a bottom sheet like every other phone surface (Add, row menu, More).
  if (phone) {
    return item ? (
      <FloatingPanel anchor={{ x: 0, y: 0 }} onClose={close} label={`Share “${baseName(item)}”`} sheet autoFocus={false}>
        <ShareBody key={item.id} item={item} onClose={close} sheet />
      </FloatingPanel>
    ) : null;
  }
  return (
    <Modal isOpen={item !== null} onClose={close} title={item ? `Share “${baseName(item)}”` : 'Share'} size="xl" hideHeader showCloseButton={false} mobileFullScreen={false}>
      {item ? <ShareBody key={item.id} item={item} onClose={close} /> : null}
    </Modal>
  );
}

function ShareBody({ item, onClose, sheet = false }: { item: Item; onClose: () => void; sheet?: boolean }) {
  const [tab, setTab] = useState<Tab>('link');
  // Albums and smart folders never get a public link: a smart folder's rules answer differently for each viewer, an album is shared by the workspace. So they offer only what exists: the people of the workspace.
  const members = item.type === 'smart' || item.type === 'album';
  // A request takes uploads into a plain folder; a page folder is one page and cannot.
  // A file goes out as itself first: Send a copy where the browser can, else Download. A public link is the second choice, so its buttons stay quiet.
  const file = hasBlob(item.type) && item.size > 0;
  const copy = canSendCopy(item);
  const canRequest = isContainerType(item.type) && item.index === '';
  return (
    // The Modal pads its content; the dialog's own sections carry their padding, so the card runs edge to edge.
    <div data-testid="share-dialog" className={`flex flex-col pt-1 ${sheet ? '-mx-[18px]' : '-mx-6 -mb-2 -mt-8'}`}>
      <div className="flex items-center gap-3 px-[22px] pb-4 pt-5">
        <ItemGlyph item={item} size="lg" />
        <div className="flex min-w-0 flex-col gap-0.5">
          <h2 className="line-clamp-2 break-words text-[17px] font-semibold leading-snug text-[var(--ink)]">Share {baseName(item)}</h2>
          <span className="text-[12.5px] text-[var(--ink-2)]">{describe(item)}</span>
        </div>
        <button
          type="button"
          aria-label="Close"
          onClick={onClose}
          // A 44 px target on touch, pulled into the corner so the heading keeps its place.
          className="ml-auto flex h-8 w-8 flex-none items-center justify-center rounded-full text-[var(--ink-2)] pointer-coarse:-my-1.5 pointer-coarse:-mr-1.5 pointer-coarse:h-11 pointer-coarse:w-11 outline-none hover:bg-[var(--hover)] hover:text-[var(--ink)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
        >
          <X className="h-[18px] w-[18px]" strokeWidth={1.7} aria-hidden="true" />
        </button>
      </div>
      {file ? (
        <div className="px-[22px] pb-3.5">
          <button
            type="button"
            onClick={() => {
              onClose();
              if (copy) void sendFiles([item]);
              else downloadItems([item]);
            }}
            className={`flex h-11 w-full items-center justify-center gap-2 rounded-full text-[14px] font-semibold outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] ${
              copy ? 'bg-[var(--coral-strong)] text-[var(--color-button-primary-text)] hover:opacity-90' : 'bg-[var(--paper-3)] text-[var(--ink)] hover:bg-[var(--hover)]'
            }`}
          >
            <LineIcon name={copy ? 'share' : 'download'} size={16} inherit className="gi-static" />
            {copy ? 'Send a copy' : 'Download'}
          </button>
        </div>
      ) : null}
      {members ? (
        <MembersOnly item={item} onClose={onClose} />
      ) : (
        <>
          {canRequest ? (
            <div className="px-[22px] pb-3.5">
              <div role="tablist" aria-label="Kind of sharing" className="flex gap-0.5 rounded-full bg-[var(--paper-3)] p-0.5">
                {TABS.map((entry) => (
                  <button
                    key={entry.id}
                    type="button"
                    role="tab"
                    id={`share-tab-${entry.id}`}
                    aria-selected={tab === entry.id}
                    aria-controls="share-panel"
                    onClick={() => setTab(entry.id)}
                    className={`flex h-9 flex-1 items-center justify-center gap-2 rounded-full text-[13.5px] font-medium outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] ${
                      tab === entry.id ? 'bg-[var(--paper)] text-[var(--coral-ink)] shadow-[var(--shadow-pill)]' : 'text-[var(--ink-2)] hover:text-[var(--ink)]'
                    }`}
                  >
                    <LineIcon name={entry.icon} size={16} inherit className="gi-static" />
                    {entry.label}
                  </button>
                ))}
              </div>
            </div>
          ) : null}
          <div id="share-panel" role={canRequest ? 'tabpanel' : undefined} aria-labelledby={canRequest ? `share-tab-${tab}` : undefined}>
            {canRequest && tab === 'request' ? <RequestPanel key={item.id} item={item} /> : <LinkPanel key={item.id} item={item} quiet={file} />}
          </div>
        </>
      )}
    </div>
  );
}

/** What an album or smart folder offers instead of a public link: its address (it opens for the people of the workspace) and who they are. */
function MembersOnly({ item, onClose }: { item: Item; onClose: () => void }) {
  const navigate = useNavigate();
  const workspaceId = useWorkspaceStore((s) => s.currentWorkspaceId);
  const workspace = useWorkspaceStore((s) => s.currentWorkspace?.name);
  const [people, setPeople] = useState<Member[]>([]);
  useEffect(() => {
    if (!workspaceId) return;
    let current = true;
    fetchMembers(workspaceId).then((rows) => current && setPeople(rows), () => undefined);
    return () => {
      current = false;
    };
  }, [workspaceId]);
  const smart = item.type === 'smart';
  return (
    <div className="flex flex-col gap-3 px-[22px] pb-6 text-sm text-[var(--ink-2)]" data-testid="share-members">
      <p>
        Everyone in <strong className="font-semibold text-[var(--ink)]">{workspace ?? 'this workspace'}</strong>
        {smart ? ' sees their own matches, only from items they can open.' : ' can open this album. It has no public link.'}
      </p>
      {people.length > 0 ? (
        <ul aria-label="People in the workspace" className="flex flex-col gap-1">
          {people.map((person) => (
            <li key={person.id} className="flex items-center gap-3 py-1">
              <Avatar userId={person.user} name={person.name || person.email} size="md" />
              <span className="min-w-0 flex-1 truncate text-[var(--ink)]">{person.name || person.email}</span>
              {person.name ? <span className="truncate text-[12.5px]">{person.role}</span> : null}
            </li>
          ))}
        </ul>
      ) : null}
      <div className="flex flex-wrap justify-end gap-2 pt-1">
        <button
          type="button"
          onClick={() => {
            onClose();
            void navigate({ to: '/settings/$section', params: { section: 'members' } });
          }}
          className="flex h-11 items-center gap-2 rounded-full bg-[var(--paper-3)] px-5 text-sm font-medium text-[var(--ink)] outline-none hover:bg-[var(--hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
        >
          <LineIcon name="invite" size={18} inherit className="gi-static" />
          Invite
        </button>
        <button
          type="button"
          onClick={() => void copyText(`${window.location.origin}${hrefOf(item)}`, 'Link')}
          className="flex h-11 items-center gap-2 rounded-full bg-[var(--coral-strong)] px-5 text-sm font-semibold text-[var(--color-button-primary-text)] outline-none hover:opacity-90 focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:ring-offset-2"
        >
          <LineIcon name="copylink" size={18} inherit className="gi-static" />
          Copy link
        </button>
      </div>
    </div>
  );
}
