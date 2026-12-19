/**
 * @file ImagePickButtons.tsx
 * @description The empty image block's two buttons: one press (or tap) on "Add an image" opens the file picker at once, and "Image link" beside it opens the dialog on its link tab (an image from the web). While the picked file is stored the first button says "Uploading…". 44 px to hit on touch screens.
 * Ported from planneer@a73f6b2:frontend/src/plugins/yoopta/image/ui/Placeholder.tsx
 * Used by: page-editor's image block.
 */
import { useRef, useState } from 'react';
import { cn } from '@frameer/lib/design-system';
import { ImageIcon } from '@frameer/components/common/Icons';
import { IMAGE_TYPES } from '@/editor/assets';
import { ImageUploader } from './ImageUploader';
import { Loader } from './Loader';

type Props = {
  /** A picked file is being stored. */
  loading: boolean;
  onFile: (file: File) => void;
  onUrl: (url: string) => void;
};

export const ImagePickButtons = ({ loading, onFile, onUrl }: Props) => {
  const [linkOpen, setLinkOpen] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);

  return (
    <>
      <input
        ref={fileInput}
        type="file"
        tabIndex={-1}
        aria-hidden="true"
        className="hidden"
        accept={IMAGE_TYPES.join(',')}
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = '';
          if (file) onFile(file);
        }}
      />
      <button
        type="button"
        // The picker opens inside the press itself: a browser opens a file picker only from a person's own click or tap.
        onClick={() => fileInput.current?.click()}
        disabled={loading}
        className={cn(
          'yoopta-plugin-card yoopta-plugin-card--dashed min-h-11 min-w-0 flex-1 flex items-center gap-2 p-3 rounded-lg cursor-pointer',
          'border border-dashed',
          'transition-colors group',
          loading && 'opacity-50 cursor-not-allowed'
        )}
      >
        <div
          className={cn(
            'w-10 h-10 rounded-lg flex items-center justify-center',
            'bg-[var(--color-surface-tertiary)]',
            'group-hover:bg-[var(--color-surface-secondary)]',
            'transition-colors'
          )}
        >
          {loading ? <Loader size={20} /> : <ImageIcon className="w-5 h-5 text-[var(--color-text-secondary)]" />}
        </div>
        <span className="text-sm text-[var(--color-text-secondary)]">{loading ? 'Uploading…' : 'Add an image'}</span>
      </button>
      <button
        type="button"
        onClick={() => setLinkOpen(true)}
        disabled={loading}
        className="min-h-11 flex-none rounded-lg px-3 text-sm font-medium text-[var(--color-text-secondary)] hover:bg-[var(--color-surface-secondary)] hover:text-[var(--color-text-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] disabled:opacity-50"
      >
        Image link
      </button>
      {linkOpen && <ImageUploader initialTab="embed" onClose={() => setLinkOpen(false)} onFile={onFile} onUrl={onUrl} />}
    </>
  );
};
