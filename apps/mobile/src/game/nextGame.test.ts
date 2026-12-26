import { DEFAULT_RULESET } from '@mahjong/engine';
import { describe, expect, it } from 'vitest';
import { nextGameOptions } from './nextGame';

describe('nextGameOptions', () => {
  const table = { handsPerGame: 4, view: { ruleSet: DEFAULT_RULESET } };
  const practiceDefault = { tableId: 'practice' };

  it('goes back to the public table the game was at', () => {
    expect(nextGameOptions({ ...table, stake: { kind: 'public', tableId: 'low', name: '初级场', baseScore: 10, multiplier: 1 } }, practiceDefault, 'expert')).toEqual({ tableId: 'low' });
  });

  it('keeps the chosen AI level at the practice table', () => {
    const practice = { kind: 'public' as const, tableId: 'practice', name: '练习场', baseScore: 0, multiplier: 0 };
    expect(nextGameOptions({ ...table, stake: practice }, practiceDefault, 'expert')).toEqual({ tableId: 'practice', aiLevel: 'expert' });
    expect(nextGameOptions({ ...table, stake: practice }, practiceDefault, null)).toEqual({ tableId: 'practice' });
  });

  it('restores the private stake and variants instead of starting practice after a reload', () => {
    const stake = { kind: 'private' as const, name: 'Private', baseScore: 25, multiplier: 1 };
    const ruleSet = { ...DEFAULT_RULESET, xueliu: true, maxFan: 6,
      enabledPatterns: { ...DEFAULT_RULESET.enabledPatterns, menQing: true, zhongZhang: true } };
    const next = nextGameOptions({ stake, handsPerGame: 8, view: { ruleSet } }, practiceDefault, 'expert');
    expect(next).toMatchObject({ private: { baseScore: 25, handsPerGame: 8, rules: { xueliu: true, maxFan: 6, menQingZhongZhang: true } } });
    expect(next.tableId).toBeUndefined();
    expect(next.aiLevel).toBeUndefined();
  });

  it('keeps a private practice AI choice and the zero stake', () => {
    const stake = { kind: 'private' as const, name: 'Private', baseScore: 0, multiplier: 0 };
    const last = { private: { baseScore: 0, handsPerGame: 4 }, aiLevel: 'beginner' as const };
    expect(nextGameOptions({ ...table, stake }, last, 'expert')).toMatchObject(last);
    expect(nextGameOptions({ ...table, stake: { ...stake, aiLevel: 'expert' } }, practiceDefault, null).aiLevel).toBe('expert');
    expect(nextGameOptions({ ...table, stake: { ...stake, aiLevel: null } }, last, 'expert').aiLevel).toBeUndefined();
  });
});
