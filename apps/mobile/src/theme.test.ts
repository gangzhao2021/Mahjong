import { describe, expect, it } from 'vitest';
import { colors, screenInsets } from './theme';

function luminance(hex: string) {
  const [r, g, b] = hex.slice(1).match(/../g)!.map(pair => {
    const v = parseInt(pair, 16) / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

describe('mobile theme', () => {
  it.each([
    [colors.ink, colors.gold], [colors.ink, colors.secondary], [colors.ink, colors.paper], [colors.muted, colors.paper],
    [colors.light, colors.danger], [colors.light, colors.selected], [colors.disabledInk, colors.disabled],
    [colors.highlight, colors.pine], [colors.subtle, colors.pine], [colors.body, colors.soft],
  ])('keeps %s readable on %s', (foreground, background) => {
    const [low, high] = [luminance(foreground), luminance(background)].sort((a, b) => a - b);
    expect((high + 0.05) / (low + 0.05)).toBeGreaterThanOrEqual(4.5);
  });

  it('reclaims space on the short axis after rotation', () => {
    const portrait = screenInsets(320, 568);
    const landscape = screenInsets(568, 320);
    expect(portrait.paddingHorizontal).toBeLessThan(landscape.paddingHorizontal);
    expect(landscape.paddingVertical).toBeLessThan(portrait.paddingVertical);
  });
});
