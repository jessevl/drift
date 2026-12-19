/**
 * @file image.tsx
 * @description The image block (`Image` / `image`, a void block, with the props `src` (`asset:<sha>` or an
 * http(s) link), `alt`, `srcSet`, `bgColor`, `fit`, `sizes` (the size it is shown at), the natural `width` and `height`, `name`,
 * `size`; `meta.align` left, center or right, centre when absent).
 * An empty one shows "Add an image" (the file chooser in one press, "Uploading…" while the file is stored) and "Image link" (the
 * dialog on its link tab); a read-only page shows nothing for it. A picture is drawn by the shared ImageComponent (a frame that
 * says when it cannot load, with Retry; a click zooms it, Escape closes), at its stored width (scaled down with a narrow column, a
 * phone), aligned by `meta.align`, with a handle on each side to resize it (160 px to 896 × 1600, ratio kept; written when let go)
 * and the shared toolbar (fit, alt text, replace, alignment, download, Save to drive, delete) on hover, on focus, and while it is
 * selected. The slash entry opens the file chooser at once and puts the picture in an image block where the menu was.
 * Used by: blocks/index.
 */
/* eslint-disable react-refresh/only-export-components -- a block type module exports its definition, which holds its views (hot reload falls back to a full reload) */
import { useEffect, useState } from 'react';
import { Resizable } from 're-resizable';
import { cn } from '@frameer/lib/design-system';
import { isImageFile, useAssetUrl, variantForWidth } from '@/editor/assets';
import { MAX_IMAGE_DISPLAY } from '@/editor/plugins/image/imageProps';
import type { ImageElementProps } from '@/editor/plugins/image/types';
import { ImageComponent } from '@/editor/plugins/image/ui/ImageComponent';
import { ImagePickButtons } from '@/editor/plugins/image/ui/ImagePickButtons';
import { ImageToolbar, type ImageAlign } from '@/editor/plugins/image/ui/ImageToolbar';
import { Resizer } from '@/editor/plugins/image/ui/Resizer';
import { isBlockElement } from '../../types';
import type { SlashRunContext, VoidBlockDef, VoidRenderProps } from '../contract';
import { requestSaveImageToDrive } from '../convert';
import { pathOfBlock, removeBlock, setBlockMeta, setVoidProps, useVoidEditor, voidProps, voidValue } from '../voidBlock';
import { chooseImageFiles, insertImages, uploadIntoBlock, useImageUploading } from './imageUpload';

const DEFAULT_WIDTH = 650;
const toNumber = (value: unknown, fallback: number): number => (typeof value === 'number' ? value : parseInt(String(value ?? ''), 10) || fallback);

/** The stored alignment, centre when absent. */
function alignOf(meta: Record<string, unknown> | undefined): ImageAlign {
  const align = meta?.align;
  return align === 'left' || align === 'right' ? align : 'center';
}

/** The ratio of height to width: the stored natural size, else the measured one of a linked picture. */
function useAspect(url: string | null, width: unknown, height: unknown): number | undefined {
  const [measured, setMeasured] = useState<{ url: string; ratio: number } | null>(null);
  const known = typeof width === 'number' && typeof height === 'number' && width > 0 ? height / width : undefined;
  useEffect(() => {
    if (known || !url) return;
    let cancelled = false;
    const image = new window.Image();
    image.onload = () => {
      if (!cancelled && image.naturalWidth > 0) setMeasured({ url, ratio: image.naturalHeight / image.naturalWidth });
    };
    image.src = url;
    return () => {
      cancelled = true;
    };
  }, [known, url]);
  return known ?? (measured?.url === url ? measured.ratio : undefined);
}

