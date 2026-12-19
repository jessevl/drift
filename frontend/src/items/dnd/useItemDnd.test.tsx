/**
 * @file useItemDnd.test.tsx
 * @description Tests dragging items: what a drag source carries, dropping on a folder moves (one request for all dragged items), Alt copies, refused drops do nothing and say why, resting on a folder for 600 ms opens it, and files from outside the browser go to the uploads.
 * Used by: Vitest.
 */
import { act, createEvent, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setExternalDropHandler } from '@/lib/externalDrop';
import { makeItem } from '@/test-utils/items';
import { useDragStore } from '@/stores/dragStore';
import { useItemsStore } from '@/stores/itemsStore';
import { DropHint } from './DropHint';
import { dragSourceProps, HOVER_OPEN_MS, useDropTarget, type DropTargetSpec } from './useItemDnd';

vi.mock('@frameer/components', async (importOriginal) => ({ ...(await importOriginal<typeof import('@frameer/components')>()), toastSuccess: vi.fn(), toastError: vi.fn() }));

function transfer(types: string[] = []) {
  const data = new Map<string, string>();
  return { types, dropEffect: 'none', effectAllowed: 'none', setData: (type: string, value: string) => data.set(type, value), getData: (type: string) => data.get(type) ?? '', data };
}

/** Fires a drag event. jsdom has no DragEvent, so the keyboard and pointer fields a handler reads are set by hand. */
function drag(type: 'dragOver' | 'dragLeave' | 'drop', element: Element, fields: { dataTransfer?: ReturnType<typeof transfer>; altKey?: boolean; clientX?: number; clientY?: number } = {}) {
  const event = createEvent[type](element, { dataTransfer: fields.dataTransfer ?? transfer() });
  Object.defineProperties(event, { altKey: { value: fields.altKey ?? false }, clientX: { value: fields.clientX ?? 5 }, clientY: { value: fields.clientY ?? 5 } });
  fireEvent(element, event);
}

function Target({ spec }: { spec: DropTargetSpec }) {
  const dnd = useDropTarget(spec);
  return (
    <div data-testid="target" data-hovered={dnd.hovered} data-refused={dnd.refused} onDragEnter={dnd.onDragEnter} onDragOver={dnd.onDragOver} onDragLeave={dnd.onDragLeave} onDrop={dnd.onDrop}>
      {spec.name}
    </div>
  );
}

const note = makeItem({ id: 'note', type: 'page', parent: '' });
const other = makeItem({ id: 'other', type: 'page', parent: '' });
const folder = { id: 'kitchen', name: 'Kitchen', container: { id: 'kitchen', type: 'folder' as const, path: '/' } };

let move: ReturnType<typeof vi.spyOn>;
let copy: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  useDragStore.getState().end();
  move = vi.spyOn(useItemsStore.getState(), 'moveItems').mockResolvedValue();
  copy = vi.spyOn(useItemsStore.getState(), 'copyItems').mockResolvedValue({ opId: 'op', tempIds: [] });
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('dragSourceProps', () => {
  it('starts a drag of the items it is given and tells the browser what moves', () => {
    const props = dragSourceProps(note, () => [note, other]);
    const dataTransfer = transfer();
    props.onDragStart({ dataTransfer } as never);
    expect(useDragStore.getState().items.map((i) => i.id)).toEqual(['note', 'other']);
    expect(JSON.parse(dataTransfer.data.get('application/x-drift-items') ?? '[]')).toEqual(['note', 'other']);
    expect(dataTransfer.effectAllowed).toBe('copyMove');
    props.onDragEnd();
    expect(useDragStore.getState().items).toEqual([]);
  });

  it('does not make system folders draggable', () => {
    expect(dragSourceProps(makeItem({ id: 's', type: 'folder', system: 'pages' }), () => []).draggable).toBe(false);
    expect(dragSourceProps(note, () => [note]).draggable).toBe(true);
  });
});

