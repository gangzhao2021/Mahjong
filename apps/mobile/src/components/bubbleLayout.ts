import type { Seat } from '@mahjong/engine';

// The compass is 112 points across. Leave room for a discard on either side.
export const DISCARD_WIDTH = 88;
const CENTER_WIDTH = 112 + 2 * DISCARD_WIDTH;
const GAP = 12;
const PADDING = 16;

/** Slots in the middle of the table, clear of both the hand and the action bar. */
export function bubbleLayout(width: number, height: number, fontScale: number) {
  const wide = width >= 520;
  const compact = wide && width < 800;
  const line = Math.ceil((compact ? 16 : 18) * Math.max(1, fontScale));
  const padding = compact ? 12 : PADDING;
  const minRow = padding + GAP + Math.max(32, 2 * line);
  // Landscape uses two columns. Portrait leaves a clear band between the rows.
  const room = wide ? height : height - 112;
  if (room < padding + GAP + Math.max(32, line)) return null;
  const rows = !wide && room >= minRow * 4 ? 4 : room >= minRow * 2 ? 2 : 1;
  const slots = rows * (wide ? 2 : 1);
  const rowHeight = Math.floor(room / rows);
  const maxWidth = Math.min(300, wide ? Math.floor((width - CENTER_WIDTH) / 2) - 12 : width - 16);
  const lines = Math.max(1, Math.min(4, Math.floor((rowHeight - GAP - padding) / line)));

  function position(side: Seat, index: number) {
    // Keep a stable spot per seat when everyone fits. Otherwise prefer recent lines.
    const slot = slots === 4 ? (wide ? [2, 3, 1, 0] : [3, 2, 1, 0])[side] : index;
    const row = wide ? Math.floor(slot / 2) : slot;
    const right = wide ? slot % 2 === 1 : side === 1 || side === 2;
    const horizontal = right ? { right: 6 } : { left: 6 };
    const vertical = row < rows / 2
      ? { top: GAP / 2 + row * rowHeight }
      : { bottom: GAP / 2 + (rows - 1 - row) * rowHeight };
    return { ...horizontal, ...vertical, maxWidth, maxHeight: rowHeight - GAP };
  }
  return { slots, lines, position, compact };
}
