# ext-luz

> Live Solidity TDD for VS Code.

ext-luz turns VS Code into a Foundry-powered classroom. The instructor creates a class and shares a link; students open the link, the repo clones, and the failing-test → green-test loop runs in front of the room — same workflow they'll use in the real world.

![Screenshot](https://raw.githubusercontent.com/olivmath/ext-luz/main/img/sample.png)

## Why

Teaching TDD with smart contracts means juggling three things at once: explaining the code, running the tests, and keeping a class of 20+ heads in sync. Most VS Code test runners assume a quiet single-user editor. ext-luz is built for the opposite: a fast, low-noise classroom panel an instructor can drive from the front while every student sees their own panel from their seat.

Built directly on Foundry's `forge test --json`. One `.vsix`, one Foundry workspace, one play button. No third-party adapter to install separately, no GitHub login required for v1 (the backend handles repo plumbing on the prof side).

## Quick start (no setup)

Two demo shortcuts let you exercise the whole UI without any real backend or repo:

| As an instructor | As a student |
|---|---|
| Click the ○ icon → **Create class** → type `admin/test` as the repository | Click the ○ icon → **Join with link** → type `test` as the URL |
| The classroom panel opens with 10 mock students (real GitHub identicons) | A mock session activates — no clone, no auth, no internet needed |

Use these to give yourself a feel for the prof / student split without configuring anything.

## Real usage

### Instructor

1. Click the ○ **ext-luz** icon on the activity bar.
2. Hit **Create class**, type the base repository (e.g. `huntly/cpf-validator`) and a class title.
3. Confirm — the join link is copied to the clipboard and the live-class panel opens, waiting for students.
4. Share the link in chat / on the projector.
5. As students join, they appear in the panel sorted by urgency: anyone who pressed **Pedir atenção** is at the top, then submissions, then in-progress.
6. Submitted students expand into a branch row + a list of changed files; clicking a file opens a side-by-side diff vs `main`.
7. End the class with the `$(stop-circle)` button in the header.

### Student

1. Click the link your instructor sent (or open ext-luz → **Join with link** → paste the URL).
2. Pick a folder where the repo should be cloned.
3. The clone runs, the cloned workspace opens, the ext-luz panel shows your tests.
4. Edit code, run tests, repeat.
5. **Submit** when ready — ext-luz commits the changes on a `student/<sessionId>` branch. (The backend will push it on your behalf in v0.10+.)
6. **Pedir atenção** flips a bell on your status bar so the instructor sees you need help.

## Install

### From a GitHub Release
Grab the latest `.vsix` from <https://github.com/olivmath/ext-luz/releases>, then:
```
code --install-extension ext-luz-X.Y.Z.vsix
```

### From source
```bash
git clone https://github.com/olivmath/ext-luz.git
cd ext-luz
npm install
npm run package
code --install-extension ext-luz-*.vsix
```

### Marketplace
Pending — the first publish was rejected by the Marketplace's clone-detector while the extension's bytecode was still close to the upstream `naps62/foundry-vscode-test-adapter` it forked from. Now that v0.7+ is materially different, re-submission lands with v1.0.

## Requirements

- VS Code ≥ 1.74
- [Foundry](https://book.getfoundry.sh/) (`forge`) on `PATH` or at `~/.foundry/bin/forge`
- `git` on `PATH` (for the student-side clone / commit / push)

## Configuration

| Setting | Default | Description |
|---|---|---|
| `ext-luz.forgeBinary` | `forge` | Binary path or name. Resolved via `PATH` if a bare name; falls back to `~/.foundry/bin/forge`. |
| `ext-luz.forgeArgs` | `[]` | Extra args appended to every `forge test` call (e.g. `["--ffi", "-vvv"]`). |
| `ext-luz.logpanel` | `false` | Diagnostic logs in the `ext-luz` Output channel. |

## Troubleshooting

`forge: not found` — set `ext-luz.forgeBinary` to an absolute path, or add `forge` to `PATH` and restart VS Code.

**Tree empty** — confirm `foundry.toml` is at the workspace root. Toggle `ext-luz.logpanel: true` and check the Output channel for discovery errors.

**Welcome panel still shows after Create class / Join with link** — reload the window (`Cmd+Shift+P` → "Developer: Reload Window"). VS Code occasionally caches the view container state.

**"Submit" doesn't push** — that's expected in v0.8.x. The student-side push goes through the backend in v0.10+. The local commit on `student/<sessionId>` is created so you can inspect / push manually if you need to.

## Roadmap

The standalone test runner (v0.1–v0.3) and the mocked classroom UI (v0.4–v0.8) are done. The remaining sprints wire the front end to the Supabase backend (already scaffolded under `supabase/`).

| Done |
|---|
| ✅ List & run Foundry tests with native VS Code Test API |
| ✅ Failure details (reason, counterexample, decoded logs) + AI-explain link |
| ✅ Cancellation, status icons in the sidebar, source-file ordering |
| ✅ Instructor flow: Create class, classroom panel, mock students, side-by-side diff, status-bar live indicator |
| ✅ Student flow: Join with link, clone, mock submit, request attention |
| ✅ Demo shortcuts (`admin/test`, `test`) for screen-shareable demos |
| ✅ Supabase backend scaffold (schema + 7 edge function stubs) |

| Coming |
|---|
| ⏳ Polished student dashboard (score block, filter, integrated submit/attention buttons) |
| ⏳ Webview migration for the classroom panel (full-width amber row, real columns, pixel-match with [`docs/superpowers/specs/2026-05-04-ext-luz-v1-screens-design.md`](./docs/superpowers/specs/2026-05-04-ext-luz-v1-screens-design.md)) |
| ⏳ `vscode://olivmath.ext-luz/join?id=...` URI handler so links open the join modal directly |
| ⏳ Real backend wiring: prof and student talk to Supabase, classroom updates in real time |
| ⏳ Real submission: the backend creates `student/<id>` branches on the prof's repo via a GitHub App (no GitHub auth required from students) |
| ⏳ End-to-end smoke and Marketplace publish as v1.0 |

See [`SPEC.md`](./SPEC.md) for the original design and [`docs/superpowers/`](./docs/superpowers/) for design specs and implementation plans.

## Contributing

```bash
git clone https://github.com/olivmath/ext-luz.git
cd ext-luz
npm install
npm run watch
```

`F5` in VS Code launches an Extension Development Host. Default workspace target is `~/projects/hello` — change in `.vscode/launch.json`. Reload after code changes with `Cmd+R`.

The Supabase scaffold lives under `supabase/`. See [`supabase/README.md`](./supabase/README.md) for setup, schema, and deploy commands. The backend is independent of the extension — you can hack on either side without touching the other.

## Credits

Forked from [`naps62/foundry-vscode-test-adapter`](https://github.com/naps62/foundry-vscode-test-adapter) by Miguel Palhas. The classroom angle, native API rewrite, professor / student split, and live-tdd direction are new.

## License

MIT — see [LICENSE](./LICENSE).
