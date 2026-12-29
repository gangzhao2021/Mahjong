# Mahjong

Reply to the owner in Chinese, including progress updates and PR descriptions. Write code, comments and commit messages in English.

## Working agreements

- For every repository change, use [`ship-pr`](.agents/skills/ship-pr/SKILL.md) from the start. Verify the result, merge your own PR once CI passes without asking, sync `main` and finish related follow-ups. Leave the repository unchanged when asked only for an explanation, plan or review.
- Keep the Mahjong brand generic. Sichuan is one ruleset. Follow [naming conventions](docs/naming.md) for names and copy.

## Decisions and verification

1. Before architecture or trade-off decisions, read [PRINCIPLES.md](PRINCIPLES.md) in priority order. Check [GOALS.md](GOALS.md) for the relevant project and subsystem goals. Identify the observable change and how to test it.
2. Before implementation, investigate the current revision and real constraints. Reproduce the issue or measure the existing path with a focused test, trace, benchmark or document check. Record the baseline and environment. Distinguish historical samples from current observations.
3. Compare feasible options, including keeping the current behavior, against the same goals and measurements. Surface failure modes, cost and uncertainty. Recommend whether to build, simplify or drop the change. State which principle drove each choice and why.
4. Resolve routine issues within scope. Escalate a decision to the owner only when principles conflict or a change is irreversible. Explain the competing consequences and your recommendation. Continue independent work and report concrete blockers, including unavailable devices or unresolved CI. Keep required human steps visible in the [release checklist](docs/release-checklist.md).
5. Before marking work complete, list each relevant goal by ID with its outcome and concrete evidence (test result, metric, screenshot or reproduction). Explicitly name anything unverified and why. Separate browser, simulator and physical-device observations, and distinguish simulated providers from real model calls.

## Working in the monorepo

- Run commands from the repository root with Node 22 (as in CI) and the pnpm version in `package.json`. For a fresh checkout use `pnpm install --frozen-lockfile`. See [README](README.md) for setup and package layout.
- Before changing `apps/mobile`, read [its local instructions](apps/mobile/AGENTS.md), even when starting from the root. For local play, run `pnpm server` and `pnpm mobile:web` in separate terminals.
- `apps/server` owns live game state. Clients, gameplay AI and dialogue use the seat's `HandView` from `packages/engine/src/view.ts`. Keep concealed tiles out of LLM prompts. For wire changes, check `packages/protocol` and both ends of the connection.
