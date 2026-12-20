import type { Seat } from '@mahjong/engine';
import { describe, expect, it } from 'vitest';
import { bubbleLayout, DISCARD_WIDTH } from './bubbleLayout';

describe('table speech slots', () => {
  it.each([
    [366, 476, 1], [351, 380, 1], [296, 240, 1], [643, 154, 1],
    [568, 100, 1], [820, 182, 1.5], [1176, 320, 1],
  ])('separates the visible seats at %i x %i with font scale %f', (width, height, scale) => {
    const layout = bubbleLayout(width, height, scale)!;
    const boxes = ([3, 1, 0, 2] as Seat[]).slice(0, layout.slots).map((side, i) => {
      const p = layout.position(side, i);
      const x = p.left ?? width - p.right! - p.maxWidth;
      const y = p.top ?? height - p.bottom! - p.maxHeight;
      return { x, y, right: x + p.maxWidth, bottom: y + p.maxHeight };
    });
    expect(boxes.length).toBeGreaterThan(0);
    for (const [index, box] of boxes.entries()) {
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.y).toBeGreaterThanOrEqual(0);
      expect(box.right).toBeLessThanOrEqual(width);
      expect(box.bottom).toBeLessThanOrEqual(height);
      const center = 56 + DISCARD_WIDTH;
      expect(box.right <= width / 2 - center || box.x >= width / 2 + center ||
        box.bottom <= height / 2 - 56 || box.y >= height / 2 + 56).toBe(true);
      for (const other of boxes.slice(index + 1)) {
        expect(box.right <= other.x || other.right <= box.x ||
          box.bottom <= other.y || other.bottom <= box.y).toBe(true);
      }
    }
  });

  it('keeps chat in the panel if there is no space for a readable bubble', () => {
    expect(bubbleLayout(640, 35, 1)).toBeNull();
    expect(bubbleLayout(300, 130, 1)).toBeNull();
  });
});
