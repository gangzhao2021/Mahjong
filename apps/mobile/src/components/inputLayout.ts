/** A resized Android window already excludes some or all of the IME. */
export function keyboardOverlap(height: number, frame: { screenY: number; height: number } | undefined, navigation = 0) {
  if (!frame || frame.height <= 0) return 0;
  return Math.max(0, Math.min(height - frame.screenY, frame.height + navigation));
}

/** Move only as far as needed. Keep a little room for the next action when possible. */
export function focusDelta(viewHeight: number, top: number, fieldHeight: number) {
  if (viewHeight <= 0 || fieldHeight <= 0) return 0;
  const gap = Math.min(12, Math.max(0, (viewHeight - fieldHeight) / 2));
  if (top < gap) return top - gap;
  const clearance = Math.min(Math.max(96, fieldHeight * 2.5), viewHeight * 0.45);
  return Math.min(top - gap, Math.max(0, top + fieldHeight + clearance - viewHeight));
}

export function nearBottom(offset: number, visible: number, content: number) {
  return content - visible - offset <= 40;
}
