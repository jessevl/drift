/**
 * @file MediaUploaderModal.tsx
 * @description The modal behind the bookmark block's placeholder: paste a link. Files are not handled here; the page's embed block uploads files into the drive.
 * Uses the standard Drift Modal component for consistent UI.
 * Ported from planneer@a73f6b2:frontend/src/plugins/yoopta/shared/MediaUploaderModal.tsx
 *
 * Used by: MediaPlaceholder.
 */
import { useEffect, useRef, useState } from 'react';
import { Modal } from '@frameer/components/ui';

export type MediaType = 'bookmark';

/** What the modal hands back: the link. */
export type MediaUploaderResult = { kind: 'link'; url: string };

interface MediaUploaderModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSelect: (result: MediaUploaderResult) => void;
}

export function MediaUploaderModal({ isOpen, onClose, onSelect }: MediaUploaderModalProps) {
  const [inputUrl, setInputUrl] = useState('');
  const urlInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!isOpen) return;
    const timer = setTimeout(() => urlInputRef.current?.focus(), 100);
    return () => clearTimeout(timer);
  }, [isOpen]);

  const handleUrlSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    let url = inputUrl.trim();
    if (!url) return;
    if (!/^https?:\/\//i.test(url)) url = 'https://' + url;
    onSelect({ kind: 'link', url });
    onClose();
  };

  return (
    <Modal isOpen={isOpen} onClose={onClose} title="Add Link" size="sm" zIndex={250}>
      <form onSubmit={handleUrlSubmit} className="space-y-3">
        <input
          ref={urlInputRef}
          type="text"
          aria-label="Paste a link..."
          value={inputUrl}
          onChange={(e) => setInputUrl(e.target.value)}
          placeholder="Paste a link..."
          className="w-full px-3 py-2.5 text-sm rounded-lg bg-[var(--paper-2)] text-[var(--ink)] border border-[var(--line-2)] placeholder:text-[var(--ink-3)] focus:outline-none focus:ring-2 focus:ring-[var(--focus-ring)]"
        />
        <button
          type="submit"
          disabled={!inputUrl.trim()}
          className="w-full px-4 py-2.5 text-sm font-medium rounded-lg bg-[var(--coral-strong)] text-white hover:brightness-110 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
        >
          Create bookmark
        </button>
      </form>
    </Modal>
  );
}
