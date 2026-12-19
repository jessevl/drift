/**
 * @file CoverPickerModal.tsx
 * @description The dialog that sets a page's cover: a wave palette, an image from this device, or a photo from Unsplash (the tab explains how to set Unsplash up when the server has no key). Images are stored as inline assets, so a cover works offline and uploads later.
 * Ported from planneer@a73f6b2:frontend/src/components/common/CoverPickerModal.tsx
 *
 * Setting an Unsplash cover downloads the photo through the server and stores its bytes as an asset, instead of asking the server to attach it.
 * Used by: PageBody.
 */
import { useRef, useState } from 'react';
import { Search } from '@/items/icons/lucide';
import { Modal, toastError } from '@frameer/components';
import { downloadUnsplashPhoto, searchUnsplash, type UnsplashPhoto } from '@/api/unsplashApi';
import { storeImage } from '@/editor/assets';
import { COVER_WAVES, type Cover } from '@/items/cover';
import { useConfigStore } from '@/stores/configStore';
import { Waves } from './CoverBand';

interface CoverPickerModalProps {
  current: Cover | null;
  onPick: (cover: Cover | null) => void;
  onClose: () => void;
}

type Tab = 'waves' | 'image' | 'unsplash';

export function CoverPickerModal({ current, onPick, onClose }: CoverPickerModalProps) {
  const hasUnsplash = useConfigStore((s) => s.config.features.includes('unsplash'));
  const [tab, setTab] = useState<Tab>('waves');
  const [busy, setBusy] = useState(false);
  const [query, setQuery] = useState('');
  const [photos, setPhotos] = useState<UnsplashPhoto[]>([]);
  const fileRef = useRef<HTMLInputElement>(null);

  const pick = (cover: Cover | null) => {
    onPick(cover);
    onClose();
  };

  const pickFile = async (file: File, attribution?: string) => {
    setBusy(true);
    try {
      const stored = await storeImage(file);
      pick({ kind: 'image', src: stored.src, ...(attribution ? { attribution } : {}) });
    } catch (error) {
      toastError(error instanceof Error ? error.message : 'The image could not be added');
      setBusy(false);
    }
  };

  const search = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!query.trim()) return;
    setBusy(true);
    try {
      setPhotos(await searchUnsplash(query.trim()));
    } catch (error) {
      toastError(error instanceof Error ? error.message : 'Unsplash could not be reached');
    } finally {
      setBusy(false);
    }
  };

  const pickPhoto = async (photo: UnsplashPhoto) => {
    setBusy(true);
    try {
      await pickFile(await downloadUnsplashPhoto(photo), `Photo by ${photo.user.name} on Unsplash`);
    } catch (error) {
      toastError(error instanceof Error ? error.message : 'The photo could not be downloaded');
      setBusy(false);
    }
  };

  const tabs: Array<{ id: Tab; label: string }> = [{ id: 'waves', label: 'Waves' }, { id: 'image', label: 'Upload' }, { id: 'unsplash', label: 'Unsplash' }];

  return (
    <Modal isOpen onClose={onClose} title="Page cover" size="md" mobileFullScreen={false}>
      <div className="flex flex-col gap-4">
        <div role="tablist" aria-label="Cover source" className="flex gap-1.5">
          {tabs.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={tab === t.id}
              onClick={() => setTab(t.id)}
              className={`h-9 rounded-[var(--radius-tab)] border px-3 text-sm font-medium ${tab === t.id ? 'border-[var(--line-2)] bg-[var(--active)] text-[var(--ink)]' : 'border-[var(--line)] text-[var(--ink-2)] hover:bg-[var(--hover)]'}`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {tab === 'waves' && (
          <ul className="grid grid-cols-3 gap-2">
            {COVER_WAVES.map((w) => (
              <li key={w.id}>
                <button
                  type="button"
                  aria-label={w.label}
                  aria-pressed={current?.kind === 'waves' && current.value === w.id}
                  onClick={() => pick({ kind: 'waves', value: w.id })}
                  className="relative h-16 w-full overflow-hidden rounded-[var(--radius-thumb)] border border-[var(--line-2)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] aria-pressed:shadow-[inset_0_0_0_2px_var(--coral-line)]"
                >
                  <Waves palette={w} />
                </button>
              </li>
            ))}
          </ul>
        )}

        {tab === 'image' && (
          <div className="flex flex-col items-start gap-2">
            <input ref={fileRef} type="file" accept="image/jpeg,image/png,image/gif,image/webp" className="sr-only" aria-label="Choose an image" onChange={(e) => { const f = e.target.files?.[0]; if (f) void pickFile(f); }} />
            <button type="button" disabled={busy} onClick={() => fileRef.current?.click()} className="h-10 rounded-full bg-[var(--coral-strong)] px-4 text-sm font-medium text-white disabled:opacity-50">
              Choose an image
            </button>
            <p className="text-sm text-[var(--ink-2)]">JPG, PNG, GIF or WebP. It is saved with the page and uploads when you are online.</p>
          </div>
        )}

        {tab === 'unsplash' && !hasUnsplash && (
          <div className="flex flex-col items-start gap-2" data-testid="unsplash-setup">
            <h3 className="text-sm font-semibold text-[var(--ink)]">Set up Unsplash</h3>
            <p className="text-sm text-[var(--ink-2)]">
              Photo covers need an Unsplash access key. Create a free app on the{' '}
              <a href="https://unsplash.com/developers" target="_blank" rel="noreferrer" className="text-[var(--coral-ink)] underline">
                Unsplash developer page
              </a>
              , then set <code className="font-mono text-[var(--ink)]">DRIFT_UNSPLASH_ACCESS_KEY</code> to its access key in the server's environment and restart Drift. See docs/api/unsplash.md.
            </p>
          </div>
        )}

        {tab === 'unsplash' && hasUnsplash && (
          <div className="flex flex-col gap-3">
            <form onSubmit={(e) => void search(e)} className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--ink-3)]" aria-hidden="true" />
              <input aria-label="Search Unsplash" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search photos" className="h-10 w-full rounded-[var(--radius-tab)] border border-[var(--line-2)] bg-[var(--paper)] pl-9 pr-3 text-sm text-[var(--ink)] outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]" />
            </form>
            <ul className="grid max-h-[300px] grid-cols-3 gap-2 overflow-y-auto">
              {photos.map((photo) => (
                <li key={photo.id}>
                  <button type="button" disabled={busy} onClick={() => void pickPhoto(photo)} aria-label={photo.alt_description ?? photo.description ?? `Photo by ${photo.user.name}`} className="block h-20 w-full overflow-hidden rounded-[var(--radius-thumb)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] disabled:opacity-50">
                    <img src={photo.urls.small} alt="" className="h-full w-full object-cover" />
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}

        {current ? (
          <button type="button" onClick={() => pick(null)} className="self-start text-sm text-[var(--coral-ink)] hover:underline">
            Remove cover
          </button>
        ) : null}
      </div>
    </Modal>
  );
}