describe('dropping', () => {
  it('moves all dragged items into the folder in one request', async () => {
    render(<Target spec={folder} />);
    act(() => useDragStore.getState().start([note, other]));
    const target = screen.getByTestId('target');
    drag('dragOver', target);
    expect(target).toHaveAttribute('data-hovered', 'true');
    drag('drop', target);
    await vi.waitFor(() => expect(move).toHaveBeenCalledTimes(1));
    await vi.waitFor(() => expect(move).toHaveBeenCalledWith(['note', 'other'], 'kitchen'));
    expect(useDragStore.getState().items).toEqual([]);
  });

  it('copies when Alt is held', () => {
    render(<Target spec={folder} />);
    act(() => useDragStore.getState().start([note]));
    const target = screen.getByTestId('target');
    const dataTransfer = transfer();
    drag('dragOver', target, { dataTransfer, altKey: true });
    expect(dataTransfer.dropEffect).toBe('copy');
    expect(useDragStore.getState().copy).toBe(true);
    drag('drop', target, { dataTransfer, altKey: true });
    expect(copy).toHaveBeenCalledWith(['note'], 'kitchen', expect.anything(), expect.anything());
    expect(move).not.toHaveBeenCalled();
  });

  it('sets the move effect for a valid drop', () => {
    render(<Target spec={folder} />);
    act(() => useDragStore.getState().start([note]));
    const dataTransfer = transfer();
    drag('dragOver', screen.getByTestId('target'), { dataTransfer });
    expect(dataTransfer.dropEffect).toBe('move');
  });

  it('refuses a drop into the folder itself, shows it, and does nothing', () => {
    const self = makeItem({ id: 'kitchen', type: 'folder' });
    render(
      <>
        <Target spec={folder} />
        <DropHint />
      </>,
    );
    act(() => useDragStore.getState().start([self]));
    const target = screen.getByTestId('target');
    const dataTransfer = transfer();
    drag('dragOver', target, { dataTransfer });
    expect(dataTransfer.dropEffect).toBe('none');
    expect(target).toHaveAttribute('data-refused', 'true');
    expect(screen.getByTestId('drop-hint')).toHaveTextContent(/itself/);
    drag('drop', target, { dataTransfer });
    expect(move).not.toHaveBeenCalled();
    expect(copy).not.toHaveBeenCalled();
  });

  it('refuses a drop onto something that cannot hold items', () => {
    render(<Target spec={{ ...folder, container: { id: 'doc', type: 'file', path: '/' } }} />);
    act(() => useDragStore.getState().start([note]));
    drag('drop', screen.getByTestId('target'));
    expect(move).not.toHaveBeenCalled();
  });

  it('drops pages onto a plain page by moving them onto it, and an Alt drop is a move too', () => {
    const onto = vi.spyOn(useItemsStore.getState(), 'movePagesOnto').mockResolvedValue();
    render(<Target spec={{ id: 'plan', name: 'Plan', promotePage: true, container: { id: 'plan', type: 'page', path: '/' } }} />);
    act(() => useDragStore.getState().start([note, other]));
    drag('drop', screen.getByTestId('target'), { altKey: true });
    expect(onto).toHaveBeenCalledWith(['note', 'other'], 'plan');
    expect(copy).not.toHaveBeenCalled();
    expect(move).not.toHaveBeenCalled();
  });

  it('refuses a plain page dropped on itself', () => {
    const onto = vi.spyOn(useItemsStore.getState(), 'movePagesOnto').mockResolvedValue();
    render(<Target spec={{ id: 'note', name: 'Note', promotePage: true, container: { id: 'note', type: 'page', path: '/' } }} />);
    act(() => useDragStore.getState().start([note]));
    drag('drop', screen.getByTestId('target'));
    expect(onto).not.toHaveBeenCalled();
  });

  it('drops on the workspace root (a null container, id empty)', async () => {
    const inFolder = makeItem({ id: 'deep', type: 'page', parent: 'kitchen' });
    render(<Target spec={{ id: '', name: 'Drive', container: null }} />);
    act(() => useDragStore.getState().start([inFolder]));
    drag('drop', screen.getByTestId('target'));
    await vi.waitFor(() => expect(move).toHaveBeenCalledWith(['deep'], 'root'));
  });

  it('ignores a drop when no item drag is going on', () => {
    render(<Target spec={folder} />);
    drag('drop', screen.getByTestId('target'));
    expect(move).not.toHaveBeenCalled();
    expect(copy).not.toHaveBeenCalled();
  });
});

