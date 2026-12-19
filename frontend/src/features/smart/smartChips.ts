/**
 * @file smartChips.ts
 * @description A smart folder's rules as short chips for a card on the overview ("PDF", "Tagged invoice", "In Scans"): the kinds it shows, each top-level rule in words, then the scope. Longer lists end in a "+N" chip.
 * Why apart from sentence.ts: that file mirrors the server's sentence and is tested against shared fixtures; chips exist only in the UI.
 * Used by: the smart folders overview.
 */
import { isGroup, type SmartDoc } from '@/items/smartDoc';
import { groupPhrase, rulePhrase, type SentenceNames } from './sentence';

const SHOW_NOUNS = { file: 'Files', page: 'Pages', board: 'Boards', photo: 'Photos', folder: 'Folders', row: 'Records' } as const;

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

export function smartChips(doc: SmartDoc, names: SentenceNames = {}, limit = 4): string[] {
  const chips: string[] = doc.show.map((kind) => SHOW_NOUNS[kind]);
  for (const node of doc.root.rules) {
    const phrase = isGroup(node) ? groupPhrase(node, names, false) : rulePhrase(node, names);
    if (phrase !== '') chips.push(capital(phrase));
  }
  if (doc.scope.kind === 'folder') {
    const folder = names.folder?.(doc.scope.folder) ?? 'a folder';
    chips.push(`${doc.scope.subtree ? 'In' : 'Directly in'} ${folder}`);
  }
  if (chips.length === 0) return ['Everything'];
  return chips.length > limit ? [...chips.slice(0, limit - 1), `+${chips.length - limit + 1}`] : chips;
}
