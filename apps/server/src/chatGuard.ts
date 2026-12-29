/**
 * Per-player chat rate limits and violation tracking (PRD §7.1). Rates and
 * violation counts live in memory; the lobby stores a suspension once it starts.
 */
import type { ChatRejection } from '@mahjong/protocol';
import type { ChatLimits } from './dialogueConfig';

interface PlayerChatState {
  sent: number[];
  violations: number[];
  suspendedUntil: number;
}

export class ChatGuard {
  private players = new Map<string, PlayerChatState>();
  private nextSweep = 0;

  constructor(
    private readonly limits: ChatLimits,
    private readonly now: () => number = Date.now,
  ) {}

  private state(playerId: string): PlayerChatState {
    // Keep enforcement across reconnects. Sweep on activity instead of holding
    // one timer per player or retaining every player for the server's lifetime.
    const now = this.now();
    if (now >= this.nextSweep) {
      this.nextSweep = now + 60_000;
      for (const [id, state] of this.players) {
        if (state.suspendedUntil > now) continue;
        if ((state.sent.at(-1) ?? -Infinity) > now - 60_000) continue;
        if ((state.violations.at(-1) ?? -Infinity) > now - this.limits.violationWindowMs) continue;
        this.players.delete(id);
      }
    }
    let s = this.players.get(playerId);
    if (!s) this.players.set(playerId, (s = { sent: [], violations: [], suspendedUntil: 0 }));
    return s;
  }

  /** Checks whether the player may send now; records the attempt if allowed. */
  admit(playerId: string): ChatRejection | null {
    const s = this.state(playerId);
    const now = this.now();
    if (now < s.suspendedUntil) return 'suspended';
    s.sent = s.sent.filter((t) => now - t < 60_000);
    const last = s.sent[s.sent.length - 1] ?? -Infinity;
    if (now - last < this.limits.minIntervalMs || s.sent.length >= this.limits.perMinute) return 'rateLimited';
    s.sent.push(now);
    return null;
  }

  /** Records a blocked message; after too many in the window, suspends chat and returns until when. */
  violation(playerId: string): number | null {
    const s = this.state(playerId);
    const now = this.now();
    s.violations = s.violations.filter((t) => now - t < this.limits.violationWindowMs);
    s.violations.push(now);
    if (s.violations.length >= this.limits.violationsBeforeSuspension) {
      s.suspendedUntil = now + this.limits.suspensionMs;
      s.violations = [];
      return s.suspendedUntil;
    }
    return null;
  }

  /** Brings back a stored suspension when the player connects. */
  restore(playerId: string, until: number): void {
    this.state(playerId).suspendedUntil = until;
  }

  lift(playerId: string): void {
    const s = this.state(playerId);
    s.suspendedUntil = 0;
    s.violations = [];
  }

  isSuspended(playerId: string): boolean {
    return this.now() < this.state(playerId).suspendedUntil;
  }
}
