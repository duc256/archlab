import type { NodeKind } from '../workspace/canvas.ts';

/**
 * The component being dragged from the palette. It is kept here because some browsers hide or rename
 * a custom drag type, and because a drag from another program must not be mistaken for a component.
 */
let kind: NodeKind | null = null;

export const draggedKind = (): NodeKind | null => kind;
export function setDraggedKind(next: NodeKind | null): void {
  kind = next;
}
