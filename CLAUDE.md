# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

VS Code extension that bridges [Foundry](https://book.getfoundry.sh/) Solidity test suites into the [Test Explorer UI](https://marketplace.visualstudio.com/items?itemName=hbenl.vscode-test-explorer) extension. Status: early beta. Hard dependency on the `hbenl.vscode-test-explorer` extension (declared in `extensionDependencies`).

## Commands

| Task | Command |
|---|---|
| Build (tsc → `out/`) | `npm run build` |
| Watch | `npm run watch` |
| Clean (`out/` + `*.vsix`) | `npm run clean` |
| Rebuild | `npm run rebuild` |
| Package `.vsix` | `npm run package` (requires `vsce`) |
| Publish to Marketplace | `npm run publish` |

No lint, no test suite. The extension itself has no automated tests — manual test loop is via the `Foundry adapter` launch config (`F5` in VS Code), which spawns an Extension Development Host pointing at `~/projects/hello` as the workspace.

## Architecture

Three-file pipeline, each layer one step further from VS Code's API:

```
main.ts          → registers TestAdapterRegistrar with the test-explorer hub
  └─ adapter.ts  → FoundryAdapter implements TestAdapter (load/run/cancel)
       └─ forge.ts → shells out to `forge` and translates JSON ↔ test events
```

### Test ID encoding (load-time → run-time contract)

`forge.ts` encodes hierarchy into colon-delimited IDs that round-trip back into `forge` CLI flags:

| ID prefix | Example | Forge filter |
|---|---|---|
| `root` | `root` | (no filter — run all) |
| `path:` | `path:test/Foo.t.sol` | `--match-path <path>` |
| `contract:` | `contract:test/Foo.t.sol:FooTest` | `--match-path <path> --match-contract <contract>` |
| `test:` | `test:test/Foo.t.sol:FooTest:testBar` | `--match-path … --match-contract … --match-test <test>` |

Changing the ID format **must** be done in both `loadTests` (emitter side) and `runSingleCase` (parser side) or the run will silently no-op.

### Forge invocation quirks

- Hardcoded binary path: `~/.foundry/bin/forge`. Not configurable.
- Shell pipeline: `forge … --json | sed -n -e '/^{/p'` — strips non-JSON noise (compiler warnings, banners) before `JSON.parse`. If forge ever emits multiple `{`-prefixed lines or pretty-prints JSON across lines, this will break.
- `runTests` fires `running` events per ID, then `runSingleCase` shells out and emits `passed`/`failed` per test from `contract.test_results`. There is no streaming — results land all at once when forge exits.

### TypeScript build scope

`tsconfig.json` `include` is just `["src/main.ts"]`. The compiler picks up `adapter.ts` and `forge.ts` only via transitive imports — orphan files (no path from `main.ts`) won't compile. Strict mode is on; `noUnusedLocals` and `noImplicitReturns` enforced.

## Known gaps (from README TODOs)

Test failure details, debug support, and CLI integration cleanup are not implemented. `cancel()` throws — there's no child-process tracking, so a long-running test run can't be aborted mid-flight.

<!-- token-policy: v1.0 -->
