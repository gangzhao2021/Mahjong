import { expect, it } from 'vitest';
import { roomBase, roomCode } from './roomInput';

it('keeps a leading zero and rejects partial or overlong room numbers', () => {
  expect(roomCode(' 012-345 ')).toBe('012345');
  for (const value of ['12345', '0123456', '123a456']) expect(roomCode(value)).toBeNull();
});

it('distinguishes an explicit free room from an invalid base score', () => {
  expect(roomBase('0', 0)).toBe(0);
  expect(roomBase('210', 210)).toBe(210);
  for (const value of ['', ' ', '-2', '1.2', '211', '1e2']) expect(roomBase(value, 210)).toBeNull();
});
