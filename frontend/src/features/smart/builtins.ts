/**
 * @file builtins.ts
 * @description The built-in smart folders (they show items, not tasks) and the gallery templates, defined in code as documents: nothing is seeded, so there is nothing to sync, export or clutter. A built-in can be hidden (a per-device preference) or edited, which makes a real `.dsmart` copy in "Smart folders" and hides the built-in.
 * Used by: the sidebar section, the gallery, the built-in view and the palette.
 */
import { emptySmartDoc, type SmartDoc, type SmartRule, type SmartShowKind } from '@/items/smartDoc';

export interface SmartBuiltin {
  /** `builtin:big-and-forgotten`: the key the counts endpoint and the route use. */
  key: string;
  name: string;
  /** What the gallery card says under the name. */
  blurb: string;
  doc: SmartDoc;
}

export interface SmartTemplate {
  id: string;
  name: string;
  blurb: string;
  /** The chips on the card. */
  chips: string[];
  doc: SmartDoc;
}

export const BUILTIN_PREFIX = 'builtin:';

/** Where a built-in opens. */
export function builtinHref(key: string): string {
  return `/smart/${key.slice(BUILTIN_PREFIX.length)}`;
}

function make(show: SmartShowKind[], rules: SmartRule[], display: Partial<SmartDoc['display']> = {}, badge: SmartDoc['placement']['badge'] = 'quiet'): SmartDoc {
  const base = emptySmartDoc();
  return { ...base, show, root: { op: 'all', rules }, display: { ...base.display, ...display }, placement: { ...base.placement, badge } };
}

const MB = 1024 * 1024;

export const BUILTINS: readonly SmartBuiltin[] = [
  {
    key: `${BUILTIN_PREFIX}unsorted-uploads`,
    name: 'Unsorted uploads',
    blurb: 'Files at the top of Drive for more than two days',
    doc: make(['file'], [{ field: 'location', op: 'in', value: { folder: 'root', subtree: false } }, { field: 'created', op: 'older_than', value: { n: 2, unit: 'days' } }]),
  },
  {
    key: `${BUILTIN_PREFIX}big-and-forgotten`,
    name: 'Big and forgotten',
    blurb: 'Files over 100 MB you have not opened in 6 months',
    doc: {
      ...make(['file'], [{ field: 'size', op: 'greater_than', value: 100 * MB }]),
      root: {
        op: 'all',
        rules: [
          { field: 'size', op: 'greater_than', value: 100 * MB },
          {
            op: 'any',
            rules: [
              { field: 'opened', op: 'older_than', value: { n: 6, unit: 'months' } },
              { field: 'opened', op: 'never' },
            ],
          },
        ],
      },
      display: { ...emptySmartDoc().display, sortBy: 'size', sortDir: 'desc' },
    },
  },
];

/** The templates of the gallery: the built-ins as starting points, plus one that asks for a tag. */
export const TEMPLATES: readonly SmartTemplate[] = [
  ...BUILTINS.map((b) => ({
    id: b.key.slice(BUILTIN_PREFIX.length),
    name: b.name,
    blurb: b.blurb,
    chips: b.doc.show.map((k) => (k === 'file' ? 'Files' : k === 'page' ? 'Pages' : k === 'photo' ? 'Photos' : 'Everything')),
    doc: b.doc,
  })),
  {
    id: 'photos-from-a-place',
    name: 'Photos from a place',
    blurb: 'Pick a city and a distance: every photo and video taken there, newest first',
    chips: ['Photos'],
    doc: make(['photo'], [{ field: 'place', op: 'near', value: { lat: 0, lon: 0, radiusKm: 25, label: '' } }], { sortBy: 'taken', sortDir: 'desc' }),
  },
  {
    id: 'everything-about',
    name: 'Everything about…',
    blurb: 'Pick a tag and see every file, page and task list that carries it, grouped by folder',
    chips: ['Everything'],
    doc: make([], [{ field: 'tag', op: 'has_any', value: [] }], { groupBy: 'folder' }),
  },
];

export function builtinByKey(key: string): SmartBuiltin | undefined {
  return BUILTINS.find((b) => b.key === key);
}
