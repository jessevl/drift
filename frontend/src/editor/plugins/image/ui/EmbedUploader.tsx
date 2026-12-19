/**
 * @file EmbedUploader.tsx
 * @description URL-based image embed component: hands the pasted link to the editor's `onUrl`. Editor-neutral.
 * Custom styling for Drift with dark mode support
 * Ported from planneer@a73f6b2:frontend/src/plugins/yoopta/image/ui/EmbedUploader.tsx
 */
import type { ChangeEvent } from 'react';
import { useState } from 'react';
import { cn } from '@frameer/lib/design-system';

type Props = {
  onUrl: (url: string) => void;
};

export const EmbedUploader = ({ onUrl }: Props) => {
  const [value, setValue] = useState('');

  const onChange = (e: ChangeEvent<HTMLInputElement>) => setValue(e.target.value);

  const embed = () => {
    if (value.length === 0) return;
    onUrl(value);
  };

  const isEmpty = value.length === 0;

  return (
    <div className="w-full space-y-3">
      <input
        type="text"
        placeholder="Paste image link..."
        value={value}
        onChange={onChange}
        className={cn(
          'w-full h-9 px-3 text-sm rounded-lg',
          'bg-[var(--color-surface-secondary)]',
          'text-[var(--color-text-primary)]',
          'border border-[var(--color-border-primary)]',
          'placeholder:text-[var(--color-text-tertiary)]',
          'focus:outline-none focus:ring-2 focus:ring-[var(--color-accent-primary)]/30'
        )}
      />
      <button
        type="button"
        disabled={isEmpty}
        onClick={embed}
        className={cn(
          'w-full h-9 rounded-lg text-sm font-medium',
          'bg-[var(--color-accent-primary)] text-white',
          'hover:bg-[var(--color-accent-emphasis)]',
          'disabled:opacity-50 disabled:cursor-not-allowed',
          'transition-colors'
        )}
      >
        Embed image
      </button>
    </div>
  );
};
