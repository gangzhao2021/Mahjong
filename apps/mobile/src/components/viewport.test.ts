import { expect, it } from 'vitest';
import { choiceColumns, usableWindow } from './viewport';

const bars = { top: 24, bottom: 34, left: 48, right: 12 };
const window = { width: 812, height: 375, fontScale: 1 };

it('removes asymmetric cutouts and counts the bottom edge only once', () => {
  expect(usableWindow(window, bars)).toMatchObject({ width: 752, height: 317, short: false });
  expect(usableWindow(window, bars, 205)).toMatchObject({ height: 146, short: true });
  expect(usableWindow(window, bars, 10).height).toBe(317);
  expect(usableWindow(window, bars, 500).height).toBe(0);
});

it('reflows short screens as the system font grows', () => {
  expect(usableWindow({ ...window, fontScale: 2 }, bars)).toMatchObject({ large: true, short: true });
  expect(choiceColumns(300, 4, 1)).toBe(4);
  expect(choiceColumns(340, 4, 2)).toBe(2);
  expect(choiceColumns(280, 3, 2.5)).toBe(1);
  expect(choiceColumns(640, 4, 2)).toBe(4);
});
