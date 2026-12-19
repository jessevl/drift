/**
 * @file usePickedCommit.ts
 * @description How a picker of several values (multi-select options, members, related rows) saves what was picked: the
 * picks are kept as they are made and written however the picker goes away (its own close, Escape, Done, or a click on
 * another grid cell that unmounts the editor). Nothing changed means nothing is written.
 * Used by: the grid's option picker (grid/CellEditor.tsx), the member picker (MemberCells.tsx), the relation picker.
 */
import { useEffect, useRef } from 'react';
import type { CellValue } from '@/items/bases/types';

/** Returns `save(ids)`: writes the picks once (or cancels when they equal what the cell held). On unmount it saves the latest picks. */
export function usePickedCommit(chosen: readonly string[], multiple: boolean, toValue: (ids: string[]) => CellValue, onCommit: (value: CellValue) => void, onCancel: () => void): (ids?: readonly string[]) => void {
  const initial = useRef([...chosen]);
  const latest = useRef(chosen);
  useEffect(() => {
    latest.current = chosen;
  });
  const done = useRef(false);
  const save = (ids: readonly string[] = latest.current) => {
    if (done.current) return;
    done.current = true;
    const before = initial.current;
    const same = ids.length === before.length && ids.every((id, i) => id === before[i]);
    if (same) onCancel();
    else onCommit(toValue([...ids]));
  };
  const saveRef = useRef(save);
  useEffect(() => {
    saveRef.current = save;
  });
  useEffect(
    () => () => {
      if (multiple) saveRef.current();
    },
    [multiple],
  );
  return save;
}
