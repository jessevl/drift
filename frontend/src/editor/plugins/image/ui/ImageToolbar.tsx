/**
 * @file ImageToolbar.tsx
 * @description The toolbar that floats over an image block on hover and focus: fit, alt text, replace, alignment, download, "Save to drive" and, where the editor asks for it, delete. What each button changes is the editor's (callbacks), so both page editors draw the same bar.
 * Ported from planneer@a73f6b2:frontend/src/plugins/yoopta/image/ui/ImageBlockOptions.tsx
 *
 * Every button has an accessible name. "Save to drive" is offered for an uploaded image only, not for a linked one.
 * Used by: page-editor's image block.
 */
/* eslint-disable react-hooks/refs -- floating-ui's setFloating and setReference are callback refs; the rule reads the hook's refs object as a ref */
import { useState } from 'react';
import { flip, inline, offset, shift, useFloating } from '@floating-ui/react';
import { HardDriveUpload, Maximize, Maximize2, Minimize2, RefreshCw, Trash2, Type } from '@/items/icons/lucide';
import { toastError } from '@frameer/components';
import { cn } from '@frameer/lib/design-system';
import { AlignLeftIcon, AlignCenterIcon, AlignRightIcon, DownloadIcon } from '@frameer/components/common/Icons';
import { IMAGE_TYPES, assetSha } from '@/editor/assets';
import { resolveAssetUrl } from '@/sync/uploadQueue';
import { InputAltText } from './InputAltText';
import { Loader } from './Loader';
import type { ImageElementProps } from '../types';

const ALIGN_ICONS = {
  left: AlignLeftIcon,
  center: AlignCenterIcon,
  right: AlignRightIcon,
};
const ALIGNS = ['left', 'center', 'right'] as const;

export type ImageAlign = (typeof ALIGNS)[number];

type Props = {
  /** Names the replace field (one per block on the page). */
  blockId: string;
  props?: ImageElementProps;
  align: ImageAlign;
  onUpdate: (props: Partial<ImageElementProps>) => void;
  onAlign: (align: ImageAlign) => void;
  /** Puts another file in the image; rejects with the reason it could not. */
  onReplace: (file: File) => Promise<void>;
  onSaveToDrive: () => void;
  /** Removes the image block (editors without a block menu on the picture). */
  onDelete?: () => void;
  /** Shown without a hover (the image is selected; a touch screen cannot hover). */
  shown?: boolean;
};

/** The toolbar's icons: line drawings in the button's white. */
const ICON = { className: 'w-4 h-4', 'aria-hidden': true } as const;

