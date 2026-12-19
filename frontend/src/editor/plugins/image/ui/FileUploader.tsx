/**
 * @file FileUploader.tsx
 * @description File upload component for images: hands the picked file to the editor's `onFile` (which puts it in the upload queue; the block shows it at once and the upload happens in the background, online or not). Editor-neutral.
 * Custom styling for Drift with dark mode support
 * Ported from planneer@a73f6b2:frontend/src/plugins/yoopta/image/ui/FileUploader.tsx
 */
import { cn } from '@frameer/lib/design-system';
import { IMAGE_TYPES } from '@/editor/assets';

type Props = {
  onFile: (file: File) => void;
};

export const FileUploader = ({ onFile }: Props) => {
  const onChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) onFile(file);
  };

  return (
    <div className={cn('w-full h-9 rounded-lg cursor-pointer', 'border border-dashed border-[var(--color-border-secondary)]', 'hover:border-[var(--color-border-primary)]', 'transition-colors')}>
      <label htmlFor="image-uploader" className={cn('flex items-center justify-center w-full h-full', 'text-sm font-medium cursor-pointer', 'text-[var(--color-text-secondary)]')}>
        <input type="file" id="image-uploader" className="absolute invisible" accept={IMAGE_TYPES.join(',')} onChange={onChange} multiple={false} />
        Upload image
      </label>
    </div>
  );
};
