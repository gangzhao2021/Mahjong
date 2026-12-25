/**
 * Post-game review (复盘): for each of my discards in a replayed hand, compare
 * what I threw with the most efficient discard — fewest tiles from ready
 * (向听), then the most useful draws left (进张) — and flag the clear misses.
 */
import { rankDiscards } from '@mahjong/ai-play';
import { suitOf, viewFor, type Action, type HandState, type Seat, type Tile } from '@mahjong/engine';

export interface ReviewNote {
  /** Index of the replay step where the discard happened. */
  step: number;
  played: Tile;
  better: Tile;
  /** 'shanten': the discard moved the hand further from ready; 'acceptance': same distance, clearly fewer useful draws. */
  kind: 'shanten' | 'acceptance';
  playedAcceptance: number;
  betterAcceptance: number;
}

/** Fewer useful draws than this (and at least a quarter fewer) counts as a clear miss. */
const MIN_ACCEPTANCE_GAP = 4;

type Steps = readonly { state: HandState; action: Action | null }[];

function reviewStep(steps: Steps, seat: Seat, i: number): ReviewNote | undefined {
  const action = steps[i].action;
  if (action?.type !== 'discard' || action.seat !== seat) return;
  const view = viewFor(steps[i - 1].state, seat);
  const me = view.players[seat];
  const candidates = view.legal.discard ?? [];
  // Forced void-suit discards are not a choice worth reviewing.
  if (candidates.length < 2 || candidates.every((t) => suitOf(t) === me.voidSuit)) return;
  const ranked = rankDiscards(view, candidates, 'beginner').sort((a, b) => a.shanten - b.shanten || b.acceptance - a.acceptance);
  const best = ranked[0];
  const played = ranked.find((r) => r.tile === action.tile);
  if (!played || played.tile === best.tile) return;
  if (played.shanten > best.shanten) {
    return { step: i, played: played.tile, better: best.tile, kind: 'shanten', playedAcceptance: played.acceptance, betterAcceptance: best.acceptance };
  } else if (best.acceptance - played.acceptance >= MIN_ACCEPTANCE_GAP && played.acceptance <= best.acceptance * 0.75) {
    return { step: i, played: played.tile, better: best.tile, kind: 'acceptance', playedAcceptance: played.acceptance, betterAcceptance: best.acceptance };
  }
}

export function reviewHand(steps: Steps, seat: Seat): ReviewNote[] {
  const notes: ReviewNote[] = [];
  for (let i = 1; i < steps.length; i++) {
    const note = reviewStep(steps, seat, i);
    if (note) notes.push(note);
  }
  return notes;
}

/** Let the replay mount first. Yield between decisions once the frame budget is spent. */
export function scheduleReview(steps: Steps, seat: Seat, complete: (notes: ReviewNote[]) => void) {
  let index = 1;
  const notes: ReviewNote[] = [];
  const work = () => {
    const until = performance.now() + 4;
    while (index < steps.length) {
      const note = reviewStep(steps, seat, index++);
      if (note) notes.push(note);
      if (performance.now() >= until) break;
    }
    if (index < steps.length) frame = requestAnimationFrame(work);
    else complete(notes);
  };
  let frame = requestAnimationFrame(work);
  return () => cancelAnimationFrame(frame);
}
