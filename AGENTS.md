# Mahjong

Reply to the owner in Chinese, including progress updates and PR descriptions. Write code, comments and commit messages in English.

## Working agreements

- For every repository change, use [`ship-pr`](.agents/skills/ship-pr/SKILL.md) from the start. Verify the result, merge your own PR once CI passes without asking, sync `main` and finish related follow-ups. Leave the repository unchanged when asked only for an explanation, plan or review.
- Resolve routine problems within scope. If CI cannot be fixed or a step needs the owner (legal decisions, product trade-offs or real-device tests), finish independent work and report the specific blocker. See [release checklist](docs/release-checklist.md) for outstanding human steps.
- Keep the Mahjong brand generic. Sichuan is one ruleset. Follow [naming conventions](docs/naming.md) for names and copy.

## Working in the monorepo

- Run commands from the repository root with Node 22 (as in CI) and the pnpm version in `package.json`. For a fresh checkout use `pnpm install --frozen-lockfile`. See [README](README.md) for setup and package layout.
- Before changing `apps/mobile`, read [its local instructions](apps/mobile/AGENTS.md), even when starting from the root. For local play, run `pnpm server` and `pnpm mobile:web` in separate terminals.
- `apps/server` owns live game state. Clients, gameplay AI and dialogue use the seat's `HandView` from `packages/engine/src/view.ts`. Keep concealed tiles out of LLM prompts. For wire changes, check `packages/protocol` and both ends of the connection.
