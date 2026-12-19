/**
 * @file ImageComponent.tsx
 * @description Image display component with zoom functionality. The zoom layer is floating-ui's.
 * Custom styling for Drift with dark mode support
 * Ported from planneer@a73f6b2:frontend/src/plugins/yoopta/image/ui/ImageComponent.tsx
 */
import type { CSSProperties } from 'react';
import { Fragment, useEffect, useState } from 'react';
import { FloatingOverlay, FloatingPortal } from '@floating-ui/react';
import type { RenderElementProps } from 'slate-react';
import { cn } from '@frameer/lib/design-system';
import { ImageIcon, RotateCw } from '@/items/icons/lucide';
import type { ImageElementProps } from '../types';

type ImageComponentProps = Omit<ImageElementProps, 'sizes'> & {
  width: number | string;
  height: number | string;
  layout?: 'fill' | 'responsive' | 'intrinsic' | 'fixed';
  /** Shows the ALT badge (the image is selected). */
  showAlt?: boolean;
} & Partial<Pick<RenderElementProps, 'attributes' | 'children'>>;

const ZOOM_STYLES: CSSProperties = {
  position: 'fixed',
  left: '50%',
  top: '50%',
  transform: 'translate(-50%, -50%)',
  width: '100%',
  height: '100%',
  zIndex: 999,
  maxWidth: '90vw',
  maxHeight: '90vh',
  cursor: 'zoom-out',
};

/** The host of an address, for the placeholder; empty for a relative or odd one. */
function hostOf(src: string): string {
  try {
    return new URL(src).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
}

export const ImageComponent = ({
  width,
  height,
  src,
  alt,
  fit,
  bgColor,
  attributes,
  children,
  layout = 'intrinsic',
  showAlt = false,
}: ImageComponentProps) => {
  const [isZoomed, setIsZoomed] = useState(false);
  // A picture whose address cannot be loaded (a pasted web image, a deleted file) shows a placeholder with the host and Retry, not the browser's broken-image glyph.
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isZoomed) {
        setIsZoomed(false);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isZoomed]);

  // Map fit values to CSS object-fit
  const objectFit = fit === 'contain' ? 'contain' : fit === 'cover' ? 'cover' : 'fill';
  
  let style: CSSProperties = {
    objectFit,
    backgroundColor: bgColor || 'transparent',
    cursor: 'zoom-in',
  };

  const isResponsive = layout === 'responsive';

  if (isResponsive) {
    style.width = '100%';
    style.height = 'auto';
  } else if (['fixed', 'fill', 'intrinsic'].includes(layout)) {
    style.width = '100%';
    style.height = 'auto';
    style.maxHeight = '100%';
  }

  if (isZoomed) {
    style = { ...style, ...ZOOM_STYLES };
  }

  const handleImageClick = () => {
    setIsZoomed((prev) => !prev);
  };

  return (
    <div
      className={cn(
        'yoopta-plugin-card relative rounded-md overflow-hidden border transition-colors inline-block',
        isZoomed && 'z-[1000]'
      )}
      data-layout={layout}
      {...attributes}
    >
      {src && failed && (
        <div role="img" aria-label={`Image could not load${hostOf(src) ? `: ${hostOf(src)}` : ''}`} contentEditable={false} data-testid="image-failed" className="flex min-h-24 w-full flex-col items-center justify-center gap-1 bg-[var(--paper-2)] px-4 py-5 text-center">
          <ImageIcon size={22} className="text-[var(--ink-3)]" aria-hidden="true" />
          <p className="text-sm font-medium text-[var(--ink-2)]">Image could not load</p>
          {hostOf(src) && <p className="max-w-full truncate text-xs text-[var(--ink-3)]">{hostOf(src)}</p>}
          <button
            type="button"
            onClick={() => {
              setFailed(false);
              setAttempt((n) => n + 1);
            }}
            className="mt-1 inline-flex h-7 items-center gap-1.5 rounded-full border border-[var(--line-2)] px-3 text-xs font-medium text-[var(--ink)] outline-none hover:bg-[var(--hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
          >
            <RotateCw size={12} aria-hidden="true" />
            Retry
          </button>
        </div>
      )}
      {src && !failed && (
        <img
          key={attempt}
          onError={() => setFailed(true)}
          src={src}
          width={width}
          height={height}
          alt={alt || ''}
          decoding="async"
          loading="eager"
          style={style}
          onClick={handleImageClick}
          className="rounded-[inherit]"
        />
      )}
      {children}
      {/* The ALT badge says an image has a description; it shows while the image is selected, not on every picture. */}
      {alt && showAlt && (
        <div
          className={cn(
            'absolute bottom-2 left-2 px-1.5 py-0.5 rounded text-xs font-medium',
            'bg-black/70 text-white',
            'border border-transparent'
          )}
          title={alt}
        >
          ALT
        </div>
      )}
      {isZoomed && (
        <FloatingPortal id="image-zoom">
          <FloatingOverlay
            onClick={(event) => {
              event.stopPropagation();
              handleImageClick();
            }}
            onMouseDown={(event) => event.stopPropagation()}
            lockScroll
            className="bg-[var(--color-surface-overlay)]"
          >
            <Fragment />
          </FloatingOverlay>
        </FloatingPortal>
      )}
    </div>
  );
};
