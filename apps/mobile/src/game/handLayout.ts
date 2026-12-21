/** Fit the hand including the drawn tile gap, rounded melds and the landscape seat. */
export function handTileWidth(room: number, count: number, drawn: boolean, scale: number, seat = 0, meldTiles = 0, melds = 0) {
  const gaps = count - Number(drawn) + (melds ? 10 + (melds - 1) * 6 : 0);
  const slots = count + (drawn ? 0.4 : 0);
  for (let width = Math.round(54 * scale); width > 12; width--) {
    if (seat + gaps + slots * width + meldTiles * Math.round(width * 0.75) <= room) return width;
  }
  return 12;
}
