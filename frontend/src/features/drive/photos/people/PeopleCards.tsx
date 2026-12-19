/**
 * @file PeopleCards.tsx
 * @description The cards of the People view: a named person (round face, name, photo count; a link, or a selectable button in Select mode) and a suggested group (face, count, Name and Hide). Selection shows the coral ring and check of the design.
 * Used by: PeopleView.
 */
import { Check } from "@/items/icons/lucide";
import { AppLink } from "@frameer/shell/AppLink";
import type { FacePerson } from "@/api/facesApi";
import { FaceCircle } from "@/items/people/FaceCircle";
import { personHref } from "@/lib/photosZoom";
import { photoCount } from "@/stores/selectors/people";

const FACE = 104;

function SelectedCheck() {
  return (
    <span aria-hidden="true" className="absolute right-0.5 top-0.5 flex h-6 w-6 items-center justify-center rounded-full border-2 border-[var(--paper)] bg-[var(--coral)] text-white">
      <Check className="h-3 w-3" strokeWidth={3} />
    </span>
  );
}

interface CardProps {
  person: FacePerson;
  selecting: boolean;
  selected: boolean;
  onToggle: (id: string) => void;
}

const cardClass = "flex flex-col items-center gap-2 rounded-[var(--radius-list)] p-1 text-[var(--ink)] no-underline outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]";

export function PersonCard({ person, selecting, selected, onToggle }: CardProps) {
  const body = (
    <>
      <span className="relative block">
        <FaceCircle src={person.cover} size={FACE} selected={selected} />
        {selected ? <SelectedCheck /> : null}
      </span>
      <span className="flex flex-col items-center">
        <span className="max-w-[124px] truncate text-sm font-semibold">{person.name}</span>{" "}
        <span className="text-[12.5px] tabular-nums text-[var(--ink-2)]">{photoCount(person.faceCount)}</span>
      </span>
    </>
  );
  return (
    <li data-testid="person-card">
      {selecting ? (
        <button type="button" aria-pressed={selected} onClick={() => onToggle(person.id)} className={`${cardClass} w-full border-0 bg-transparent`}>
          {body}
        </button>
      ) : (
        <AppLink href={personHref(person.id)} className={cardClass}>
          {body}
        </AppLink>
      )}
    </li>
  );
}

interface SuggestedProps extends CardProps {
  onName: (person: FacePerson) => void;
  onHide: (person: FacePerson) => void;
}

export function SuggestedCard({ person, selecting, selected, onToggle, onName, onHide }: SuggestedProps) {
  const count = photoCount(person.faceCount);
  return (
    <li data-testid="suggested-card" className="flex flex-col items-center gap-2">
      {selecting ? (
        <button type="button" aria-pressed={selected} aria-label={`Suggested person, ${count}`} onClick={() => onToggle(person.id)} className="relative block rounded-full border-0 bg-transparent p-0 outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]">
          <FaceCircle src={person.cover} size={FACE} selected={selected} />
          {selected ? <SelectedCheck /> : null}
        </button>
      ) : (
        <AppLink href={personHref(person.id)} aria-label={`Suggested person, ${count}`} className="block rounded-full outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]">
          <FaceCircle src={person.cover} size={FACE} />
        </AppLink>
      )}
      <span className="text-[12.5px] tabular-nums text-[var(--ink-2)]">{count}</span>
      <span className="flex gap-1.5">
        <button type="button" onClick={() => onName(person)} className="h-7 rounded-full border border-[var(--line-2)] bg-[var(--paper)] px-3 text-[12.5px] text-[var(--ink)] hover:bg-[var(--hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]">
          Name
        </button>
        <button type="button" onClick={() => onHide(person)} className="h-7 rounded-full border-0 bg-transparent px-2 text-[12.5px] text-[var(--ink-2)] hover:bg-[var(--hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]">
          Hide
        </button>
      </span>
    </li>
  );
}
