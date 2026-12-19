/**
 * @file bundleGuard.ts
 * @description What "the public share page does not carry the editor or Excalidraw" forbids: the modules that belong to the app shell, the editor, the whiteboard or the sync engine. Frameer's `entryBundleGuard` (vite.config.ts) walks the chunks the public entry (share.html) loads with its first paint, that is its static imports only, and fails the build when one of them holds a module on this list. Lazy imports are not walked: the viewers the share page opens on demand are lazy chunks of their own, and the registry's lazy slots reach the editor through paths the visitor never takes.
 * Used by: vite.config.ts. The list is tested with Frameer's walk in bundleGuard.test.ts.
 */

/** Module paths a visitor's bundle must never contain. */
export const FORBIDDEN: readonly RegExp[] = [
  /[\\/]node_modules[\\/]slate(-react|-history|-dom)?[\\/]/,
  /[\\/]node_modules[\\/]@excalidraw[\\/]/,
  /[\\/]node_modules[\\/]pocketbase[\\/]/,
  /[\\/]node_modules[\\/]@tanstack[\\/]react-router[\\/]/,
  /[\\/]src[\\/](page-)?editor[\\/]/,
  /[\\/]src[\\/]sync[\\/]/,
  /[\\/]src[\\/]app[\\/](?!DriftMark)/,
  /[\\/]src[\\/]features[\\/]/,
  /[\\/]src[\\/]api[\\/]client/,
];
