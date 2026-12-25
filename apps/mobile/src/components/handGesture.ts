/** Lock out a cancelled gesture even if the finger later returns to the tile. */
export type Gesture = 'tap' | 'drag' | 'cancel';

export function trackGesture(state: Gesture, dx: number, dy: number, touches: number): Gesture {
  if (state === 'cancel' || touches > 1 || dy > 12) return 'cancel';
  if (Math.abs(dx) > 12 && Math.abs(dx) >= -dy) return 'cancel';
  return state === 'drag' || dy < -12 ? 'drag' : 'tap';
}

export function handAction(state: Gesture, dy: number, selected: boolean, canDiscard: boolean) {
  if (state === 'tap') return selected && canDiscard ? 'discard' : 'select';
  return state === 'drag' && dy < -28 && canDiscard ? 'discard' : 'none';
}
