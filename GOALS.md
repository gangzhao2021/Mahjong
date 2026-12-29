# Mahjong success criteria

The project succeeds when a player can enjoy a fair game with recognizable opponents, recover from interruptions and trust the result. Use the relevant rows for each change, including affected boundaries. These are acceptance criteria, not a claim that every environment has passed. Apply [principles](PRINCIPLES.md) in order.

## Project goals

| ID | Observable outcome | Evidence to collect |
| --- | --- | --- |
| G1 · Trust (P1, P2) | Only authorized information reaches each player, model and account. A game has one authoritative outcome. | Inspect redacted seat views and synthetic prompts, switch accounts and compare settlement with a replay when affected. |
| G2 · Continuous play (P3, P4) | A player can start, act, recover, settle and leave without a duplicate game, blocked turn or pressure to keep playing. | Reproduce the affected journey. For game flow changes, follow a complete hand through results and exit. Record room, phase and balances around interruptions using test data. |
| G3 · Maintainable delivery (P5) | A reviewer can reproduce the decision and tell what remains unverified. | Cite the baseline, chosen alternative, revision and results. For documentation, follow the links, check commands and defaults against their sources and walk through a representative task. |

## Subsystem goals

| ID | Pass condition | Verification starting point |
| --- | --- | --- |
| G4 · Engine and protocol (P2) | Legal actions, scoring and replay agree for the active ruleset. Other seats cannot see hidden hands or concealed kong identities during play. | Run [engine tests](packages/engine/test) with a fixed seed. Compare the [seat view](packages/engine/src/view.ts), [wire types](packages/protocol/src/index.ts) and both endpoints for changed messages. |
| G5 · Rooms and economy (P2, P3) | Concurrent starts produce one game. A reconnect within the supported window restores the right table. Restart or retry cannot duplicate a payout or unlock. | Exercise [server](apps/server/test/server.test.ts), [restart](apps/server/test/restart.test.ts) and [reconciliation](apps/server/test/reconcile.test.ts) cases. Compare game IDs, action counts and receipts. |
| G6 · Gameplay AI (P2, P4) | Moves are legal and use only seat-visible information. Difficulty and defense fit the ruleset. Changing conversation alone does not alter play with the same seed and actions. | Run [policy cases](packages/ai-play/test/ai.test.ts) and [dialogue independence tests](apps/server/test/talk.test.ts). For strength changes follow the paired benchmark in [ship-pr](.agents/skills/ship-pr/SKILL.md). Report net per game and standard error for both revisions, including uncertainty. |
| G7 · Characters and memory (P1, P4) | Characters answer the intended player in a distinct voice, follow topic changes and distinguish hands, winners and payers. Private quotes stay with the right relationship. Reset or deleted memories stay out of recall. | Compare the same fictional question and follow-up across characters. Trace a multi-hand conversation through restart and a friend room. Check [memory tests](apps/server/test/memory.test.ts) and [dialogue tests](packages/dialogue/test). Label model samples separately from deterministic tests. |
| G8 · Live conversation (P2–P4) | The game advances during model failure. A superseded line or late result never resurfaces. Each still-relevant response can fall back once. Avoid adjacent identical question templates when alternatives exist. Respect quiet mode and request budgets. | Run [timing tests](apps/server/test/talk.test.ts). Inject overlapping requests, timeout, disconnect and recovery. Trace request, model completion, server send and visible bubble separately. Count stale, duplicate and missing lines. |
| G9 · Mobile experience (P3, P4) | On supported layouts, players can read and act without accidental input. The keyboard leaves the recipient and send action reachable. Chat remains accessible at results. | Follow [mobile verification](apps/mobile/AGENTS.md#verification). Capture portrait and short landscape in affected languages. For native behavior record platform, keyboard, rotation and reconnect steps using the [device checklist](docs/device-testing.md). |
| G10 · Accounts and operations (P1–P3) | Consent gates session restoration and reporting. Sign-out isolates accounts. Admin actions require authorization. Each region's release and recovery claims have matching evidence. | Use [account isolation](apps/server/test/accountIsolation.test.ts), [admin](apps/server/test/admin.test.ts) and [retention](apps/server/test/retention.test.ts) tests. Follow [deployment](docs/deploy.md) and [regional release checks](docs/release-checklist.md) for operational work. Identify pending sign-offs and device checks. |

## Timing and audit evidence

At repository defaults, [dialogue configuration](apps/server/config/dialogue.json) allows 14 model requests per hand, at most two speakers per trigger, a 6,000 ms generation timeout and an eight-action relevance window. [TableTalk](apps/server/src/talk.ts) spaces displayed AI lines by at least 1,200 ms and expires them at 8,000 ms. Check effective settings before comparing runs. Generation timeout bounds waiting for a result. It does not guarantee cancellation or a visible reply by that time.

| Audit rounds | Reproduction to keep | Related changes |
| --- | --- | --- |
| 1–2 | Start twice, switch accounts, exit a lesson and use English claim controls on a small screen. | [Concurrent starts](https://github.com/gangzhao2021/Mahjong/pull/89), [sessions](https://github.com/gangzhao2021/Mahjong/pull/90), [controls](https://github.com/gangzhao2021/Mahjong/pull/92) |
| 3–4 | Compare defense against an active winner and a retired one. Inspect concealed kongs, shared request limits and directed follow-ups. | [Hidden information](https://github.com/gangzhao2021/Mahjong/pull/94), [defense](https://github.com/gangzhao2021/Mahjong/pull/95), [budget](https://github.com/gangzhao2021/Mahjong/pull/96), [context](https://github.com/gangzhao2021/Mahjong/pull/97) |
| 5–6 | Replay real payer relationships with fictional seats, isolate friend chat, then compare moves and reactions across hands. | [Memory](https://github.com/gangzhao2021/Mahjong/pull/98), [friend rooms](https://github.com/gangzhao2021/Mahjong/pull/99), [randomness](https://github.com/gangzhao2021/Mahjong/pull/102), [wins](https://github.com/gangzhao2021/Mahjong/pull/106) |
| 7–8 | Change topic mid-request, rotate while composing, disconnect, reopen chat from settlement. | [Timing](https://github.com/gangzhao2021/Mahjong/pull/107), [keyboard](https://github.com/gangzhao2021/Mahjong/pull/111), [results](https://github.com/gangzhao2021/Mahjong/pull/112) |
| 9 | Delay model delivery beyond timeout, then remove the delay. Verify one fallback per relevant reply and normal conversation after recovery. | [Weak network](https://github.com/gangzhao2021/Mahjong/pull/113) |

Round 9 used three complete hands on an iPhone simulator. Of 14 Codex calls, 13 returned with a median generation time of 3.637 seconds and one was deliberately stopped. Five delayed results were suppressed. This historical sample excludes injected delay from generation time and establishes no production latency target.
