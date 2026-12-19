/**
 * @file LinkPanel.tsx
 * @description The "Public links" tab of the share dialog: the item's active links as cards (what they allow, one quiet line of terms, Revoke in coral ink), the new link in its own card with one row per option (access, password, expiry, download limit; options that do not apply are greyed with the reason), and a confirmation with the address and Copy once a link is made.
 * Used by: ShareDialog.
 *
 * The server keeps only a hash of each token, so an existing link cannot be copied again: Replace makes a new one with the same settings and revokes the old.
 */
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { toastError, toastSuccess } from '@frameer/components';
import { createLink, fetchItemLinks, removeLink, updateLink, type ShareLink } from '@/api/sharingApi';
import { LineIcon } from '@frameer/icons/LineIcon';
import { Lock } from '@/items/icons/lucide';
import type { Item } from '@/items/types';
import { copyText, EXPIRY_CHOICES, expiryFrom, expiryText, linkTerms, linkTitle, publicUrl } from './sharingFormat';
import { Created, OptionRow, RowOption, RowSelect, Segment, StatusChip, Switch } from './sharingUi';

const message = (error: unknown, fallback: string): string => (error instanceof Error && error.message ? error.message : fallback);
const QUICK_HOURS = 24 * 7;
const PRIMARY = 'flex h-11 items-center justify-center gap-2 rounded-full bg-[var(--coral-strong)] px-5 text-sm font-semibold text-[var(--color-button-primary-text)] outline-none hover:opacity-90 disabled:opacity-60 focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]';
const canShare = (): boolean => typeof navigator !== 'undefined' && typeof navigator.share === 'function';
const QUIET = 'flex h-11 items-center justify-center gap-2 rounded-full bg-[var(--paper)] border border-[var(--line-2)] px-5 text-sm font-semibold text-[var(--ink)] outline-none hover:bg-[var(--hover)] disabled:opacity-60 focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]';
// 32 px with a pointer; a real 44 px target on touch, with negative margins so the rows keep their spacing.
const GHOST = 'h-8 pointer-coarse:-my-1.5 pointer-coarse:h-11 rounded-full px-3 text-sm font-medium outline-none hover:bg-[var(--hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]';

/** What the confirmation says about the link just made: "Can view · expires in 7 days". */
function madeDetail(download: boolean, hours: number, password: boolean): string {
  const expires = hours > 0 ? expiryText(expiryFrom(hours) ?? '') : 'Never expires';
  return [download ? 'Can download' : 'Can view', ...(password ? ['password'] : []), `${expires.charAt(0).toLowerCase()}${expires.slice(1)}`].join(' · ');
}

