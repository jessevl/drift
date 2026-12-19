/**
 * @file NameDialog.tsx
 * @description The small dialog that asks for a person's name: naming a suggested group, renaming a person, "It's someone else…" in the review queue and "Who is this?" in Quick Look and on the People page. Enter saves; an error from the save shows under the field.
 * Used by: the People pages, the review queue, Quick Look's People section.
 */
import { useState, type FormEvent, type ReactNode } from "react";
import { Input, Modal, ModalFooter } from "@frameer/components";

interface NameDialogProps {
  title: string;
  initial?: string;
  submitLabel?: string;
  /** People already named, offered as suggestions while typing. */
  suggestions?: readonly string[];
  onClose: () => void;
  /** Shown above the field (the face being named). */
  lead?: ReactNode;
  /** Shown under the field (secondary answers such as "Not a face"). */
  actions?: ReactNode;
  /** Saves the trimmed name; a thrown error's message is shown. */
  onSubmit: (name: string) => Promise<void>;
}

export function NameDialog({ title, initial = "", submitLabel = "Save", suggestions = [], lead, actions, onClose, onSubmit }: NameDialogProps) {
  const [name, setName] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const trimmed = name.trim();
  const valid = trimmed.length > 0 && trimmed.length <= 80;

  const submit = async (event?: FormEvent) => {
    event?.preventDefault();
    if (!valid || busy) return;
    setBusy(true);
    setError(null);
    try {
      await onSubmit(trimmed);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "That did not work");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal isOpen onClose={onClose} title={title} size="sm" mobileFullScreen={false} footer={<ModalFooter onCancel={onClose} onSubmit={() => void submit()} submitLabel={submitLabel} submitDisabled={!valid} isSubmitting={busy} />}>
      <form onSubmit={(event) => void submit(event)} className="flex flex-col gap-2">
        {lead}
        <label htmlFor="person-name" className="text-[13px] font-medium text-[var(--ink)]">
          Name
        </label>
        <Input id="person-name" autoFocus value={name} maxLength={80} list={suggestions.length > 0 ? "person-name-list" : undefined} onChange={(event) => setName(event.target.value)} />
        {suggestions.length > 0 ? (
          <datalist id="person-name-list">
            {suggestions.map((s) => (
              <option key={s} value={s} />
            ))}
          </datalist>
        ) : null}
        {actions}
        {error ? (
          <p role="alert" className="text-[12.5px] text-[var(--ink-2)]">
            {error}
          </p>
        ) : null}
      </form>
    </Modal>
  );
}
