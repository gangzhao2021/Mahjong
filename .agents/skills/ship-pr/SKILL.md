---
name: ship-pr
description: Ship Mahjong repository changes through a verified PR, including 提交, 开 PR, 合并, 上线 and 做完这条. Skip read-only requests. Production deployments and store submissions are separate tasks.
---

# Ship a Mahjong change

Use one PR per independently reversible item. Work from the repository root. Respect explicit limits such as local-only edits or a draft-only PR.

## Start or resume

- Inspect `git status --short --branch` and the diff, including staged and untracked work. Preserve unrelated edits and branches. Use a separate worktree if isolation is needed.
- For a new item, run `git fetch origin` and `git switch --no-track -c <branch> origin/main`. Use `codex/<short-name>` in Codex or `claude/<short-name>` in Claude Code. For follow-ups on your open PR, verify its branch and continue there.
- Identify the observable result and how to verify it. For a policy strength change, measure the baseline before editing.

## Verify the change

Check the requested behavior directly. Add or adjust a regression test when appropriate. Run the following locally and check each exit status. Use `pnpm exec vitest run <path>` for focused iterations.

```sh
pnpm typecheck
pnpm lint
pnpm test
```

- **Admin UI or admin API types** — also run `pnpm admin:build`.
- **Rendered mobile changes** — run the [browser check](../../../apps/mobile/AGENTS.md#verification) and report what you exercised.
- **AI strength** — for `packages/ai-play/src/policy.ts` or changes affecting its decisions, run `pnpm ai:bench 4000 expert:intermediate 11` on both baseline and candidate. Compare net per game and standard error with the same seed and at least 4,000 games each. Investigate timing failures with repeated `pnpm exec vitest run apps/server` runs.

## Open or update the PR

Stage only intended changes. Inspect `git diff --cached` and `git diff --cached --check`. Write an English commit summary and rationale. Include a Co-Authored-By trailer only when supplied by the session.

Push the task branch with `git push -u origin <branch>`. Record the pushed SHA with `git rev-parse HEAD`. Open a new draft PR targeting `main` or update the existing one. Write a Chinese description covering the reason, change, verification, limitations and any numbered review item. End the body with the creating tool's attribution, “Generated with Codex” or “Generated with Claude Code”.

## Check CI and merge

1. Inspect `gh pr view <n> --json author,isCrossRepository,baseRefName,headRefName,headRefOid,isDraft,state,statusCheckRollup`. Verify this is your open PR from the expected repository and branch into `main`. Match the head to the full SHA you pushed. If it moved, review the new commits and repeat verification.
2. Check that revision's results. Expect [CI](../../../.github/workflows/ci.yml) jobs `test` and `deploy` (a Docker smoke test), plus [Mac setup](../../../.github/workflows/setup-mac.yml) job `setup` when its paths match. If checks are missing, cancelled or pending, investigate or wait and recheck later without a polling loop.
3. On failure inspect the logs, fix the cause on the same branch, rerun affected checks and verify CI again after pushing. Never bypass or relax branch protection. Leave GitHub auto-merge off unless requested.
4. Once all applicable checks pass, mark a draft ready with `gh pr ready <n>`. Merge without asking using `gh pr merge <n> --merge --match-head-commit <verified-sha>`. If permission blocks the merge, report the exact command and reason. Never use `--admin`.

## Finish

Confirm the PR merged. When safe, run `git switch main` and `git pull --ff-only origin main`. Delete only the local branch created for this item with `git branch -d -- <branch>` after confirming it still points to the verified SHA and `git merge-base --is-ancestor <branch> main` succeeds. Preserve divergent or busy worktrees.

Report in Chinese with a link and outcome per PR, what passed, what remains unverified and any specific owner action.
