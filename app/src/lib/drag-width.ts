/** Share pointer capture and cancellation across pane, image and table width gestures.
 * Callers own the live preview and decide how to store a completed drag. */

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
  /** Cancelled gestures, including lost capture, discard the preview. */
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