/** `quiet`: a file is sent as itself first (the dialog's top button), so its public-link buttons are secondary, not coral. */
export function LinkPanel({ item, quiet = false }: { item: Item; quiet?: boolean }) {
  const [links, setLinks] = useState<ShareLink[] | null>(null);
  const [created, setCreated] = useState<{ url: string; detail: string } | null>(null);
  const [download, setDownload] = useState(false);
  const [usePassword, setUsePassword] = useState(false);
  const [password, setPassword] = useState('');
  const [hours, setHours] = useState(24 * 7); // the same 7 days as the one-tap link
  const [limit, setLimit] = useState('');
  const [busy, setBusy] = useState(false);

  const [custom, setCustom] = useState(false);
  const [replacing, setReplacing] = useState<string | null>(null);
  const [again, setAgain] = useState('');

  const load = useCallback(() => {
    fetchItemLinks(item.id).then(setLinks, () => setLinks([]));
  }, [item.id]);
  useEffect(load, [load]);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    try {
      const made = await createLink(item.id, {
        allowDownload: download,
        password: usePassword && password ? password : undefined,
        expires: expiryFrom(hours),
        downloadLimit: download && limit ? Math.max(0, Math.floor(Number(limit))) : undefined,
      });
      setCreated({ url: publicUrl(made.url), detail: madeDetail(download, hours, usePassword && password !== '') });
      setPassword('');
      setUsePassword(false);
      setLimit('');
      load();
    } catch (error) {
      toastError(message(error, 'Could not create the link'));
    } finally {
      setBusy(false);
    }
  };

  /** The one-tap share: a view-only link for 7 days, copied or handed to the phone's share sheet. */
  const quick = async (how: 'copy' | 'send') => {
    setBusy(true);
    try {
      const made = await createLink(item.id, { allowDownload: false, expires: expiryFrom(QUICK_HOURS) });
      const url = publicUrl(made.url);
      load();
      if (how === 'send' && canShare()) {
        try {
          await navigator.share({ title: item.name, url });
        } catch (error) {
          // Closing the share sheet is an answer, not a failure.
          if (!(error instanceof DOMException && error.name === 'AbortError')) throw error;
        }
      } else {
        await copyText(url, 'Link');
      }
    } catch (error) {
      toastError(message(error, 'Could not share the link'));
    } finally {
      setBusy(false);
    }
  };

  const revoke = async (link: ShareLink) => {
    try {
      await updateLink(link.id, { revoked: true });
      toastSuccess('Link revoked');
      load();
    } catch (error) {
      toastError(message(error, 'Could not revoke the link'));
    }
  };

  /** Replace: revoke the old link and make a new one with the same settings, copied at once. A password is only a hash on the server, so a link with one asks for it again. */
  const replace = async (link: ShareLink, again: string) => {
    setBusy(true);
    try {
      const made = await createLink(item.id, {
        allowDownload: link.allowDownload,
        password: link.hasPassword ? again : undefined,
        // The list carries PocketBase's "2026-12-17 10:00:00.000Z"; the create call wants RFC 3339.
        expires: link.expires ? new Date(link.expires.replace(' ', 'T')).toISOString() : undefined,
        downloadLimit: link.allowDownload && link.downloadLimit > 0 ? link.downloadLimit : undefined,
      });
      await updateLink(link.id, { revoked: true });
      const url = publicUrl(made.url);
      await copyText(url, 'Link');
      setReplacing(null);
      setAgain('');
      const expires = expiryText(link.expires).toLowerCase();
      setCreated({ url, detail: [link.allowDownload ? 'Can download' : 'Can view', ...(link.hasPassword ? ['password'] : []), expires].join(' · ') });
      load();
    } catch (error) {
      toastError(message(error, 'Could not replace the link'));
    } finally {
      setBusy(false);
    }
  };

  const remove = async (link: ShareLink) => {
    try {
      await removeLink(link.id);
      load();
    } catch (error) {
      toastError(message(error, 'Could not remove the link'));
    }
  };

  if (created) {
    return (
      <Created
        title="Link ready"
        detail={created.detail}
        label="Link"
        url={created.url}
        note="Copy it now: Drift keeps only a fingerprint of the link, so it cannot show it again. You can always make a new one."
        onBack={() => setCreated(null)}
        backLabel="Back to links"
      />
    );
  }

  const active = links?.filter((link) => link.status === 'active').length ?? 0;
  // The quick share is the primary only while nothing else in the dialog is: not under More options (Create link is then), not while a password replacement asks for its password.
  const secondary = quiet || custom || replacing !== null;

  return (
    <div className="flex flex-col">
      <section aria-label="Existing links" className="flex flex-col gap-2 px-[22px] pb-4">
        <h3 className="pb-0.5 text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--ink-2)]">Active links · {active}</h3>
        {links === null ? <p className="text-sm text-[var(--ink-2)]">Loading…</p> : null}
        {links?.length === 0 ? <p className="text-sm text-[var(--ink-2)]">No links yet.</p> : null}
        <ul className="flex flex-col gap-2">
          {links?.map((link) => (
            <li key={link.id} data-testid="share-link-row" className="flex flex-col gap-2 rounded-2xl border border-[var(--line)] bg-[var(--paper)] p-3">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <span className="grid h-9 w-9 flex-none place-items-center rounded-full bg-[var(--paper-2)] text-[var(--ink-2)]">
                  <LineIcon name={link.allowDownload ? 'download' : 'quickview'} size={18} inherit className="gi-static" />
                </span>
                <div className="flex min-w-[12rem] flex-1 flex-col gap-0.5">
                  <span className="flex items-center gap-2 text-sm font-semibold text-[var(--ink)]">
                    {linkTitle(link)}
                    {link.status === 'active' ? null : <StatusChip status={link.status} />}
                  </span>
                  <span className="text-[12.5px] leading-5 text-[var(--ink-2)]">{linkTerms(link)}</span>
                </div>
                {link.status === 'active' || link.status === 'exhausted' ? (
                  <div className="ml-auto flex flex-none items-center">
                    {link.status === 'active' ? (
                      <button
                        type="button"
                        aria-label="Replace link"
                        title="Replace link"
                        disabled={busy}
                        onClick={() => (link.hasPassword ? setReplacing(replacing === link.id ? null : link.id) : void replace(link, ''))}
                        className={`${GHOST} flex items-center gap-1.5 text-[var(--ink)]`}
                      >
                        <LineIcon name="copylink" size={16} inherit className="gi-static" />
                        Replace
                      </button>
                    ) : null}
                    <button type="button" onClick={() => void revoke(link)} className={`${GHOST} text-[var(--coral-ink)]`}>
                      Revoke
                    </button>
                  </div>
                ) : (
                  <button type="button" onClick={() => void remove(link)} className={`${GHOST} text-[var(--ink-2)]`}>
                    Remove
                  </button>
                )}
              </div>
              {replacing === link.id ? (
                <form
                  aria-label="Replace link"
                  className="flex items-center gap-2"
                  onSubmit={(event) => {
                    event.preventDefault();
                    if (again) void replace(link, again);
                  }}
                >
                  <input
                    type="password"
                    aria-label="Password for the new link"
                    autoComplete="new-password"
                    autoFocus
                    value={again}
                    maxLength={72}
                    placeholder="Password again"
                    onChange={(event) => setAgain(event.target.value)}
                    className="h-9 min-w-0 flex-1 rounded-[10px] border border-[var(--line-2)] bg-[var(--paper)] px-3 text-[13.5px] text-[var(--ink)] outline-none placeholder:text-[var(--ink-3)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
                  />
                  <button type="submit" disabled={busy || !again} className="h-9 rounded-full bg-[var(--coral-strong)] px-4 text-sm font-semibold text-[var(--color-button-primary-text)] outline-none disabled:opacity-60 focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]">
                    Replace
                  </button>
                </form>
              ) : null}
            </li>
          ))}
        </ul>
        {active > 0 ? <p className="text-[12.5px] text-[var(--ink-2)]">A link cannot be copied again; Replace makes a new one with the same settings and revokes the old.</p> : null}
      </section>

      <section aria-label="Quick share" className="mx-3 mb-3 flex flex-col gap-2 rounded-[18px] border border-[var(--line)] bg-[var(--paper-2)] p-3.5">
        <div className="flex gap-2">
          <button type="button" disabled={busy} onClick={() => void quick('copy')} className={`${secondary ? QUIET : PRIMARY} flex-1`}>
            <LineIcon name="copylink" size={18} inherit className="gi-static" />
            {active > 0 ? 'Copy new link' : 'Copy link'}
          </button>
          {canShare() ? (
            <button type="button" disabled={busy} onClick={() => void quick('send')} className={`${secondary ? QUIET : PRIMARY} flex-1`}>
              <LineIcon name="shareout" size={18} inherit className="gi-static" />
              {active > 0 ? 'Send new link' : 'Send link'}
            </button>
          ) : null}
        </div>
        <p className="text-[12.5px] text-[var(--ink-2)]">{active > 0 ? 'Makes a new view-only link for 7 days; the links above stay as they are.' : quiet ? 'Public link: anyone with it can view, for 7 days.' : 'View only, for 7 days.'}</p>
        <button type="button" aria-expanded={custom} onClick={() => setCustom(!custom)} className={`${GHOST} self-start`}>
          {custom ? 'Fewer options' : 'More options'}
        </button>
      </section>

      {custom ? (
      <form onSubmit={(event) => void submit(event)} aria-label="New link" className="mx-3 mb-3 flex flex-col gap-2.5 rounded-[18px] border border-[var(--line)] bg-[var(--paper-2)] px-3.5 pb-3.5 pt-4">
        <span className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--ink-2)]">New link</span>
        <div className="flex items-center gap-3 text-[13.5px] text-[var(--ink)]">
          <span className="min-w-0 flex-1">People with the link can</span>
          <div className="w-[190px] flex-none">
            <Segment
              label="Access"
              value={download}
              choices={[
                { value: false, label: 'View' },
                { value: true, label: 'Download' },
              ]}
              onChange={setDownload}
            />
          </div>
        </div>
        <div className="flex flex-col">
          <OptionRow icon={<Lock className="h-[18px] w-[18px]" strokeWidth={1.7} aria-hidden="true" />} label="Password" onToggle={() => setUsePassword(!usePassword)}>
            <Switch label="Password" checked={usePassword} onChange={setUsePassword} />
          </OptionRow>
          {usePassword ? (
            <input
              type="password"
              aria-label="Link password"
              autoComplete="new-password"
              autoFocus
              value={password}
              maxLength={72}
              placeholder="Password for this link"
              onChange={(event) => setPassword(event.target.value)}
              className="mb-1 ml-7 h-9 rounded-[10px] border border-[var(--line-2)] bg-[var(--paper)] px-3 text-[13.5px] text-[var(--ink)] outline-none placeholder:text-[var(--ink-3)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
            />
          ) : null}
          <OptionRow icon={<LineIcon name="recent" size={18} inherit className="gi-static" />} label="Expires">
            <RowSelect label="Expires" value={hours} onChange={(value) => setHours(Number(value))}>
              {EXPIRY_CHOICES.map((choice) => (
                <RowOption key={choice.hours} value={choice.hours}>
                  {choice.label}
                </RowOption>
              ))}
            </RowSelect>
          </OptionRow>
          <OptionRow icon={<LineIcon name="download" size={18} inherit className="gi-static" />} label="Download limit" muted={!download}>
            {download ? (
              <input
                type="number"
                min={0}
                inputMode="numeric"
                aria-label="Download limit"
                placeholder="No limit"
                value={limit}
                onChange={(event) => setLimit(event.target.value)}
                className="h-8 w-28 rounded-[9px] border border-[var(--line-2)] bg-[var(--paper)] px-2.5 text-right text-[13px] text-[var(--ink)] outline-none placeholder:text-[var(--ink-3)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
              />
            ) : (
              <span className="text-[12.5px]">Only for download links</span>
            )}
          </OptionRow>
        </div>
        <div className="flex justify-end pt-1">
          <button
            type="submit"
            disabled={busy}
            className={`${quiet ? QUIET : PRIMARY} h-10`}
          >
            <LineIcon name="copylink" size={18} inherit className="gi-static" />
            Create link
          </button>
        </div>
      </form>
      ) : null}
    </div>
  );
}