function Picture({ block, selected }: VoidRenderProps) {
  const { editor, readOnly } = useVoidEditor();
  const props = voidProps(block) as ImageElementProps;
  // While a handle is dragged the width follows the pointer; the block is written when it is let go.
  const [dragWidth, setDragWidth] = useState<number | null>(null);
  const width = dragWidth ?? toNumber(props.sizes?.width, DEFAULT_WIDTH);
  const url = useAssetUrl(props.src, variantForWidth(width));
  const aspect = useAspect(url, props.width, props.height);
  const height = aspect ? Math.round(width * aspect) : toNumber(props.sizes?.height, 440);
  const align = alignOf(block.meta);
  const id = block.blockId;

  return (
    <div className="yoopta-image group relative mb-4 max-w-full" draggable={false} data-testid="image-block">
      <Resizable
        minWidth={160}
        maxWidth={MAX_IMAGE_DISPLAY.width}
        maxHeight={MAX_IMAGE_DISPLAY.height}
        size={{ width, height }}
        lockAspectRatio
        resizeRatio={2}
        enable={{ left: !readOnly, right: !readOnly }}
        handleStyles={{ left: { left: 0 }, right: { right: 0 } }}
        handleComponent={readOnly ? {} : { left: <Resizer position="left" />, right: <Resizer position="right" /> }}
        onResize={(_event, _direction, ref) => setDragWidth(ref.offsetWidth)}
        onResizeStop={(_event, _direction, ref) => {
          setDragWidth(null);
          setVoidProps(editor, id, { sizes: { width: ref.offsetWidth, height: ref.offsetHeight } });
        }}
        // Margins align it (flex would break the handles); a column narrower than the stored width (a phone) scales it, its height following.
        className={cn('my-0 !h-auto !max-w-full', align === 'left' ? 'mr-auto' : align === 'right' ? 'ml-auto' : 'mx-auto')}
      >
        <ImageComponent src={url ?? undefined} alt={props.alt} srcSet={props.srcSet} fit={props.fit} bgColor={props.bgColor} width={width} height={height} showAlt={selected} />
        {!readOnly && (
          <ImageToolbar
            blockId={id}
            props={props}
            align={align}
            shown={selected}
            onUpdate={(patch) => setVoidProps(editor, id, patch)}
            onAlign={(next) => setBlockMeta(editor, id, { align: next })}
            onReplace={(file) => uploadIntoBlock(editor, id, file, { fit: props.fit, bgColor: props.bgColor })}
            onSaveToDrive={() => props.src && requestSaveImageToDrive(editor, id, { src: props.src, name: props.name })}
            onDelete={() => removeBlock(editor, id)}
          />
        )}
      </Resizable>
    </div>
  );
}

function ImageView(props: VoidRenderProps) {
  const { editor, readOnly } = useVoidEditor();
  const uploading = useImageUploading(props.block.blockId);
  if (voidProps(props.block).src) return <Picture {...props} />;
  if (readOnly) return null;
  const id = props.block.blockId;
  return (
    <div className="relative mb-3 flex w-full items-stretch gap-2" data-testid="image-placeholder">
      <ImagePickButtons loading={uploading} onFile={(file) => void uploadIntoBlock(editor, id, file)} onUrl={(src) => setVoidProps(editor, id, { src })} />
    </div>
  );
}

/** The slash entry: the file chooser opens in the same press, and the picture goes in an image block where the menu was. */
function run(ctx: SlashRunContext): void {
  ctx.insertDefault();
  // insertDefault turned the menu's empty line into the image block, or put one after it: the block is the image one at or after the path.
  const index = ctx.path[0] ?? 0;
  const at = [index, index + 1].find((i) => {
    const node = ctx.editor.children[i];
    return isBlockElement(node) && node.blockType === 'Image' && !voidProps(node).src;
  });
  const node = at === undefined ? undefined : ctx.editor.children[at];
  if (!isBlockElement(node)) return;
  // Opened in the same tap, with nothing awaited before it: Android Chrome opens a file chooser only inside the user's gesture.
  // The caret stays where insertDefault put it (the line under the block).
  chooseImageFiles(false, ([file]) => {
    if (file && pathOfBlock(ctx.editor, node.blockId)) void uploadIntoBlock(ctx.editor, node.blockId, file);
  });
}

export const image: VoidBlockDef = {
  kind: 'void',
  type: 'Image',
  element: 'image',
  // The props of a fresh image as Yoopta's image plugin writes them.
  emptyValue: () => voidValue('image', { src: null, alt: null, srcSet: null, bgColor: null, fit: 'contain', sizes: { width: 650, height: 500 } }),
  Render: ImageView,
  slash: { title: 'Image', description: 'Upload or embed an image', group: 'Media', icon: 'line:cover', aliases: ['img', 'picture', 'photo', 'upload'], run },
  // A pasted or dropped picture file: stored and put in under the caret's line (in place of an empty one), centred.
  files: { accepts: isImageFile, insert: ({ editor, path, files }) => insertImages(editor, files, path) },
};

