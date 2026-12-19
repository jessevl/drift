/**
 * @file LongTextMentions.tsx
 * @description A long-text field in the record panel where "@" mentions a member: the text keeps a plain "@Name" (the grid, exports and search read it as written), the panel shows who is mentioned under the field, and on saving the members newly mentioned are notified (the server checks that the saved text names them).
 * Used by: the record panel.
 */
import { useState } from 'react';
import { notifyCellMentions } from '@/api/baseConnectedApi';
import { mentionedMembers } from '@/items/bases/mentions';
import { usePeopleStore } from '@/stores/peopleStore';
import { MentionTextarea } from './MentionTextarea';

/** How long the panel waits for the cell write to reach the server before asking it to notify. */
const NOTIFY_DELAY_MS = 1500;

interface Props {
  baseId: string;
  rowId: string;
  fieldId: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
}

export function LongTextMentions({ baseId, rowId, fieldId, label, value, onChange }: Props) {
  const names = usePeopleStore((s) => s.names);
  const [text, setText] = useState(value);
  const mentioned = mentionedMembers(text, names);

  const commit = () => {
    if (text === value) return;
    const before = new Set(mentionedMembers(value, names));
    const added = mentionedMembers(text, names).filter((id) => !before.has(id));
    onChange(text);
    if (added.length > 0) {
      // The cell is written through the row sync; the server only notifies people the saved text names.
      setTimeout(() => void notifyCellMentions(baseId, rowId, fieldId, added).catch(() => undefined), NOTIFY_DELAY_MS);
    }
  };

  return (
    <div className="flex flex-col gap-1">
      <MentionTextarea label={label} tokens={false} rows={4} value={text} onChange={setText} onBlur={commit} />
      {mentioned.length > 0 ? (
        <p className="text-xs text-[var(--ink-2)]" data-testid="longtext-mentions">
          Mentions {mentioned.map((id) => names[id] ?? 'someone').join(', ')}
        </p>
      ) : null}
    </div>
  );
}
