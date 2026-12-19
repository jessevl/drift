/**
 * @file ImageUploader.tsx
 * @description Modal for uploading/embedding images. Editor-neutral: the picked file and the pasted link go to the editor's callbacks, and the modal closes.
 * Uses standard Drift Modal component for consistent UI
 * Ported from planneer@a73f6b2:frontend/src/plugins/yoopta/image/ui/ImageUploader.tsx
 */
import { useState } from 'react';
import { Modal } from '@frameer/components/ui';
import { cn } from '@frameer/lib/design-system';
import { EmbedUploader } from './EmbedUploader';
import { FileUploader } from './FileUploader';

type Props = {
  onClose: () => void;
  /** An image file was picked (the editor stores and shows it). */
  onFile: (file: File) => void;
  /** An image link was pasted. */
  onUrl: (url: string) => void;
  /** The tab it opens on: the placeholder's "Image link" opens on the link. */
  initialTab?: 'upload' | 'embed';
};

type Tab = 'upload' | 'embed';

export const ImageUploader = ({ 
  onClose,
  onFile,
  onUrl,
  initialTab = 'upload',
}: Props) => {
  const [activeTab, setActiveTab] = useState<Tab>(initialTab);

  const isUploader = activeTab === 'upload';
  const isEmbed = activeTab === 'embed';

  return (
    <Modal
      isOpen={true}
      onClose={onClose}
      title="Add Image"
      size="sm"
      zIndex={250}
    >
      {/* Tab Header */}
      <div
        className={cn(
          'flex w-full h-10 -mt-2 mb-4',
          'border-b border-[var(--color-border-secondary)]'
        )}
      >
        <button
          type="button"
          onClick={() => setActiveTab('upload')}
          className={cn(
            'px-3 h-full text-sm font-medium transition-colors',
            'border-b-2 -mb-px',
            isUploader
              ? 'text-[var(--color-accent-primary)] border-[var(--color-accent-primary)]'
              : 'text-[var(--color-text-secondary)] border-transparent hover:text-[var(--color-text-primary)]'
          )}
        >
          Upload
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('embed')}
          className={cn(
            'px-3 h-full text-sm font-medium transition-colors',
            'border-b-2 -mb-px',
            isEmbed
              ? 'text-[var(--color-accent-primary)] border-[var(--color-accent-primary)]'
              : 'text-[var(--color-text-secondary)] border-transparent hover:text-[var(--color-text-primary)]'
          )}
        >
          Image link
        </button>
      </div>

      {/* Tab Content */}
      <div>
        {isEmbed && (
          <EmbedUploader
            onUrl={(url) => {
              onClose();
              onUrl(url);
            }}
          />
        )}
        {isUploader && (
          <FileUploader
            onFile={(file) => {
              onClose();
              onFile(file);
            }}
          />
        )}
      </div>
    </Modal>
  );
};
