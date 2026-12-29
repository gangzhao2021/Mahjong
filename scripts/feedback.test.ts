import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';

test.each([
  ['draw', 3, 15, 0.42],
  ['discard', 3, 7, 0.7],
  ['pong', 1, 5, 0.76],
  ['tap', 1, 2, 0.3],
  ['tick', 1, 2, 0.38],
] as const)('%s feedback starts promptly and leaves headroom', (name, count, ms, limit) => {
  const variants = new Set<string>();
  for (let i = 1; i <= count; i++) {
    const file = name + (count === 1 ? '' : i) + '.wav';
    const wav = readFileSync(new URL('../apps/mobile/assets/sounds/' + file, import.meta.url));
    expect(wav.toString('ascii', 0, 4)).toBe('RIFF');
    expect(wav.readUInt16LE(20)).toBe(1);
    expect(wav.readUInt16LE(22)).toBe(1);
    expect(wav.readUInt16LE(34)).toBe(16);
    expect(wav.readUInt32LE(40)).toBe(wav.length - 44);
    const rate = wav.readUInt32LE(24);
    expect(rate).toBe(44100);
    const samples = Array.from({ length: (wav.length - 44) / 2 }, (_, j) => Math.abs(wav.readInt16LE(44 + j * 2)));
    const peak = Math.max(...samples);
    expect(peak).toBeGreaterThan(0.2 * 32767);
    expect(peak).toBeLessThan(limit * 32767);
    expect(samples.findIndex(x => x >= peak / 2) * 1000 / rate).toBeLessThan(ms);
    expect(samples.at(-1)).toBe(0);
    variants.add(wav.subarray(44).toString('base64'));
  }
  expect(variants.size).toBe(count);
});
