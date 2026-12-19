/**
 * @file legacy.ts
 * @description Stored blocks this editor opens as other blocks, so no content is lost and nothing is written until the person edits
 * the page (the save then stores the new shape; a page only looked at keeps its stored one):
 * - a Tabs block becomes one Toggle per tab, the tab's title as its text and
 *   the tab's lines as paragraphs inside it, in the tabs' order;
 * - a Pdf block becomes an embed holding the same inline file (setup/content legacyPdfAsEmbed).
 * Pure; the new blocks' ids come from the old ones, so a page opened twice (or a document from another device) gives the same ids.
 * Used by: adapter (blockMapToSlate), legacy.test.
 */
import { legacyPdfAsEmbed } from '@/editor/setup/content';

/** A stored block as the adapter reads it. */
export interface LegacyBlock {
  id?: unknown;
  type: string;
  meta: { order: number; depth?: unknown } & Record<string, unknown>;
  value: unknown[];
  [key: string]: unknown;
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const childrenOf = (v: unknown): unknown[] => (isRecord(v) && Array.isArray(v.children) ? v.children : []);
const isText = (v: unknown): v is { text: string } & Record<string, unknown> => isRecord(v) && typeof v.text === 'string' && !('children' in v);

/** The plain text of stored nodes. */
function textOf(nodes: readonly unknown[]): string {
  return nodes.map((node) => (isText(node) ? node.text : textOf(childrenOf(node)))).join('');
}

/** Inline content split into lines at its line breaks; a leaf keeps its marks in each piece, an inline element stays whole. */
export function splitLines(nodes: readonly unknown[]): unknown[][] {
  const lines: unknown[][] = [[]];
  for (const node of nodes) {
    if (!isText(node)) {
      lines[lines.length - 1]?.push(node);
      continue;
    }
    node.text.split('\n').forEach((piece, i) => {
      if (i > 0) lines.push([]);
      if (piece !== '') lines[lines.length - 1]?.push({ ...node, text: piece });
    });
  }
  return lines.map((line) => (line.length === 0 ? [{ text: '' }] : line));
}

function block(id: string, type: string, element: string, children: unknown[], order: number, depth: number): LegacyBlock {
  return { id, type, meta: { order, depth }, value: [{ id: `${id}-e`, type: element, children, props: { nodeType: 'block' } }] };
}

/** A Tabs block as toggles: one per tab (its title as the toggle's text), the tab's lines as paragraphs one level inside it. */
export function tabsToToggles(tabs: LegacyBlock, key: string): LegacyBlock[] {
  const id = typeof tabs.id === 'string' && tabs.id !== '' ? tabs.id : key;
  const depth = typeof tabs.meta.depth === 'number' ? tabs.meta.depth : 0;
  const container = tabs.value.find((node) => isRecord(node) && node.type === 'tabs-container');
  const parts = childrenOf(container);
  const headings = parts.filter((node) => isRecord(node) && node.type === 'tabs-list').flatMap(childrenOf).filter((node) => isRecord(node) && node.type === 'tabs-item-heading');
  const contents = parts.filter((node) => isRecord(node) && node.type === 'tabs-item-content');
  const contentOf = (tabId: unknown) => contents.find((node) => isRecord(node) && isRecord(node.props) && node.props.referenceId === tabId);
  // A panel whose heading went missing still comes out, after the others.
  const orphans = contents.filter((content) => !headings.some((heading) => isRecord(heading) && isRecord(content) && isRecord(content.props) && content.props.referenceId === heading.id));
  const tabsList: Array<{ title: unknown[]; body: unknown }> = [...headings.map((heading) => ({ title: childrenOf(heading), body: contentOf(isRecord(heading) ? heading.id : undefined) })), ...orphans.map((body) => ({ title: [] as unknown[], body }))];
  const out: LegacyBlock[] = [];
  tabsList.forEach(({ title, body }, i) => {
    const toggleId = `${id}-tab${i}`;
    const shown = textOf(title).trim() === '' ? [{ text: `Tab ${i + 1}` }] : title;
    out.push(block(toggleId, 'Toggle', 'toggle', shown, tabs.meta.order, depth));
    const lines = textOf(childrenOf(body)).trim() === '' ? [] : splitLines(childrenOf(body));
    lines.forEach((line, j) => out.push(block(`${toggleId}-${j}`, 'Paragraph', 'paragraph', line, tabs.meta.order, depth + 1)));
  });
  return out;
}

/** The blocks in page order, with each legacy block as the blocks this editor opens it as (keys are the new blocks' ids). */
export function upgradeLegacyBlocks<T extends { key: string; block: LegacyBlock }>(blocks: readonly T[]): Array<{ key: string; block: LegacyBlock }> {
  return blocks.flatMap(({ key, block: stored }) => {
    if (stored.type === 'Tabs') return tabsToToggles(stored, key).map((made) => ({ key: String(made.id), block: made }));
    // The PDF rule takes the typed stored block; the adapter's blocks keep their value unknown.
    if (stored.type === 'Pdf') return [{ key, block: legacyPdfAsEmbed(stored as unknown as Parameters<typeof legacyPdfAsEmbed>[0]) as unknown as LegacyBlock }];
    return [{ key, block: stored }];
  });
}
