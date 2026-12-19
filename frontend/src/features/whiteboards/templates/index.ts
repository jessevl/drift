/**
 * @file index.ts
 * @description The templates of the Whiteboards page: Blank, Mood board, Flowchart, Kanban, Mind map and Retrospective. Each is a JSON file of Excalidraw element skeletons (shapes with labels, arrows bound by id), which `instantiate.ts` expands into a full scene when a board is made from it.
 *
 * Skeletons rather than full elements: a skeleton is a few lines per shape, gets a fresh set of element ids for every
 * board, and does not go stale when Excalidraw adds element fields.
 * Used by: the Whiteboards page, its tests.
 */
import blank from './blank.json';
import flowchart from './flowchart.json';
import kanban from './kanban.json';
import mindMap from './mind-map.json';
import moodBoard from './mood-board.json';
import retrospective from './retrospective.json';

export type TemplateId = 'blank' | 'mood-board' | 'flowchart' | 'kanban' | 'mind-map' | 'retrospective';

/** One element skeleton as the JSON files hold it (see Excalidraw's `convertToExcalidrawElements`). */
export type ElementSkeletonJson = Record<string, unknown>;

export interface WhiteboardTemplate {
  id: TemplateId;
  name: string;
  /** One line about it, on its card. */
  description: string;
  skeleton: readonly ElementSkeletonJson[];
}

export const TEMPLATES: readonly WhiteboardTemplate[] = [
  { id: 'blank', name: 'Blank', description: 'An empty board to draw on', skeleton: blank },
  { id: 'mood-board', name: 'Mood board', description: 'Colors, materials and references', skeleton: moodBoard },
  { id: 'flowchart', name: 'Flowchart', description: 'Steps and a decision, joined by arrows', skeleton: flowchart },
  { id: 'kanban', name: 'Kanban', description: 'To do, Doing and Done', skeleton: kanban },
  { id: 'mind-map', name: 'Mind map', description: 'One idea with four branches', skeleton: mindMap },
  { id: 'retrospective', name: 'Retrospective', description: 'Went well, to improve and actions', skeleton: retrospective },
];
