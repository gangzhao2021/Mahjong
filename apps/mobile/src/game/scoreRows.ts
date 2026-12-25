import type { HandResult, Seat } from '@mahjong/engine';
import type { SeatInfo, TableSnapshot } from '@mahjong/protocol';

/** Start with the viewer, keeping each score tied to its original seat even at smaller tables. */
export function scoreRows(seats: SeatInfo[], viewer: Seat, deltas: HandResult['deltas'], totals: TableSnapshot['totals']) {
  return seats
    .filter((player) => !player.empty)
    .sort((a, b) => (a.seat - viewer + 4) % 4 - (b.seat - viewer + 4) % 4)
    .map((player) => ({ player, delta: deltas[player.seat], total: totals[player.seat] }));
}
