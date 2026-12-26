import { chooseAction } from '@mahjong/ai-play';
import { apply, createHand, DEFAULT_RULESET, viewFor, type Action } from '@mahjong/engine';
import type { HandHistoryEntry, HandReplay } from '@mahjong/protocol';
import { expect, it } from 'vitest';
import { prepareReplay } from './replay';

function play(seed: number) {
  const config = { ruleSet: DEFAULT_RULESET, seed, baseScore: 1, dealer: 0 as const };
  let state = createHand(config);
  const actions: Action[] = [];
  while (!state.result && actions.length < 300) {
    const move = state.ruleSet.seats.map(seat => chooseAction(viewFor(state, seat), 'beginner', () => 0.5)).find(Boolean);
    if (!move) throw new Error('No legal move');
    actions.push(move);
    state = apply(state, move).state;
  }
  if (!state.result) throw new Error('Hand did not finish');
  const hand = { gameId: 'round', handIndex: 1, mySeat: 0 as const,
    seats: state.ruleSet.seats.map(seat => ({ seat, name: String(seat), isHuman: seat === 0 })) };
  const replay: HandReplay = { ...hand, ...config, actions, commitment: null, salt: null };
  const entry: HandHistoryEntry = { ...hand, reason: state.result.reason, deltas: state.result.deltas, endedAt: 0, myWin: null };
  return { entry, replay, state };
}

it('replays completed hands from deal to settlement without losing the effects of passes', () => {
  const seen = new Set<string>();
  for (const seed of [5, 7]) {
    const { entry, replay, state } = play(seed);
    const { steps } = prepareReplay(entry, replay);
    replay.actions.forEach(a => seen.add(a.type));
    expect(steps[0].state.phase).toBe('swap');
    expect(steps.map(step => step.action)).toEqual([null, ...replay.actions.filter(a => a.type !== 'pass')]);
    expect(steps.at(-1)?.state).toEqual(state);
  }
  for (const type of ['swap', 'dingque', 'discard', 'pass', 'pong', 'kong', 'selfKong', 'hu', 'zimo']) expect(seen).toContain(type);
});

it('rejects a different hand, a truncated log or divergent scores before opening the viewer', () => {
  const { entry, replay } = play(1);
  expect(() => prepareReplay(entry, { ...replay, gameId: 'other' })).toThrow();
  expect(() => prepareReplay(entry, { ...replay, actions: replay.actions.slice(0, -1) })).toThrow();
  expect(() => prepareReplay({ ...entry, deltas: [1, 1, 1, 1] }, replay)).toThrow();
});
