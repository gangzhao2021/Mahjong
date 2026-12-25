import type { Seat } from '@mahjong/engine';
import { expect, it } from 'vitest';
import { scoreRows } from './scoreRows';

const seats = ([0, 1, 2, 3] as Seat[]).map((seat) => ({ seat, name: String(seat), avatar: '', isHuman: true }));

it('shows the viewer first without reordering the table snapshot', () => {
  const rows = scoreRows(seats, 2, [-4, -4, 12, -4], [2, 3, -7, 2]);
  expect(rows.map((r) => r.player.seat)).toEqual([2, 3, 0, 1]);
  expect(rows[0]).toMatchObject({ delta: 12, total: -7 });
  expect(seats.map((s) => s.seat)).toEqual([0, 1, 2, 3]);
});

it('skips empty seats without shifting points in a two-player room', () => {
  const table = seats.map((s) => ({ ...s, empty: s.seat % 2 === 1 }));
  const rows = scoreRows(table, 2, [4, 0, -4, 0], [-8, 0, 8, 0]);
  expect(rows.map(({ delta, total }) => [delta, total])).toEqual([[-4, 8], [4, -8]]);
});
