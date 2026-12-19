/**
 * @file SmartGallery.tsx
 * @description The gallery opened by "New smart folder" (the Built-ins cards of the SmartPlaces board): a blank smart folder and the templates, each with its kind chips and the rule in words. Choosing one makes the smart folder prefilled and opens the editor.
 * Used by: the app shell.
 */
import { Modal } from '@frameer/components';
import { toastError } from '@frameer/components';
import { useRouterNavigation } from '@/app/useRouterNavigation';
import { useSmartGalleryStore } from '@/stores/smartGalleryStore';
import { createSmartFolder } from './createSmart';
import { TEMPLATES } from './builtins';
import { smartSentence } from './sentence';
import { emptySmartDoc, type SmartDoc } from '@/items/smartDoc';

export function SmartGallery() {
  const open = useSmartGalleryStore((s) => s.open);
  if (!open) return null;
  return <GalleryDialog />;
}

function GalleryDialog() {
  const nav = useRouterNavigation();
  const scopeFolder = useSmartGalleryStore((s) => s.scopeFolder);
  const close = useSmartGalleryStore((s) => s.close);

  const make = (name: string, doc: SmartDoc) => {
    close();
    const scoped: SmartDoc = scopeFolder && doc.scope.kind === 'workspace' ? { ...doc, scope: { kind: 'folder', folder: scopeFolder, subtree: true } } : doc;
    createSmartFolder({ name, doc: scoped })
      .then((created) => nav.goToItem(created.id))
      .catch((error: unknown) => toastError(error instanceof Error ? error.message : 'Could not make the smart folder'));
  };

  const card = 'flex flex-col gap-2 rounded-[var(--radius-list)] border border-[var(--line)] bg-[var(--paper)] p-3.5 text-left outline-none hover:bg-[var(--hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]';
  return (
    <Modal isOpen onClose={close} title="New smart folder" size="lg" mobileFullScreen={false}>
      <p className="mb-3 text-sm text-[var(--ink-2)]">A smart folder is a saved question. It stores rules, never results, and shows what matches right now.</p>
      <ul aria-label="Templates" className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <li>
          <button type="button" onClick={() => make('New smart folder', emptySmartDoc())} className={`${card} h-full w-full`}>
            <span className="text-sm font-semibold text-[var(--ink)]">Start from scratch</span>
            <span className="text-[13px] text-[var(--ink-2)]">Choose what to show and describe it in a sentence or with rules.</span>
          </button>
        </li>
        {TEMPLATES.map((template) => (
          <li key={template.id}>
            <button type="button" onClick={() => make(template.name === 'Everything about…' ? 'Everything about' : template.name, template.doc)} className={`${card} h-full w-full`}>
              <span className="text-sm font-semibold text-[var(--ink)]">{template.name}</span>
              <span className="text-[13px] text-[var(--ink-2)]">{template.blurb}</span>
              <span className="flex flex-wrap items-center gap-1.5">
                {template.chips.map((chip) => (
                  <span key={chip} className="rounded-md bg-[var(--paper-3)] px-1.5 py-0.5 text-xs font-semibold text-[var(--ink-2)]">
                    {chip}
                  </span>
                ))}
              </span>
              <span className="truncate text-xs text-[var(--ink-2)]">{smartSentence(template.doc)}</span>
            </button>
          </li>
        ))}
      </ul>
    </Modal>
  );
}
