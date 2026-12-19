/**
 * @file TemplateCards.tsx
 * @description "Start from a template" as one row of cards for Pages, Whiteboards and Bases, scrolling sideways when it is wider than the stage: each card is the template's clay object filling the card on paper, with the template's name and one line about it underneath. No drawing or rendered sample of what it makes: the object stands for it.
 *
 * Used by: the Pages, Whiteboards and Bases landings.
 */
import type { ReactNode } from 'react';
import { TemplateObject } from '@/items/pictures/LazyPictures';

export interface TemplateCard {
  /** The template's id: the card's test id is `template-<id>`. */
  id: string;
  /** Which of its set's clay objects stands for it (an unknown one draws the set's blank). */
  object: string;
  name: string;
  description: string;
}

interface TemplateCardsProps {
  /** Whose templates, which picks the objects. */
  set: 'bases' | 'pages' | 'boards';
  templates: readonly TemplateCard[];
  onPick: (id: string) => void;
  /** Beside the heading, on the right (Bases' "Import a file"). */
  action?: ReactNode;
  className?: string;
}

// How much of the card's bottom, in px, the name and up to two lines about it take.
const WORDS = 70;

const KICKER = 'text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--ink-2)]';

export function TemplateCards({ set, templates, onPick, action, className = '' }: TemplateCardsProps) {
  return (
    <section aria-labelledby={`${set}-templates`} className={`flex flex-col gap-2 ${className}`}>
      <div className="flex min-h-8 items-center justify-between">
        <h2 id={`${set}-templates`} className={KICKER}>
          Start from a template
        </h2>
        {action}
      </div>
      {/* One row everywhere: cards keep their width and the row scrolls, snapping to a card's edge. */}
      <ul aria-label="Templates" className="flex snap-x gap-3 overflow-x-auto pb-1">
        {templates.map((template) => (
          <li key={template.id} className="flex w-[176px] flex-none snap-start">
            <button
              type="button"
              data-testid={`template-${template.id}`}
              onClick={() => onPick(template.id)}
              className="relative flex h-[200px] w-full flex-col justify-end overflow-hidden rounded-[18px] border border-[var(--line)] bg-[var(--paper-2)] text-left transition-shadow duration-[var(--dur-quick)] hover:shadow-[var(--shadow-pill)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none"
            >
              {/* The canvas covers the whole card, so the object's shadow can fall under the words instead of ending at an edge; the object itself fits above them. */}
              <TemplateObject set={set} id={template.object} below={WORDS} className="absolute inset-0" />
              <span className="relative flex flex-col gap-0.5 px-3.5 pb-3">
                <span className="text-sm font-semibold text-[var(--ink)]">{template.name}</span>
                <span className="line-clamp-2 min-h-[2.6em] text-[12.5px] leading-[1.3] text-[var(--ink-2)]">{template.description}</span>
              </span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
