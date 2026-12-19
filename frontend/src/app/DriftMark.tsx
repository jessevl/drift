/**
 * @file DriftMark.tsx
 * @description The Drift mark: the D card with its three lines (Frameer's suiteMark). Large (sign-in, share frame) it is the glass card with its sheets trailing off to the left; in the rail (`inverted`, kept as the name of the small variant) it is the flat white card with a coral edge. Inside a link or button that is hovered or focused the lines slide; with `syncing` they slide on their own (rules in Frameer's styles/suite-mark.css, switched off by reduced motion).
 * Used by: the rail, the sign-in screen and the share frame.
 */
import { useId, useMemo } from 'react';
import { suiteMarkSvg } from '../../frameer/src/icons/suiteMark';

export function DriftMark({ size, variant = 'glass', syncing = false }: { size: number; variant?: 'glass' | 'inverted'; syncing?: boolean }) {
  const prefix = `dm${useId().replace(/[^a-zA-Z0-9]/g, '')}`;
  const svg = useMemo(() => suiteMarkSvg('drift', variant === 'inverted' ? 'paper' : 'full', prefix, { size }), [variant, prefix, size]);
  return <span className="drift-mark" data-syncing={syncing ? 'true' : undefined} style={{ width: size, height: size }} dangerouslySetInnerHTML={{ __html: svg }} />;
}
