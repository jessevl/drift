/**
 * @file grabOffset.ts
 * @description Where the task being dragged was grabbed, in px below its top. A block grabbed by its middle should land with its middle under the pointer, so the timeline subtracts this from the pointer position; tasks picked up from the Anytime column are grabbed at their top (0). Module state, because a drag starts in one component and ends in another.
 * Used by: the agenda's blocks and Anytime rows (set), the timeline (read).
 */
let offset = 0;

export function setGrabOffset(px: number): void {
  offset = px;
}

export function grabOffset(): number {
  return offset;
}
