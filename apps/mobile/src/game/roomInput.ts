/** Keep leading zeros and allow spaces or a dash in a pasted room number. */
export function roomCode(raw: string): string | null {
  const code = raw.replace(/[\s-]/g, '');
  return /^\d{6}$/.test(code) ? code : null;
}

/** Zero opts out of coins. A cleared or malformed field must not change the stake. */
export function roomBase(raw: string, max: number): number | null {
  const n = Number(raw);
  return /^\d+$/.test(raw) && Number.isSafeInteger(n) && n <= max ? n : null;
}