export const ImageToolbar = ({ blockId, props: imageProps, align: currentAlign, onUpdate: update, onAlign, onReplace: replace, onSaveToDrive, onDelete, shown = false }: Props) => {
  const [isAltTextOpen, setIsAltTextOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [altText, setAltText] = useState(imageProps?.alt || '');

  const { refs, floatingStyles } = useFloating({
    placement: 'left',
    open: isAltTextOpen,
    onOpenChange: setIsAltTextOpen,
    middleware: [inline(), flip(), shift(), offset(10)],
  });

  const onSaveAltText = () => {
    if (!altText) return;
    update({ alt: altText });
    setIsAltTextOpen(false);
  };

  const onDeleteAltText = () => {
    setAltText('');
    update({ alt: '' });
    setIsAltTextOpen(false);
  };

  const onDownload = async () => {
    const src = imageProps?.src;
    if (!src) return;
    const sha = assetSha(src);
    const href = sha ? await resolveAssetUrl(sha) : src;
    if (!href) {
      toastError('The image is not available offline');
      return;
    }
    const link = document.createElement('a');
    link.href = href;
    link.download = imageProps?.name || imageProps?.alt || 'image';
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const AlignIcon = ALIGN_ICONS[currentAlign] || AlignCenterIcon;

  const onToggleAlign = () => onAlign(ALIGNS[(ALIGNS.indexOf(currentAlign) + 1) % ALIGNS.length] ?? 'center');

  const onReplace = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setLoading(true);
    try {
      await replace(file);
    } catch (error) {
      toastError(error instanceof Error ? error.message : 'The image could not be replaced');
    } finally {
      setLoading(false);
    }
  };

  const buttonClass = cn('flex items-center justify-center p-1.5 rounded', 'text-white/90 hover:text-white', 'hover:bg-white/20', 'transition-colors', '[@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:min-w-11');
  const activeClass = 'bg-white/20 text-white';

  return (
    <div
      className={cn(
        'absolute bottom-2 left-1/2 -translate-x-1/2 z-[90]',
        'flex items-center gap-0.5 px-1 py-0.5 rounded-lg',
        'bg-black/70 backdrop-blur-sm shadow-lg',
        shown ? 'opacity-100' : 'opacity-0 group-hover:opacity-100 focus-within:opacity-100',
        'transition-opacity duration-200',
        shown ? 'pointer-events-auto' : 'pointer-events-none group-hover:pointer-events-auto focus-within:pointer-events-auto',
      )}
      role="toolbar"
      aria-label="Image options"
      contentEditable={false}
      onMouseDown={(e) => e.preventDefault()}
    >
      <button type="button" className={cn(buttonClass, imageProps?.fit === 'contain' && activeClass)} onClick={() => update({ fit: 'contain' })} aria-label="Fit image" aria-pressed={imageProps?.fit === 'contain'}>
        <Minimize2 {...ICON} />
      </button>
      <button type="button" className={cn(buttonClass, imageProps?.fit === 'fill' && activeClass)} onClick={() => update({ fit: 'fill' })} aria-label="Stretch image" aria-pressed={imageProps?.fit === 'fill'}>
        <Maximize2 {...ICON} />
      </button>
      <button type="button" className={cn(buttonClass, imageProps?.fit === 'cover' && activeClass)} onClick={() => update({ fit: 'cover' })} aria-label="Cover the frame" aria-pressed={imageProps?.fit === 'cover'}>
        <Maximize {...ICON} />
      </button>

      <div className="w-px h-4 bg-white/30 mx-0.5" />

      <button type="button" className={cn(buttonClass, isAltTextOpen && activeClass)} ref={refs.setReference} onClick={() => setIsAltTextOpen(!isAltTextOpen)} aria-label="Alt text" aria-expanded={isAltTextOpen}>
        <Type {...ICON} />
      </button>

      {isAltTextOpen && <InputAltText value={altText} onChange={setAltText} floatingStyles={floatingStyles} onClose={() => setIsAltTextOpen(false)} refs={refs} onDelete={onDeleteAltText} onSave={onSaveAltText} />}

      <label htmlFor={`image-replace-uploader-${blockId}`} className={cn(buttonClass, 'cursor-pointer', loading && 'opacity-50 cursor-wait')} title="Replace image">
        <input type="file" accept={IMAGE_TYPES.join(',')} multiple={false} id={`image-replace-uploader-${blockId}`} className="absolute hidden" aria-label="Replace image" onChange={(e) => void onReplace(e)} disabled={loading} />
        {loading ? (
          <Loader size={16} />
        ) : (
          <RefreshCw {...ICON} />
        )}
      </label>

      <div className="w-px h-4 bg-white/30 mx-0.5" />

      <button type="button" className={buttonClass} onClick={onToggleAlign} aria-label={`Alignment: ${currentAlign}`}>
        <AlignIcon className="w-4 h-4" />
      </button>

      <button type="button" className={buttonClass} onClick={() => void onDownload()} aria-label="Download image">
        <DownloadIcon className="w-4 h-4" />
      </button>

      {assetSha(imageProps?.src) ? (
        <button
          type="button"
          className={buttonClass}
          onClick={onSaveToDrive}
          aria-label="Save to drive"
          title="Save to drive"
        >
          <HardDriveUpload className="w-4 h-4" aria-hidden="true" />
        </button>
      ) : null}

      {onDelete ? (
        <button type="button" className={buttonClass} onClick={onDelete} aria-label="Delete image" title="Delete image">
          <Trash2 className="w-4 h-4" aria-hidden="true" />
        </button>
      ) : null}
    </div>
  );
};
