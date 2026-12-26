import { apply, createHand, type Action, type HandState } from '@mahjong/engine';
import type { HandHistoryEntry, HandReplay } from '@mahjong/protocol';

/** Reconstruct before opening the screen so a bad or incompatible log can be retried. */
export function prepareReplay(entry: HandHistoryEntry, replay: HandReplay) {
  if (entry.gameId !== replay.gameId || entry.handIndex !== replay.handIndex || entry.mySeat !== replay.mySeat) {
    throw new Error('Replay belongs to another hand');
  }
  const { ruleSet, baseScore, seed, dealer } = replay;
  let state = createHand({ ruleSet, baseScore, seed, dealer });
  const steps: { state: HandState; action: Action | null }[] = [{ state, action: null }];
  for (const action of replay.actions) {
    state = apply(state, action).state;
    // Passing may resolve the discard, draw a tile or end the hand.
    if (action.type === 'pass') steps[steps.length - 1].state = state;
    else steps.push({ state, action });
  }
  const result = state.result;
  if (!result || result.reason !== entry.reason || result.deltas.some((delta, i) => delta !== entry.deltas[i])) {
    throw new Error('Replay does not match the recorded result');
  }
  return { replay, steps };
}
