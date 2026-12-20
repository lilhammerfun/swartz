/** Preview an image or column drag in the DOM. Only releasing the pointer
 * commits the final size to the note's undo history. */

/** Keep dragging beyond the handle and restore the original layout on cancellation. */
export function dragWidth(
  handle: HTMLElement,
  event: Pick<
    PointerEvent,
    "button" | "pointerId" | "clientX" | "preventDefault"
  >,
  preview: (delta: number) => void,
  commit: (delta: number) => void,
  restore: () => void,
) {
  if (event.button !== 0) return;
  event.preventDefault();
  const { pointerId, clientX } = event;
  handle.setPointerCapture(pointerId);
  /** Only the pointer which started the drag may change the preview. */
  function move(next: PointerEvent) {
    if (next.pointerId === pointerId) preview(next.clientX - clientX);
  }
  /** Cancelled gestures, including lost capture, must not create undo entries. */
  function finish(next: PointerEvent) {
    if (next.pointerId !== pointerId) return;
    handle.removeEventListener("pointermove", move);
    handle.removeEventListener("pointerup", finish);
    handle.removeEventListener("lostpointercapture", finish);
    restore();
    if (next.type === "pointerup" && next.clientX !== clientX)
      commit(next.clientX - clientX);
  }
  handle.addEventListener("pointermove", move);
  handle.addEventListener("pointerup", finish);
  handle.addEventListener("lostpointercapture", finish);
}
