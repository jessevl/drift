/**
 * @file SignInArt.tsx
 * @description The right half of the sign-in screen, on Frameer's AuthArt: a soft coral field with the large Drift mark in a coral square (AuthMarkTile, its lines sliding on their own) and a few outline tiles floating behind it. Decorative only, so it is hidden from assistive tech and from narrow screens.
 * Used by: DriftAuthShell.
 */
import { AuthArt, type AuthTile } from '@frameer/shell/AuthShell';
import { AuthMarkTile } from '@frameer/shell/AuthParts';

const TILES: readonly AuthTile[] = [
  { hue: 'orange', x: '8%', y: '16%', size: 84, rotate: -8, delay: 0 },
  { hue: 'green', x: '70%', y: '12%', size: 70, rotate: 10, delay: 1.2 },
  { hue: 'purple', x: '74%', y: '60%', size: 92, rotate: -6, delay: 2.1 },
  { hue: 'red', x: '6%', y: '64%', size: 66, rotate: 12, delay: 0.6 },
  { hue: 'gray', x: '36%', y: '80%', size: 58, rotate: -4, delay: 1.8 },
  { hue: 'teal', x: '66%', y: '36%', size: 52, rotate: 6, delay: 2.8 },
];

export function SignInArt() {
  return (
    <AuthArt tiles={TILES} caption="Files, pages, tasks and boards. All of it yours.">
      <AuthMarkTile app="drift" />
    </AuthArt>
  );
}
