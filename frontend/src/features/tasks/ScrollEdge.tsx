/**
 * @file ScrollEdge.tsx
 * @description A soft lower edge for a scrolling list or board: a short strip of the shared bar material that sticks to the bottom of the scroll area and fades out upwards, so rows and board columns pass under the status strip instead of being cut at a hard line. It takes no space and no clicks.
 * Used by: TaskListView, TasksLanding.
 */
export function ScrollEdge() {
  return (
    <div
      aria-hidden="true"
      data-testid="scroll-edge"
      // `.float-bar` draws a hairline on its lower edge in unlayered CSS, which a utility class cannot remove; at the end of a list that hairline floated above the tab bar.
      style={{ borderBottomWidth: 0 }}
      className="float-bar pointer-events-none sticky bottom-0 z-10 -mb-4 -mt-5 h-5 [mask-image:linear-gradient(to_top,#000,transparent)]"
    />
  );
}
