/**
 * @file Loader.tsx
 * @description The image block's spinner: Drift's line drawing `loader` (Frameer's set), turning, beside optional children.
 * Ported from planneer@a73f6b2:frontend/src/plugins/yoopta/image/ui/Loader.tsx
 * Used by: the image block's placeholder and options bar.
 */
import type { ReactNode } from 'react';
import { cn } from '@frameer/lib/design-system';
import { Loader2 } from '@/items/icons/lucide';

type Props = {
  className?: string;
  children?: ReactNode;
  size?: number;
};

export const Loader = ({ className, size = 24, children }: Props) => (
  <div className={cn('inline-flex items-center', className)}>
    {children}
    <Loader2 size={size} className="h-4 w-4 animate-spin" aria-hidden="true" />
  </div>
);
