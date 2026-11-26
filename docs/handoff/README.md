# Hand-off

| File | Who reads it |
|---|---|
| `CONTRACT.md` | Both agents. The only seam between them (API shapes + `@lomi/contracts` source). |
| `BACKEND.md` | Backend agent: api, worker, packages, compose, README. |
| `FRONTEND.md` | Frontend agent: `apps/web/src`, plus the README `## Frontend` section. |

Full design rationale: the approved plan (architecture, decisions, and why) is summarised in BACKEND.md. The official brief is `docs/BRIEF.md` (moved from the root README, unchanged), which stays the source of truth.

## Scaffold (run once, before starting the agents)
Done: root `package.json` / `pnpm-workspace.yaml` / `turbo.json`, `apps/web` (create-vite, react-ts), `apps/api` (create-hono, nodejs), and empty `package.json` stubs for `apps/worker` and `packages/{contracts,domain,db,extraction}`.

## Running two agents in parallel
```sh
git worktree add ../tha-backend  -b feat/backend
git worktree add ../tha-frontend -b feat/frontend
# terminal 1
cd ../tha-backend  && claude "Read docs/handoff/BACKEND.md and docs/handoff/CONTRACT.md, then start at step 1."
# terminal 2
cd ../tha-frontend && claude "Read docs/handoff/FRONTEND.md and docs/handoff/CONTRACT.md. Use MSW mocks until feat/backend lands packages/contracts."
```
Merge `feat/backend` first (it owns `packages/contracts`, compose, Docker), then `feat/frontend`. Directory ownership doesn't overlap, so conflicts should be limited to `pnpm-lock.yaml`; regenerate it with `pnpm install`.

Session logs from every agent (`~/.claude/projects/<folder>/*.jsonl`, or `/export`) go in one **public** gist, one file per session.
