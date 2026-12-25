import { expect, it } from 'vitest';
import { focusDelta, keyboardOverlap, nearBottom } from './inputLayout';

it('only reserves the keyboard overlap still inside a resized window', () => {
  const frame = { screenY: 510, height: 266 };
  expect(keyboardOverlap(800, frame, 24)).toBe(290);
  expect(keyboardOverlap(570, frame, 24)).toBe(60);
  expect(keyboardOverlap(510, frame, 24)).toBe(0);
  expect(keyboardOverlap(800, { ...frame, screenY: 830 })).toBe(0);
  expect(keyboardOverlap(800, undefined)).toBe(0);
});

it('keeps visible inputs stable and leaves room for the next control', () => {
  expect(focusDelta(380, 80, 44)).toBe(0);
  expect(focusDelta(380, 350, 44)).toBe(124);
  expect(focusDelta(380, -40, 44)).toBe(-52);
  expect(focusDelta(60, 170, 50)).toBe(165);
  expect(focusDelta(44, 120, 56)).toBe(120);
});

it('follows the latest messages only near the end of the chat', () => {
  expect(nearBottom(0, 250, 150)).toBe(true);
  expect(nearBottom(640, 330, 1000)).toBe(true);
  expect(nearBottom(260, 330, 1000)).toBe(false);
});
