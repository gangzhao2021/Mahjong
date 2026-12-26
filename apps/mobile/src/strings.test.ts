import { afterEach, describe, expect, it } from 'vitest';
import { formatDate, formatDateTime, formatTime, formatNumber, formatDelta, setLocale, T } from './strings';

describe('date and time formatting', () => {
  const at = new Date(2026, 9, 5, 9, 7, 30).getTime(); // 5 Oct 2026, 09:07:30 local time

  afterEach(() => setLocale('zh'));

  it('follows the game language, not the device', () => {
    setLocale('zh');
    expect(formatDateTime(at)).toBe('2026/10/5 09:07');
    setLocale('en');
    expect(formatDateTime(at)).toBe('Oct 5, 2026 09:07');
  });

  it('always gives a 24-hour HH:mm time', () => {
    expect(formatTime(at)).toBe('09:07');
    expect(formatTime(new Date(2026, 0, 1, 21, 0).getTime())).toBe('21:00');
    expect(formatDate(new Date(2026, 0, 1).toISOString())).toBe('2026/1/1');
  });

  it('does not expose invalid date fragments', () => {
    setLocale('en');
    expect(formatDateTime('bad')).toBe('—');
    expect(formatTime(NaN)).toBe('—');
  });
});

describe('localized quantities', () => {
  afterEach(() => setLocale('zh'));

  it('keeps grouped balances and signs consistent across switches', () => {
    expect(formatNumber(1234567890)).toBe('1,234,567,890');
    expect(formatDelta(-0)).toBe('0');
    expect(T.handCoins(1234)).toBe('本局金币 +1,234');
    setLocale('en');
    expect(T.handCoins(-1234)).toBe('This hand -1,234 coins');
    expect(T.record.together(1)).toBe('1 hand together');
    expect(T.timeLeft(1)).toBe('1 second left');
    expect(T.gameCoins(-1)).toBe('This game -1 coin');
    expect(T.needMore(1)).toBe('Need 1 more coin');
    expect(T.tileSpoken(3, 2)).toBe('3 Dots');
    setLocale('zh');
    expect(T.tileSpoken(3, 2)).toBe('三筒');
    expect(T.achievements.claim(12500)).toBe('领取 12,500');
  });
});
