interface WindowSize { width: number; height: number; fontScale: number }
interface Insets { top: number; right: number; bottom: number; left: number }

/** Keyboard overlap and navigation insets share the same bottom edge. */
export function usableWindow(window: WindowSize, insets: Insets, keyboard = 0) {
  const width = Math.max(0, window.width - insets.left - insets.right);
  const height = Math.max(0, window.height - insets.top - Math.max(insets.bottom, keyboard));
  const scale = Math.max(1, window.fontScale);
  return { width, height, fontScale: scale, large: scale >= 1.35, short: height / scale < 310 };
}

/** Balance rows instead of squeezing the last option into a single letter. */
export function choiceColumns(width: number, count: number, fontScale: number) {
  if (count < 2 || fontScale < 1.35 || !width) return count;
  const fit = Math.max(1, Math.floor(width / (78 * fontScale)));
  return Math.ceil(count / Math.ceil(count / fit));
}
