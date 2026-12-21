import { expect, it } from 'vitest';
import { handTileWidth } from './handLayout';

it('keeps the separated draw on screen without shrinking the other tiles unnecessarily', () => {
  for (const width of [320, 360, 375, 390, 414]) {
    const size = handTileWidth(width - 8, 14, true, 1);
    expect(14.4 * size + 13).toBeLessThanOrEqual(width - 8);
    expect(14.4 * (size + 1) + 13).toBeGreaterThan(width - 8);
  }
});

it('fits a full portrait hand and a thirteen-tile exchange', () => {
  expect(handTileWidth(375 - 8, 14, true, 1)).toBe(24);
  expect(handTileWidth(320 - 8, 14, true, 1)).toBe(20);
  expect(handTileWidth(320 - 8, 13, false, 1)).toBe(23);
});

it('accounts for rounded kong tiles, meld spacing and the seat in landscape', () => {
  for (let kongs = 0; kongs <= 4; kongs++) {
    const count = 14 - 3 * kongs;
    const size = handTileWidth(568 - 24, count, true, 1.15, 190, kongs * 4, kongs);
    const meldWidth = kongs ? 10 + 6 * (kongs - 1) + kongs * 4 * Math.round(size * 0.75) : 0;
    expect(190 + meldWidth + count - 1 + (count + 0.4) * size).toBeLessThanOrEqual(544);
  }
});
