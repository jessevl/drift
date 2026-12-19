/**
 * @file GeoEditor.tsx
 * @description The value editor of a place rule: search a city by name (the server's offline GeoNames table, nothing leaves it), pick one, and choose how far around it counts. Shows "Pick a place" until a city is chosen.
 * Used by: ValueEditors (the `geo` value kind of the `place` field).
 */
import { useEffect, useState } from 'react';
import { MapPin } from '@/items/icons/lucide';
import { searchCities, type City } from '@/api/placesApi';
import { geoOf } from '@/items/smartDoc';
import { Select } from '@frameer/components/ui';

const FIELD =
  'h-8 rounded-[9px] border border-[var(--line-2)] bg-[var(--paper)] px-2 text-sm text-[var(--ink)] outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]';

/** How far around the city counts as "there". */
const RADII = [5, 10, 25, 50, 100, 250] as const;

interface GeoEditorProps {
  label: string;
  value: unknown;
  onChange: (value: unknown) => void;
}

export function GeoEditor({ label, value, onChange }: GeoEditorProps) {
  const geo = geoOf(value);
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<City[]>([]);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const text = query.trim();
    if (text.length < 2) return;
    let live = true;
    const timer = setTimeout(() => {
      searchCities(text).then(
        (cities) => live && setFound(cities),
        () => live && setFound([]),
      );
    }, 200);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [query]);

  const choose = (city: City) => {
    onChange({
      lat: city.lat,
      lon: city.lon,
      radiusKm: geo.radiusKm,
      label: city.country ? `${city.city}, ${city.country}` : city.city,
    });
    setQuery("");
    setFound([]);
    setOpen(false);
  };
  const picked = geo.label !== "" || geo.lat !== 0 || geo.lon !== 0;
  const radii = RADII.includes(geo.radiusKm as (typeof RADII)[number]) ? RADII : [...RADII, geo.radiusKm].sort((a, b) => a - b);

  return (
    <span className="relative flex flex-wrap items-center gap-2">
      <button
        type="button"
        aria-label={`${label}: place`}
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className="flex h-8 items-center gap-1.5 rounded-[9px] bg-[var(--paper-3)] px-2.5 text-sm font-medium text-[var(--ink)] outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
      >
        <MapPin className="h-3.5 w-3.5 text-[var(--ink-2)]" strokeWidth={1.8} aria-hidden="true" />
        {picked ? geo.label || `${geo.lat.toFixed(2)}, ${geo.lon.toFixed(2)}` : "Pick a place"}
      </button>
      <label className="flex items-center gap-1.5 text-[13px] text-[var(--ink-2)]">
        within
        <Select
          aria-label={`${label}: distance`}
          value={geo.radiusKm}
          onChange={(v) => onChange({ ...geo, radiusKm: Number(v) })}
          className={FIELD}
        >
          {radii.map((km) => (
            <Select.Option key={km} value={km}>
              {km} km
            </Select.Option>
          ))}
        </Select>
      </label>
      {open ? (
        <div className="absolute left-0 top-9 z-20 flex w-72 flex-col gap-1 rounded-xl border border-[var(--line-2)] bg-[var(--paper)] p-2 shadow-[var(--shadow-float)]">
          <input
            autoFocus
            aria-label="Search a city"
            placeholder="Search a city"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            className={FIELD}
          />
          <ul role="listbox" aria-label="Cities" className="m-0 flex max-h-56 list-none flex-col overflow-auto p-0">
            {found.map((city) => (
              <li key={`${city.city}-${city.countryCode}-${city.lat}`} role="option" aria-selected={false}>
                <button
                  type="button"
                  onClick={() => choose(city)}
                  className="flex w-full items-baseline justify-between gap-2 rounded-lg border-0 bg-transparent px-2 py-1.5 text-left text-sm text-[var(--ink)] outline-none hover:bg-[var(--hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
                >
                  <span className="truncate">{city.city}</span>
                  <span className="flex-none text-xs text-[var(--ink-2)]">{city.country}</span>
                </button>
              </li>
            ))}
            {query.trim().length >= 2 && found.length === 0 ? (
              <li className="px-2 py-1.5 text-[13px] text-[var(--ink-2)]">No city of that name.</li>
            ) : null}
          </ul>
        </div>
      ) : null}
    </span>
  );
}
