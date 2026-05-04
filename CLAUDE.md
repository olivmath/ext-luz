# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

Standalone VS Code extension for live-class TDD with Solidity / Foundry. The instructor creates a class, the join link is shared, students clone the repo and the prof sees their progress in a side panel in real time. Uses VS Code's native `vscode.tests.createTestController` API (no third-party Test Explorer dependency). Supabase is the backend (Edge Functions + Realtime).

## Commands

| Task | Command |
|---|---|
| Build (`tsc → out/`) | `npm run build` |
| Watch | `npm run watch` |
| Clean (`out/` + `*.vsix`) | `npm run clean` |
| Rebuild | `npm run rebuild` |
| Unit tests (vitest) | `npm test` |
| Smoke (live edge fns) | `npm run smoke` |
| Package `.vsix` | `npm run package` |
| Publish | `npm run publish` (requires `vsce login olivmath`) |

CI runs build + tests on Node 18 and 20 (`.github/workflows/ci.yml`). Push of a `v*` tag triggers `publish.yml` (Marketplace + Open VSX + GitHub Release).

Manual loop in VS Code: `F5` (launch config "Foundry adapter") opens an Extension Development Host pointing at `~/projects/hello`.

## Architecture

```
src/
├── extension.ts            ← activate(): TestController + tree views + auth wiring
├── commands/
│   ├── register.ts         ← register all VS Code commands
│   ├── runRequest.ts       ← TestRunRequest → forge invocation
│   └── sessionFlow.ts      ← join / submit / leave / attention orchestration
├── forge/
│   ├── binary.ts           ← resolves forge from setting > PATH > ~/.foundry/bin/forge
│   ├── discovery.ts        ← `forge test --list --json` → tree
│   ├── runner.ts           ← `child_process.spawn`, streaming, CancellationToken-aware kill
│   ├── parser.ts           ← tolerant forge JSON parser (no sed pipeline)
│   ├── json.ts             ← shape + types
│   └── testMessage.ts      ← TestMessage construction (reason, counterexample, decoded_logs)
├── professor/              ← create class, classroom panel webview, diff viewer, status bar
├── student/                ← clone, fork, submit, request attention, heartbeat
├── auth/                   ← Supabase session + status bar + view label
├── api/                    ← typed client to Supabase Edge Functions
├── realtime/               ← Supabase Realtime subscription wrapper
└── context/                ← workspace heartbeat + cross-window sync
```

Test Explorer integration is via the **native** API: `vscode.tests.createTestController` plus a custom tree view in the activity bar (`ext-luz` container).

### Test ID encoding (load-time → run-time contract)

Tree IDs round-trip back into `forge` CLI flags:

| ID prefix | Example | Forge filter |
|---|---|---|
| `path:` | `path:test/Foo.t.sol` | `--match-path <path>` |
| `contract:` | `contract:test/Foo.t.sol:FooTest` | `--match-path <path> --match-contract <contract>` |
| `test:` | `test:test/Foo.t.sol:FooTest:testBar` | `--match-path … --match-contract … --match-test <test>` |

Changing the format **must** be done in both the discovery emitter and the run-request parser or runs silently no-op.

### Forge invocation

- Binary resolution: `ext-luz.forgeBinary` setting → PATH lookup → `~/.foundry/bin/forge` fallback (`src/forge/binary.ts`).
- Spawn (no shell): `child_process.spawn` with stdout streaming. JSON parsed by a tolerant parser (`src/forge/parser.ts`) — handles compiler banners and warnings inline.
- Cancellation: `CancellationToken` triggers `process.kill('SIGTERM')`. No more "throws on cancel".
- Per-test events emitted from `contract.test_results` after forge exits.

### Backend (Supabase)

- `supabase/functions/` — 8 Edge Functions: `session-create`, `session-join`, `session-get`, `event-attention`, `event-submit`, `event-tests`, `event-typing`, `_shared/`.
- `supabase/migrations/` — schema; latest migration `20260504030000_events_realtime_select.sql` opens anon SELECT on `events` so the prof's realtime subscription receives joined / tests-done.
- The frontend talks to Supabase through `src/api/client.ts` (Edge Functions) + `src/realtime/client.ts` (Realtime). Project ID lives in user memory: `infoyuyekawclobqcmpe`.

### TypeScript build scope

`tsconfig.json` includes `src/**/*.ts`, excludes `tests/` and `vitest.config.ts`. Strict + `noUnusedLocals` + `noImplicitReturns` + `noUncheckedIndexedAccess` + `exactOptionalPropertyTypes` are all on.

### Tests

`tests/*.test.ts` — 10 vitest suites, 112 tests covering `forge` parsing, `tree` IDs, errors, log, fork heuristics, foundry detection, intent matching, heartbeat, and the API client. Vitest config in `vitest.config.ts` (excluded from the published .vsix via `.vscodeignore`).

## Publishing notes

- Publisher: `olivmath`. PAT is cached in the macOS keychain via `vsce login olivmath`.
- Marketplace currently rejects with `suspicious content` — clone-detector flag inherited from the original codebase. Workaround pending: contact MS support or wait for v1.0 with materially different bytecode.
- Open VSX is the alternate distribution route (no clone-detector); workflow ready, needs `OVSX_PAT` secret.
- `.vscodeignore` is the source of truth for what ships. Update it when adding new top-level directories.
<!-- token-policy: v1.0 -->
