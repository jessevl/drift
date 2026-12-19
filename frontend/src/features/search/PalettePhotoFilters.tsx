/**
 * @file PalettePhotoFilters.tsx
 * @description The Photos scope's filters, the ones Photos' own search works with: "By picture" (a switch: also find photos by what their picture shows; only with Compass), Photos' Filter choices (Favorites, Videos, Screenshots, Places, No location; one at a time, a second press goes back to all) and Person (People, when it is on and has named people). The field keeps the focus: Alt+1, Alt+2, … press them in order (each says its key in its tooltip and to screen readers), and Person opens its menu, which takes the arrows. On a phone the row scrolls sideways under the scopes and every pill is 44 px.
 * Used by: the command palette.
 */
import { useEffect, useState } from 'react';
import { fetchPeopleList, type FacePerson } from '@/api/facesApi';
import { ChevronDown, Images } from '@/items/icons/lucide';
import { FloatingPanel } from '@/items/ui/FloatingPanel';
import { MenuList, type MenuEntry } from '@/items/ui/MenuList';
import { anchorOf, type PanelAnchor } from '@/items/ui/anchor';
import { selectPeopleOn, useFacesStore } from '@/stores/facesStore';
import { PHOTO_SHOWS, toggleShow, type PhotoFilters } from '@/items/photoQuery';

interface Props {
  compact?: boolean;
  workspace: string | null;
  /** Compass finds photos by picture in this workspace. */
  picturesOn: boolean;
  filters: PhotoFilters;
  onChange: (filters: PhotoFilters) => void;
}

/** The order Alt+1, Alt+2, … press the pills in. */
function photoFilterKeys(picturesOn: boolean, personOn: boolean): string[] {
  return [...(picturesOn ? ['picture'] : []), ...PHOTO_SHOWS.map((show) => show.id), ...(personOn ? ['person'] : [])];
}

const PILL = 'inline-flex h-[30px] flex-none items-center gap-1.5 whitespace-nowrap rounded-[10px] px-2.5 text-[13px] font-medium outline-none pointer-coarse:h-11 focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]';
const tone = (on: boolean) => (on ? 'bg-[var(--coral-soft)] text-[var(--coral-ink)]' : 'text-[var(--ink-2)] hover:bg-[var(--hover)]');

export function PalettePhotoFilters({ compact = false, workspace, picturesOn, filters, onChange }: Props) {
  const peopleOn = useFacesStore((s) => selectPeopleOn(s, workspace) && (s.namedCount ?? 0) > 0);
  const [people, setPeople] = useState<readonly FacePerson[] | null>(null);
  const [menu, setMenu] = useState<PanelAnchor | null>(null);
  const keys = photoFilterKeys(picturesOn, peopleOn);
  const keyOf = (id: string) => keys.indexOf(id) + 1;

  useEffect(() => {
    if (workspace) useFacesStore.getState().ensure(workspace);
  }, [workspace]);

  const openPeople = (anchor: PanelAnchor) => {
    setMenu(anchor);
    if (people === null && workspace) {
      fetchPeopleList(workspace).then(
        (list) => setPeople(list.people.filter((person) => person.name !== '' && !person.hidden)),
        () => setPeople([]),
      );
    }
  };

  // Alt+<n> from the palette's field (the dialog sends it here as a click on the pill).
  const press = (id: string, button: HTMLElement) => {
    if (id === 'picture') onChange({ ...filters, byPicture: !filters.byPicture });
    else if (id === 'person') openPeople(anchorOf(button));
    else {
      const show = PHOTO_SHOWS.find((s) => s.id === id);
      if (show) onChange(toggleShow(filters, show.id));
    }
  };

  const personName = filters.person ? (people?.find((p) => p.id === filters.person)?.name ?? 'Person') : 'Person';
  const entries: MenuEntry[] =
    people === null
      ? [{ id: 'loading', label: 'Loading people…', disabled: true, onSelect: () => undefined }]
      : [
          { id: 'anyone', label: 'Anyone', checked: filters.person === null, onSelect: () => onChange({ ...filters, person: null }) },
          ...people.map((person) => ({ id: `person-${person.id}`, label: person.name, checked: filters.person === person.id, onSelect: () => onChange({ ...filters, person: person.id }) })),
        ];

  const shortcut = (id: string) => {
    const n = keyOf(id);
    return n > 0 && n < 10 ? { 'aria-keyshortcuts': `Alt+${n}`, 'data-photo-filter': n } : {};
  };
  const tip = (label: string, id: string) => (keyOf(id) > 0 && keyOf(id) < 10 ? `${label} (Alt+${keyOf(id)})` : label);

  return (
    <div role="group" aria-label="Photo filters" data-testid="photo-filters" className={compact ? 'flex h-12 flex-none items-center gap-1.5 overflow-x-auto border-b border-[var(--line)] px-3 pointer-coarse:h-14 [scrollbar-width:none]' : 'flex h-11 flex-none items-center gap-1 border-b border-[var(--line)] px-3'}>
      {picturesOn ? (
        <>
          <button
            type="button"
            tabIndex={-1}
            aria-pressed={filters.byPicture}
            title={tip('Also find photos by what their picture shows', 'picture')}
            {...shortcut('picture')}
            onMouseDown={(event) => event.preventDefault()}
            onClick={(event) => press('picture', event.currentTarget)}
            className={`${PILL} ${tone(filters.byPicture)}`}
          >
            <Images className="h-3.5 w-3.5" aria-hidden="true" />
            By picture
          </button>
          <span aria-hidden="true" className="mx-1 h-4 w-px flex-none bg-[var(--line-2)]" />
        </>
      ) : null}
      {PHOTO_SHOWS.map((show) => (
        <button
          key={show.id}
          type="button"
          tabIndex={-1}
          aria-pressed={filters.show === show.id}
          title={tip(show.label, show.id)}
          {...shortcut(show.id)}
          onMouseDown={(event) => event.preventDefault()}
          onClick={(event) => press(show.id, event.currentTarget)}
          className={`${PILL} ${tone(filters.show === show.id)}`}
        >
          {show.label}
        </button>
      ))}
      {peopleOn ? (
        <button
          type="button"
          tabIndex={-1}
          aria-haspopup="menu"
          title={tip('Person', 'person')}
          {...shortcut('person')}
          onMouseDown={(event) => event.preventDefault()}
          onClick={(event) => press('person', event.currentTarget)}
          className={`${PILL} ${tone(filters.person !== null)}`}
        >
          {personName}
          <ChevronDown className="h-3 w-3" strokeWidth={2} aria-hidden="true" />
        </button>
      ) : null}
      {menu ? (
        <FloatingPanel anchor={menu} onClose={() => setMenu(null)} label="Person" role="menu">
          <MenuList entries={entries} onDone={() => setMenu(null)} />
        </FloatingPanel>
      ) : null}
    </div>
  );
}
