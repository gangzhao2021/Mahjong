import type { DiscardRecord } from '@mahjong/engine';

/** Network snapshots replace arrays even when a seat's visible tiles have not changed. */
export function sameDiscards(a: DiscardRecord[], b: DiscardRecord[]) {
  return a === b || (a.length === b.length && a.every((d, i) => d.tile === b[i].tile && d.claimed === b[i].claimed));
}
