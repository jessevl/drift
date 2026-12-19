/**
 * @file newField.ts
 * @description Making a field from the new-field form: add it (in its place when it was asked for next to a column), and for a link to a base with "Also create the reverse field", the reverse field in the related base (this one in the same step, another one loaded and saved on its own). Returns the new field's id so the panel can switch to it.
 * Used by: the field panel's new-field form.
 */
import type { BaseDoc, FieldConfig, FieldType } from '@/items/bases/types';
import type { NewFieldPlace } from '@/stores/baseRecordStore';
import { useBaseDocStore } from '@/stores/baseDocStore';
import { addField, addReverseRelation, placeField } from '../docOps';

export interface NewFieldRequest {
  baseId: string;
  /** The base's name, for the reverse field's name ("Projects (reverse of Owner)"). */
  baseName: string;
  name: string;
  type: FieldType;
  config: FieldConfig;
  reverse: boolean;
  place?: NewFieldPlace;
}

export function createField(request: NewFieldRequest, update: (change: (doc: BaseDoc) => BaseDoc, label: string) => void): string {
  const { baseId, baseName, name, type, reverse, place } = request;
  const config = type === 'relation' && (typeof request.config.target !== 'string' || request.config.target === '') ? { ...request.config, target: baseId } : request.config;
  const target = typeof config.target === 'string' ? config.target : baseId;
  const reverseName = `${baseName} (reverse of ${name.trim() || 'Field'})`;
  let made = '';
  update((d) => {
    const added = addField(d, name, type, config);
    made = added.id;
    const placed = place ? placeField(added.doc, added.id, place) : added.doc;
    return type === 'relation' && reverse && target === baseId ? addReverseRelation(placed, reverseName, added.id, baseId) : placed;
  }, 'Add field');
  if (type === 'relation' && reverse && target !== baseId && made) {
    void useBaseDocStore
      .getState()
      .ensure(target)
      .then(() => useBaseDocStore.getState().update(target, (d) => addReverseRelation(d, reverseName, made, baseId)));
  }
  return made;
}
