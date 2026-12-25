import { expect, it } from 'vitest';
import { handAction, trackGesture } from './handGesture';

it('requires a selected tile or deliberate upward swipe to discard', () => {
  expect(handAction('tap', 0, false, true)).toBe('select');
  expect(handAction('tap', 0, true, true)).toBe('discard');
  const swipe = trackGesture('tap', 9, -40, 1);
  expect(handAction(swipe, -40, false, true)).toBe('discard');
  expect(handAction(swipe, -40, true, false)).toBe('none');
  expect(handAction(swipe, -20, true, true)).toBe('none');
  expect(handAction(trackGesture(swipe, 0, 0, 0), 0, true, true)).toBe('none');
});

it('does not revive sideways, downward or multi-touch gestures on release', () => {
  for (const [dx, dy, touches] of [[28, -20, 1], [0, 20, 1], [0, 0, 2]]) {
    const state = trackGesture('tap', dx, dy, touches);
    expect(handAction(trackGesture(state, 0, -56, 0), -56, false, true)).toBe('none');
    expect(handAction(trackGesture(state, 0, 0, 0), 0, true, true)).toBe('none');
  }
});
