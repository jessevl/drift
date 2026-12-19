/**
 * @file SharePage.tsx
 * @description The public page of a link (`/s/<token>`): it asks for the password when the link has one, says "no longer available" for revoked, expired or unknown links, and otherwise shows the shared item: a folder as a grid or table with Quick Look and a zip download, a page as read-only text, a file in its viewer. A folder is browsed in place (`?i=<id>`), and only inside the share.
 * Used by: ShareApp.
 *
 * It never loads the app shell, the editor or the sync engine.
 */
import { useCallback, useEffect, useState } from 'react';
import { ChevronRight, Download } from '@/items/icons/lucide';
import { hasBlob, inDedicatedView, isContainerType, baseName } from '@/items/registry';
import { ModeSwitch, PublicChildren, type ListMode } from './PublicChildren';
import { PageBody } from './PageBody';
import { PublicFileViewer, FileCard } from './PublicFileViewer';
import { PublicQuickLook } from './PublicQuickLook';
import { OUTLINED, PRIMARY } from './buttons';
import { MessageCard, PasswordGate, ShareFrame } from './ShareFrame';
import { PublicError, fetchItem, fetchMeta, fetchPage, unlock, urls, type Crumb, type PageBlock, type PublicItem, type ShareMeta } from './publicApi';

type Phase = { kind: 'loading' } | { kind: 'gone' } | { kind: 'failed'; message: string } | { kind: 'locked' } | { kind: 'ready'; meta: ShareMeta };

const settle = (error: unknown): Phase => {
  if (error instanceof PublicError && error.unavailable) return { kind: 'gone' };
  if (error instanceof PublicError && error.passwordRequired) return { kind: 'locked' };
  return { kind: 'failed', message: error instanceof Error ? error.message : 'Something went wrong' };
};

export function SharePage({ token }: { token: string }) {
  const [phase, setPhase] = useState<Phase>({ kind: 'loading' });

  useEffect(() => {
    let live = true;
    fetchMeta(token).then(
      (meta) => live && setPhase(meta.passwordRequired ? { kind: 'locked' } : { kind: 'ready', meta }),
      (error: unknown) => live && setPhase(settle(error)),
    );
    return () => {
      live = false;
    };
  }, [token]);

  const submit = async (password: string): Promise<string | null> => {
    try {
      setPhase({ kind: 'ready', meta: await unlock(token, password) });
      return null;
    } catch (error) {
      if (error instanceof PublicError && error.unavailable) {
        setPhase({ kind: 'gone' });
        return null;
      }
      return error instanceof Error ? error.message : 'Something went wrong';
    }
  };

  if (phase.kind === 'ready') return <Browsing token={token} meta={phase.meta} />;
  return (
    <ShareFrame wide={false}>
      {phase.kind === 'loading' ? (
        <p role="status" aria-busy="true" className="mt-24 text-center text-sm text-[var(--ink-2)]">
          Opening the link…
        </p>
      ) : phase.kind === 'gone' ? (
        <MessageCard title="This link is no longer available" testId="share-gone">
          It may have been turned off or it expired. Ask the person who sent it for a new one.
        </MessageCard>
      ) : phase.kind === 'failed' ? (
        <MessageCard title="Could not open the link" testId="share-failed">
          {phase.message}
        </MessageCard>
      ) : (
        <PasswordGate onSubmit={submit} />
      )}
    </ShareFrame>
  );
}

/** The item id in the address (`?i=`), or the shared item. */
function currentId(): string {
  return new URLSearchParams(window.location.search).get('i') ?? 'root';
}

