# ext-luz

> Live Solidity TDD for VS Code.

ext-luz turns VS Code into a Foundry-powered classroom. Open a Solidity workspace, click play, and the failing-test → green-test loop happens in front of your students — same workflow they'll use in the real world. No IDE clutter, no third-party adapter to install separately.

![Screenshot](https://raw.githubusercontent.com/olivmath/ext-luz/main/img/sample.png)

## Why

Teaching TDD with smart contracts means juggling three things at once: explaining the code, running the tests, and keeping a class of 20+ heads in sync. Most VS Code test runners assume a quiet single-user editor. ext-luz is built for the opposite: a fast, low-noise test panel a class can follow from the back of the room.

Built directly on Foundry's `forge test --json`. One `.vsix`, one Foundry workspace, one play button.

## Install

### Marketplace
```
code --install-extension olivmath.ext-luz
```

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

## Requirements

- VS Code ≥ 1.74
- Foundry (`forge`) on `PATH` or at `~/.foundry/bin/forge`

## Usage

1. Open a folder with `foundry.toml` at the root.
2. Click the **ext-luz** icon (○) on the activity bar.
3. Click play on any test — or use VS Code's native **Testing** view.

That's it. Same flow students will use when they `forge test` from a terminal — nothing to unlearn.

## Configuration

| Setting | Default | Description |
|---|---|---|
| `ext-luz.forgeBinary` | `forge` | Binary path or name. Resolved via `PATH` if a bare name; falls back to `~/.foundry/bin/forge`. |
| `ext-luz.forgeArgs` | `[]` | Extra args appended to every `forge test` call (e.g. `["--ffi", "-vvv"]`). |
| `ext-luz.logpanel` | `false` | Diagnostic logs in the `ext-luz` Output channel. |

## Troubleshooting

`forge: not found` — set `ext-luz.forgeBinary` to an absolute path, or add `forge` to `PATH` and restart VS Code.

Tree empty — confirm `foundry.toml` is at the workspace root. Toggle `ext-luz.logpanel: true` and check the Output channel.

## Roadmap

ext-luz today is the standalone test runner. The bigger picture is **live-tdd**: the same VS Code window plus a way for an instructor to share a session, watch students code in real time, and accept submissions inline. See [`SPEC.md`](./SPEC.md).

- [x] List & run tests
- [x] Failure details (reason, counterexample, decoded logs)
- [x] Cancellation
- [x] Native VS Code Test API (no third-party adapter dependency)
- [ ] Failure location (line in editor)
- [ ] Instructor session — share link, watch students live
- [ ] Student panel — submit, request attention
- [ ] Backend (Supabase) — sessions, identicons, scores

## Contributing

```bash
git clone https://github.com/olivmath/ext-luz.git
cd ext-luz
npm install
npm run watch
```

`F5` in VS Code launches an Extension Development Host. Default workspace target is `~/projects/hello` — change in `.vscode/launch.json`. Reload after code changes with `Cmd+R`.

## Credits

Forked from [`naps62/foundry-vscode-test-adapter`](https://github.com/naps62/foundry-vscode-test-adapter). The classroom angle, native API rewrite, and live-tdd direction are new.

## License

MIT — see [LICENSE](./LICENSE).