describe('the drop hint', () => {
  it('reads "Move 3 items to Kitchen" while hovering a folder', () => {
    render(
      <>
        <Target spec={folder} />
        <DropHint />
      </>,
    );
    act(() => useDragStore.getState().start([note, other, makeItem({ id: 'third', type: 'page' })]));
    drag('dragOver', screen.getByTestId('target'));
    expect(screen.getByTestId('drop-hint')).toHaveTextContent('Move 3 items to Kitchen');
    drag('dragOver', screen.getByTestId('target'), { altKey: true });
    expect(screen.getByTestId('drop-hint')).toHaveTextContent('Copy 3 items to Kitchen');
  });

  it('disappears when the pointer leaves the folder', () => {
    render(
      <>
        <Target spec={folder} />
        <DropHint />
      </>,
    );
    act(() => useDragStore.getState().start([note]));
    const target = screen.getByTestId('target');
    drag('dragOver', target);
    expect(screen.getByTestId('drop-hint')).toBeInTheDocument();
    drag('dragLeave', target, { clientX: -10, clientY: -10 });
    expect(screen.queryByTestId('drop-hint')).toBeNull();
  });

  it('hands files from outside the browser to the uploads, with the folder they were dropped on', () => {
    const received = vi.fn();
    const unregister = setExternalDropHandler(received);
    render(
      <>
        <Target spec={folder} />
        <DropHint />
      </>,
    );
    const dataTransfer = transfer(['Files']);
    drag('dragOver', screen.getByTestId('target'), { dataTransfer });
    expect(dataTransfer.dropEffect).toBe('copy');
    expect(screen.getByTestId('drop-hint')).toHaveTextContent('Upload to Kitchen');
    drag('drop', screen.getByTestId('target'), { dataTransfer });
    expect(received).toHaveBeenCalledWith(dataTransfer, folder.id);
    expect(move).not.toHaveBeenCalled();
    expect(copy).not.toHaveBeenCalled();
    expect(useDragStore.getState().external).toBe(false);
    unregister();
  });

  it('passes a drop outside any folder on without a folder, so the open folder gets the files', () => {
    const received = vi.fn();
    const unregister = setExternalDropHandler(received);
    render(<DropHint />);
    const dataTransfer = transfer(['Files']);
    const event = new Event('drop', { bubbles: true, cancelable: true });
    Object.defineProperty(event, 'dataTransfer', { value: dataTransfer });
    act(() => {
      window.dispatchEvent(event);
    });
    expect(received).toHaveBeenCalledWith(dataTransfer, null);
    expect(event.defaultPrevented).toBe(true);
    unregister();
  });
});

describe('hover to open', () => {
  it('opens the folder after the pointer rests on it for 600 ms', () => {
    vi.useFakeTimers();
    const onHoverOpen = vi.fn();
    render(<Target spec={{ ...folder, onHoverOpen }} />);
    act(() => useDragStore.getState().start([note]));
    const target = screen.getByTestId('target');
    drag('dragOver', target);
    act(() => vi.advanceTimersByTime(HOVER_OPEN_MS - 1));
    expect(onHoverOpen).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(1));
    expect(onHoverOpen).toHaveBeenCalledTimes(1);
  });

  it('keeps the timer running across the repeated dragover events', () => {
    vi.useFakeTimers();
    const onHoverOpen = vi.fn();
    render(<Target spec={{ ...folder, onHoverOpen }} />);
    act(() => useDragStore.getState().start([note]));
    const target = screen.getByTestId('target');
    for (let i = 0; i < 5; i++) {
      drag('dragOver', target);
      act(() => vi.advanceTimersByTime(130));
    }
    expect(onHoverOpen).toHaveBeenCalledTimes(1);
  });

  it('does not open when the pointer leaves first', () => {
    vi.useFakeTimers();
    const onHoverOpen = vi.fn();
    render(<Target spec={{ ...folder, onHoverOpen }} />);
    act(() => useDragStore.getState().start([note]));
    const target = screen.getByTestId('target');
    drag('dragOver', target);
    act(() => vi.advanceTimersByTime(300));
    drag('dragLeave', target, { clientX: -10, clientY: -10 });
    act(() => vi.advanceTimersByTime(1000));
    expect(onHoverOpen).not.toHaveBeenCalled();
  });

  it('does not open a folder the items cannot be dropped into', () => {
    vi.useFakeTimers();
    const onHoverOpen = vi.fn();
    render(<Target spec={{ ...folder, onHoverOpen }} />);
    act(() => useDragStore.getState().start([makeItem({ id: 'kitchen', type: 'folder' })]));
    drag('dragOver', screen.getByTestId('target'));
    act(() => vi.advanceTimersByTime(2000));
    expect(onHoverOpen).not.toHaveBeenCalled();
  });
});
