import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';

const read = (name: string) => readFileSync(new URL('../apps/mobile/' + name, import.meta.url));

test('launcher artwork has the right dimensions and transparency for each surface', () => {
  const { expo } = JSON.parse(read('app.json').toString());
  const adaptive = expo.android.adaptiveIcon;
  const [, splash] = expo.plugins.find(([name]: string[]) => name === 'expo-splash-screen');
  expect(splash.backgroundColor).toBe(adaptive.backgroundColor);
  const check = (file: string, size: number, alpha: boolean) => {
    const png = read(file);
    expect(png.toString('ascii', 1, 4)).toBe('PNG');
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([size, size]);
    expect(png[25]).toBe(alpha ? 6 : 2);
  };
  check(expo.icon, 1024, false);
  check(expo.web.favicon, 48, false);
  check(adaptive.backgroundImage, 1024, false);
  check(adaptive.foregroundImage, 1024, true);
  check(adaptive.monochromeImage, 1024, true);
  check(splash.image, 1024, true);
});
