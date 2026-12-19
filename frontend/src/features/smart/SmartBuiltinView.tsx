/**
 * @file SmartBuiltinView.tsx
 * @description The view of a built-in smart folder at `/smart/$slug`. A built-in is defined in code, so there is no item to open: its rules go to the server as a draft. "Edit a copy" makes a real `.dsmart` in "Smart folders", hides the built-in and opens the editor; "Hide" only hides it.
 * Used by: the `/smart/$slug` route.
 */
import { useEffect, useMemo, useState } from 'react';
import { toastError } from '@frameer/components';
import { useRouter } from '@tanstack/react-router';
import { hrefOf } from '@/items/hrefs';
import { ItemGlyph } from '@/items/ItemGlyph';
import { stageScroll } from '@frameer/shell/stageScroll';
import { STAGE_SCROLL_PT18 } from '@/lib/stageScroll';
import { useSmartPrefsStore } from '@/stores/smartPrefsStore';
import { BUILTIN_PREFIX, builtinByKey } from './builtins';
import { createSmartFolder } from './createSmart';
import { SmartSavedView } from './SmartSavedView';
import type { SmartDoc } from '@/items/smartDoc';

/** The two built-ins that became default views of Tasks; an old bookmark goes there. */
const MOVED_TO_TASKS = new Set(['due-this-week', 'waiting-on-me']);

export function SmartBuiltinView({ slug }: { slug: string }) {
  const router = useRouter();
  const builtin = builtinByKey(`${BUILTIN_PREFIX}${slug}`);
  const [doc, setDoc] = useState<SmartDoc | null>(builtin?.doc ?? null);
  const question = useMemo(() => (doc ? { doc } : { doc: null }), [doc]);
  useEffect(() => {
    if (MOVED_TO_TASKS.has(slug)) router.history.replace(`/tasks/all?view=start-${slug}`);
  }, [slug, router]);

  if (!builtin || !doc) {
    return (
      <div {...stageScroll} className={`px-6 ${STAGE_SCROLL_PT18}`}>
        <h1 className="text-[30px] font-bold tracking-[-0.025em] text-[var(--ink)]">Smart folder not found</h1>
        <p className="mt-2 text-sm text-[var(--ink-2)]">There is no built-in smart folder with that name.</p>
      </div>
    );
  }

  const editCopy = () => {
    createSmartFolder({ name: builtin.name, doc })
      .then((created) => {
        useSmartPrefsStore.getState().hideBuiltin(builtin.key);
        router.history.push(hrefOf(created));
      })
      .catch((error: unknown) => toastError(error instanceof Error ? error.message : 'Could not make the copy'));
  };

  return (
    <SmartSavedView
      name={builtin.name}
      glyph={<ItemGlyph item={{ type: 'smart', name: builtin.name }} size="lg" />}
      doc={doc}
      question={question}
      onChange={setDoc}
      primary={{ label: 'Edit a copy', onClick: editCopy }}
      secondary={{
        label: 'Hide',
        onClick: () => {
          useSmartPrefsStore.getState().hideBuiltin(builtin.key);
          router.history.push('/drive');
        },
      }}
    />
  );
}
