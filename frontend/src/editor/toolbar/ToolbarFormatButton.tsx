/**
 * @file ToolbarFormatButton.tsx
 * @description Shared format button for glass-style text formatting toolbars.
 * @app SHARED - Used by page-editor's format bar (desktop) and PhoneFormatBar
 *
 * Features:
 * - Consistent rounded-lg shape with hover/active states
 * - Lucide icon support with uniform sizing
 * - Touch-safe handlers (preventDefault to avoid stealing editor focus)
 * - Active state matches accent color treatment
 *
 * Used by:
 * - the desktop format bar over selected text
 * - FloatingActionBar (mobile editor toolbar)
 * Ported from planneer@a73f6b2:frontend/src/components/ui/ToolbarFormatButton.tsx
 */
import React from 'react';
import { cn } from '@frameer/lib/design-system';

export interface ToolbarFormatButtonProps {
  /** Accessible label */
  label: string;
  /** Whether this format is currently active on the selection */
  isActive?: boolean;
  /** Click/tap handler */
  onClick: () => void;
  /** Icon or label content */
  children: React.ReactNode;
  /** Additional classes */
  className?: string;
  /** Off, with `title` saying why. */
  disabled?: boolean;
  title?: string;
}

/**
 * Shared format button used across all glass-toolbar instances.
 * Styled to match the Excalidraw toolbar button aesthetic.
 */
const ToolbarFormatButton: React.FC<ToolbarFormatButtonProps> = React.memo(({
  label,
  isActive = false,
  onClick,
  children,
  className,
  disabled = false,
  title,
}) => {
  const handlePress = (e: React.SyntheticEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (!disabled) onClick();
  };

  return (
    <button
      type="button"
      aria-label={label}
      aria-pressed={isActive}
      disabled={disabled}
      title={title}
      onMouseDown={handlePress}
      onTouchEnd={handlePress}
      className={cn(
        'flex items-center justify-center w-8 h-8 rounded-full',
        'transition-all duration-150 ease-out',
        'active:scale-95 disabled:opacity-40 disabled:active:scale-100',
        isActive
          ? 'bg-[var(--color-accent-primary)] text-white shadow-sm'
          : 'text-[var(--color-text-secondary)] hover:bg-[var(--color-accent-muted)] hover:text-[var(--color-text-primary)]',
        className,
      )}
    >
      {children}
    </button>
  );
});

ToolbarFormatButton.displayName = 'ToolbarFormatButton';

export { ToolbarFormatButton };