/**
 * @file SharedView.tsx
 * @description Shared: the links and file requests the signed-in person made in this workspace, newest first, each with its status (active, expired, revoked, limit reached), opens and downloads, and Revoke or Remove.
 * Used by: the `/drive/shared` route.
 *
 * A token is shown once when a link is made, so rows cannot offer Copy; "Share…" on the item makes another link.
 */
import { useCallback, useEffect, useState } from 'react';
import { countText } from '@/app/shell/statusText';
import { useStageText } from '@/stores/stageStatsStore';
import { toastError, toastSuccess } from '@frameer/components';
import { fetchMySharing, removeLink, removeRequest, updateLink, updateRequest, type FileRequest, type ShareLink } from '@/api/sharingApi';
import { ItemGlyph } from '@/items/ItemGlyph';
import { linkSummary, requestSummary } from '@/items/sharing/sharingFormat';
import { StatusChip } from '@/items/sharing/sharingUi';
import { ItemName } from '@/items/ui/ItemName';
import { EmptyState } from '@frameer/components/ui/EmptyState';
import { relativeTime } from '@/lib/format';
import { useWorkspaceStore } from '@/stores/workspaceStore';
import { STAGE_SCROLL, stageScroll } from '@frameer/shell/stageScroll';

const BUTTON = 'h-8 rounded-full border border-[var(--line-2)] px-3 text-sm font-medium text-[var(--ink)] hover:bg-[var(--hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none';
const QUIET = 'h-8 rounded-full px-3 text-sm font-medium text-[var(--ink-2)] hover:bg-[var(--hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none';

const failure = (error: unknown, fallback: string): string => (error instanceof Error && error.message ? error.message : fallback);

export function SharedView() {
  const workspace = useWorkspaceStore((s) => s.currentWorkspaceId);
  const [data, setData] = useState<{ shares: ShareLink[]; requests: FileRequest[] } | null>(null);
  const [failed, setFailed] = useState(false);

  const load = useCallback(() => {
    if (!workspace) return;
    fetchMySharing(workspace).then(
      (result) => {
        setData(result);
        setFailed(false);
      },
      () => setFailed(true),
    );
  }, [workspace]);
  useEffect(load, [load]);

  const run = async (action: () => Promise<unknown>, done: string, fallback: string) => {
    try {
      await action();
      toastSuccess(done);
      load();
    } catch (error) {
      toastError(failure(error, fallback));
    }
  };

  const empty = data !== null && data.shares.length === 0 && data.requests.length === 0;
  useStageText(data ? countText(data.shares.length + data.requests.length, 'link or request', 'links and requests') : null);

  return (
    <section aria-labelledby="stage-title" {...stageScroll} className={`h-full overflow-y-auto ${STAGE_SCROLL}`}>
      <div className="px-[18px] pb-3 pt-3.5">
        <h1 id="stage-title" className="text-[21px] font-semibold text-[var(--ink)]">
          Shared
        </h1>
        <p className="text-[12.5px] text-[var(--ink-2)]">Links and file requests you made. Anyone with an active link can open it.</p>
      </div>
      <div className="min-h-0 flex-1 space-y-6 overflow-y-auto px-[18px] pb-28">
        {failed ? (
          <p role="alert" className="px-6 py-16 text-center text-sm text-[var(--ink-2)]">
            Could not load your links. Check your connection.
          </p>
        ) : data === null ? (
          <p role="status" aria-busy="true" className="px-6 py-16 text-center text-sm text-[var(--ink-2)]">
            Loading…
          </p>
        ) : empty ? (
          <EmptyState kind="shared" testId="shared-empty">
            Nothing shared yet. Choose Share on a file, folder or page to make a link.
          </EmptyState>
        ) : (
          <>
            {data.shares.length > 0 ? (
              <ul aria-label="Links" data-testid="shared-links" className="overflow-clip rounded-[var(--radius-list)] border border-[var(--line)] bg-[var(--paper)]">
                {data.shares.map((link) => (
                  <li key={link.id} data-testid="shared-link-row" className="flex min-h-[56px] items-center gap-3 border-b border-[var(--line)] px-3 py-2 last:border-b-0">
                    <ItemGlyph item={{ type: link.itemType, name: link.itemName }} />
                    <div className="min-w-0 flex-1">
                      <ItemName name={link.itemName} type={link.itemType} className="block text-sm font-medium text-[var(--ink)]" context="drive" />
                      <span className="block truncate text-[12px] text-[var(--ink-2)]">
                        {linkSummary(link)} · made {relativeTime(link.created)}
                      </span>
                    </div>
                    <StatusChip status={link.status} />
                    {link.status === 'active' || link.status === 'exhausted' ? (
                      <button type="button" aria-label={`Revoke the link to ${link.itemName}`} className={BUTTON} onClick={() => void run(() => updateLink(link.id, { revoked: true }), 'Link revoked', 'Could not revoke the link')}>
                        Revoke
                      </button>
                    ) : (
                      <button type="button" aria-label={`Remove the link to ${link.itemName}`} className={QUIET} onClick={() => void run(() => removeLink(link.id), 'Link removed', 'Could not remove the link')}>
                        Remove
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            ) : null}
            {data.requests.length > 0 ? (
              <div>
                <h2 className="mb-2 text-xs font-semibold uppercase tracking-wide text-[var(--ink-2)]">File requests</h2>
                <ul aria-label="File requests" data-testid="shared-requests" className="overflow-clip rounded-[var(--radius-list)] border border-[var(--line)] bg-[var(--paper)]">
                  {data.requests.map((request) => (
                    <li key={request.id} data-testid="shared-request-row" className="flex min-h-[56px] items-center gap-3 border-b border-[var(--line)] px-3 py-2 last:border-b-0">
                      <ItemGlyph item={{ type: 'folder', name: request.folderName }} />
                      <div className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-medium text-[var(--ink)]">Files into {request.folderName}</span>
                        <span className="block truncate text-[12px] text-[var(--ink-2)]">{requestSummary(request)}</span>
                      </div>
                      <StatusChip status={request.status} />
                      {request.status === 'active' ? (
                        <button type="button" aria-label={`Close the request for ${request.folderName}`} className={BUTTON} onClick={() => void run(() => updateRequest(request.id, { revoked: true }), 'Request closed', 'Could not close the request')}>
                          Close
                        </button>
                      ) : (
                        <button type="button" aria-label={`Remove the request for ${request.folderName}`} className={QUIET} onClick={() => void run(() => removeRequest(request.id), 'Request removed', 'Could not remove the request')}>
                          Remove
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </>
        )}
      </div>
    </section>
  );
}