function useCurrentId(): [string, (id: string) => void] {
  const [id, setId] = useState(currentId);
  useEffect(() => {
    const onPop = () => setId(currentId());
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);
  const go = useCallback((next: string) => {
    window.history.pushState(null, '', next === 'root' ? window.location.pathname : `${window.location.pathname}?i=${encodeURIComponent(next)}`);
    setId(next);
    window.scrollTo({ top: 0 });
  }, []);
  return [id, go];
}

function Browsing({ token, meta }: { token: string; meta: ShareMeta }) {
  const [id, go] = useCurrentId();
  const [loaded, setLoaded] = useState<{ id: string; item: PublicItem; ancestors: Crumb[] } | 'gone' | null>(null);
  const [mode, setMode] = useState<ListMode>('grid');
  const [look, setLook] = useState<{ item: PublicItem; siblings: PublicItem[] } | null>(null);
  const current = loaded && loaded !== 'gone' && loaded.id === id ? loaded : null;

  useEffect(() => {
    let live = true;
    fetchItem(token, id).then(
      (result) => live && setLoaded({ id, ...result }),
      () => live && setLoaded('gone'),
    );
    return () => {
      live = false;
    };
  }, [token, id]);

  useEffect(() => {
    if (current) document.title = `${baseName(current.item)} · Drift`;
  }, [current]);

  if (loaded === 'gone') {
    return (
      <ShareFrame wide={false}>
        <MessageCard title="This item is not available" testId="share-item-gone">
          It is not part of this link any more.
          <div className="mt-4 flex justify-center">
            <button type="button" className={OUTLINED} onClick={() => go('root')}>
              Back to the start
            </button>
          </div>
        </MessageCard>
      </ShareFrame>
    );
  }
  if (!current) {
    return (
      <ShareFrame>
        <p role="status" aria-busy="true" className="mt-24 text-center text-sm text-[var(--ink-2)]">
          Loading…
        </p>
      </ShareFrame>
    );
  }

  const { item, ancestors } = current;
  const folder = isContainerType(item.type) && item.index === '';
  const pageFolder = isContainerType(item.type) && item.index !== '';
  const open = (target: PublicItem) => go(target.id);
  const preview = (target: PublicItem, siblings: PublicItem[]) => (hasBlob(target.type) ? setLook({ item: target, siblings }) : go(target.id));

  const downloadHref = !meta.allowDownload ? null : folder ? urls.zip(token, [item.id]) : urls.download(token, item.id);
  const actions = (
    <>
      {folder ? <ModeSwitch mode={mode} onChange={setMode} /> : null}
      {downloadHref ? (
        <a href={downloadHref} download data-testid="public-download" className={PRIMARY}>
          <Download className="h-4 w-4" strokeWidth={1.7} aria-hidden="true" />
          {folder ? 'Download as zip' : 'Download'}
        </a>
      ) : null}
    </>
  );

  return (
    <ShareFrame actions={actions}>
      <nav aria-label="Location" className="mb-4 flex flex-wrap items-center gap-1 text-sm">
        {ancestors.map((crumb, index) => {
          const last = index === ancestors.length - 1;
          return (
            <span key={crumb.id} className="flex items-center gap-1">
              {index > 0 ? <ChevronRight className="h-3.5 w-3.5 text-[var(--ink-2)]" aria-hidden="true" /> : null}
              {last ? (
                <h1 data-testid="share-title" aria-current="page" className="text-[21px] font-semibold text-[var(--ink)]">
                  {baseName({ name: crumb.name, type: item.type })}
                </h1>
              ) : (
                <button type="button" onClick={() => go(index === 0 ? 'root' : crumb.id)} className="rounded px-1 text-[var(--ink-2)] hover:text-[var(--ink)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none">
                  {baseName({ name: crumb.name, type: 'folder' })}
                </button>
              )}
            </span>
          );
        })}
      </nav>

      {folder ? <PublicChildren token={token} folderId={item.id} mode={mode} onOpenFolder={open} onPreview={preview} /> : null}
      {pageFolder ? <PageFolderView token={token} item={item} mode={mode} onOpen={go} onFolder={open} onPreview={preview} /> : null}
      {inDedicatedView(item.type, 'pages') ? <PageView token={token} id={item.id} onOpen={go} /> : null}
      {hasBlob(item.type) ? (
        <div className="h-[calc(100vh-190px)] min-h-[320px] overflow-hidden rounded-[var(--radius-card)] border border-[var(--line)] bg-[var(--paper)]" data-testid="public-file">
          <PublicFileViewer token={token} item={item} allowDownload={meta.allowDownload} />
        </div>
      ) : null}
      {!folder && !pageFolder && !hasBlob(item.type) && !inDedicatedView(item.type, 'pages') ? (
        <div className="rounded-[var(--radius-card)] border border-[var(--line)] bg-[var(--paper)]">
          <FileCard token={token} item={item} allowDownload={meta.allowDownload} />
        </div>
      ) : null}

      {look ? <PublicQuickLook token={token} start={look.item} siblings={look.siblings} allowDownload={meta.allowDownload} onClose={() => setLook(null)} /> : null}
    </ShareFrame>
  );
}

function PageView({ token, id, onOpen }: { token: string; id: string; onOpen: (id: string) => void }) {
  const [state, setState] = useState<{ id: string; blocks: PageBlock[] } | 'failed' | null>(null);
  useEffect(() => {
    let live = true;
    fetchPage(token, id).then(
      (page) => live && setState({ id, blocks: page.blocks }),
      () => live && setState('failed'),
    );
    return () => {
      live = false;
    };
  }, [token, id]);
  if (state === 'failed') return <p role="alert" className="py-10 text-center text-sm text-[var(--ink-2)]">This page is not available right now.</p>;
  if (!state || state.id !== id) return <p role="status" aria-busy="true" className="py-10 text-center text-sm text-[var(--ink-2)]">Loading…</p>;
  return <PageBody blocks={state.blocks} onOpen={onOpen} />;
}

/** A page with subpages: its first page, then the list of subpages. */
function PageFolderView({ token, item, mode, onOpen, onFolder, onPreview }: { token: string; item: PublicItem; mode: ListMode; onOpen: (id: string) => void; onFolder: (item: PublicItem) => void; onPreview: (item: PublicItem, siblings: PublicItem[]) => void }) {
  return (
    <div className="space-y-10">
      <PageView token={token} id={item.id} onOpen={onOpen} />
      <section aria-label="Subpages">
        <h2 className="mb-3 text-xs font-semibold uppercase tracking-wide text-[var(--ink-2)]">Subpages</h2>
        <PublicChildren token={token} folderId={item.id} mode={mode} onOpenFolder={onFolder} onPreview={onPreview} hide={item.index} />
      </section>
    </div>
  );
}
