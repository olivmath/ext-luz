# Changelog

All notable changes to **ext-luz** are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.5.1] — 2026-05-04

### Changed
- Welcome view in the ext-luz panel dropped the "open a folder with `foundry.toml`" hint and the `Open Folder` button. The panel is now session-first: a single "Join a class session" call to action, plus a one-click route to professor mode for instructors.

### Added
- `ext-luz.toggleMode` command — flips `ext-luz.mode` between `student` and `professor`. Available from:
  - The view title bar (both Student and Classroom views) via the swap icon ($(arrow-swap))
  - Inside the welcome view as "Switch to professor mode"
  - The command palette
- Notification confirms the new mode after toggling.

## [0.5.0] — 2026-05-04

### Added — Professor mode (mocked)

ext-luz now ships the front-end of the instructor experience. Real
classroom data streams in from the backend in v0.7+; this release lets
the instructor walk the panel and the diff flow against ten fake
students backed by real GitHub identicons.

- New setting `ext-luz.mode` with values `student` (default) and `professor`. Switching mode swaps the ext-luz sidebar between the test tree and the **Classroom** panel.
- Classroom panel: ten mock students (real GitHub usernames so identicons render: `octocat`, `torvalds`, `defunkt`, …) with weighted-random statuses (`typing`, `tests-running`, `tests-done`, `attention-requested`, `submitted`), pass/total, score (0–10) and last-activity timestamp.
- Sort order biases toward attention: `attention-requested` first, `submitted` second, `tests-running`/`typing` next, idle states last.
- Submitted students expand into a list of mock changed files. Clicking a file opens a side-by-side `vscode.diff` against the original. Backed by a custom `extluz-mock://` `TextDocumentContentProvider` so no temp files are created.
- Title bar refresh button regenerates the mock classroom (useful for demos).

### Added — Architecture
- New folder `src/professor/` — `mockData.ts`, `panel.ts`, `diff.ts`.
- New commands: `ext-luz.classroom.refresh`, `ext-luz.openStudentDiff` (the latter is hidden from the command palette since it requires arguments).

### Changed
- The student test tree view (`ext-luz.testTree`) is now declared `when: ext-luz.mode != 'professor'`; the new `ext-luz.classroomTree` view takes its place when `ext-luz.mode == 'professor'`. The activity-bar icon and panel remain the same — only the contents swap.

### Notes
- v0.5.0 still does no backend work. `ext-luz.mode` is per-window and must be flipped manually via settings — auto-detection from session metadata lands with the backend in v0.7+.

## [0.4.1] — 2026-05-04

### Added
- Join Session now prompts for a **parent folder** before cloning, instead of forcing `~/ext-luz-sessions/`. The folder picker still defaults to `~/ext-luz-sessions/` so the previous behaviour is one Enter away — but students can drop the clone next to their existing projects when they prefer.

## [0.4.0] — 2026-05-03

### Added — Student session flow (mocked)

ext-luz now ships the front-end pieces of the live-tdd student experience.
Backend wiring (real session validation, GitHub App push, instructor sync)
is still ahead — this release lets a student walk through the full flow
locally so the UX can be exercised before the backend lands.

- **Join a class session**: `ext-luz.joinSession` — pastes a Foundry repo URL into an input box, `git clone`s it under `~/ext-luz-sessions/<repo>-<sessionId>` (with progress notification), and offers to open the cloned folder in this window or a new one.
- **Submit**: `ext-luz.submit` — `git add -A` + `git commit` on a `student/<sessionId>` branch. v0.4.0 stops at the local commit and shows a notification; the actual push goes through the backend in v0.7+.
- **Request attention**: `ext-luz.requestAttention` — toggles a status bar bell (`$(bell)` ↔ `$(bell-dot)` with warning background). Mocked broadcast for now.
- **Leave session**: `ext-luz.leaveSession` — clears state; the local clone is preserved.

### Added — UI plumbing
- New view container toolbar buttons swap based on session state: `$(person-add)` Join when no session, `$(cloud-upload)` Submit + `$(sign-out)` Leave when a session is active. Driven by the `ext-luz.sessionActive` context key.
- Welcome view in the ext-luz panel when no Foundry tests are found: "Join a class session" + "Open Folder" actions.
- Status bar item shows attention state (left side, priority 100).

### Added — Architecture
- New module `src/session.ts` — session state in `globalState`, scoped to the matching workspace via `clonePath`.
- New folder `src/student/` — `clone.ts`, `submit.ts`, `attention.ts`. All mocked-but-real: actual git operations, no fake data.

### Changed
- Activation events extended: `onView:ext-luz.testTree`, `onCommand:ext-luz.joinSession`, `onCommand:ext-luz.submit`, etc. The extension now activates from any of these even without a `foundry.toml` workspace open.

### Notes
- This is the first piece of the live-tdd roadmap. Subsequent releases plug in the prof panel (v0.5.0), the Supabase backend (v0.6.0), and finally wire prof + student through it (v0.7.0+).

## [0.3.1] — 2026-05-03

### Fixed
- The running spinner in the ext-luz tree no longer renders in green. The previous color came from the `testing.runAction` theme color; switched to the default sidebar foreground (white in dark themes).
- Tests and contracts in the tree now appear in **source-file order** instead of alphabetical. Discovery parses each `.t.sol` for `contract` and `function` line numbers and uses them as the sort key. File paths are still alphabetical.

## [0.3.0] — 2026-05-03

### Added
- **Live status icons in the ext-luz tree.** Tests show a spinner while running, ✓ green when passing, ✗ red when failing, and the matching icon when skipped or errored. Parent nodes (folder, file, contract) aggregate the status of their children, so a single failed test colors its whole branch.
- **AI-assisted failure explanation.** Failure messages now include an inline "Ask the VS Code AI to explain this failure" link. Clicking it opens VS Code's chat (Copilot Chat, etc.) pre-filled with a prompt that contains the test name, contract, reason, counterexample (for fuzz tests), and decoded logs. If no chat extension is installed, the prompt is copied to the clipboard instead.
- New command `ext-luz.askAI` (used by the failure link, but also callable from the command palette with a custom prompt).
- New module `src/testStatus.ts` — `TestStatusTracker` with per-id state and tree-aware aggregation, exposed via `onDidChange` so the tree refreshes itself.

### Changed
- Failure messages are now `MarkdownString`-backed (with `isTrusted: true`) instead of plain strings, allowing rendered code blocks for `reason` / counterexample / logs and the AI command link.
- `discoverWorkspace` and `populateController` are now async (file parsing for line ranges).

## [0.2.3] — 2026-05-03

### Fixed
- Removed the rogue "2" badge on every TreeView row. It was VS Code's file-decoration overlay (Problems panel counts) being inherited because the tree set `resourceUri` on every node.
- Forge output is now piped to the **Test Results** panel via `TestRun.appendOutput` while the run is still in flight — previously stdout/stderr were captured to a string and discarded.
- Failures from `forge` (binary missing, no parseable JSON) now surface as VS Code error notifications in addition to logging to the `ext-luz` Output channel — runs no longer fail silently.

### Added
- Clicking a test in the ext-luz panel now opens the source file at the **exact `function testXxx()` line**. The discovery step parses each `.t.sol` once and attaches a `Range` to every `TestItem`.
- Cancellation now writes a `[ext-luz] cancelled by user (SIGTERM)` line to the Test Results output for visibility.

### Changed
- Discovery is now async (`populateController` returns a `Promise`) because it parses test files for line ranges. No user-visible difference besides slightly later first paint of the tree on huge workspaces.

## [0.2.0] — 2026-05-03

### Changed
- Migrated to VS Code's native Test API (`vscode.tests.createTestController`).
- Drops the `hbenl.vscode-test-explorer` extension dependency and `ms-vscode.test-adapter-converter` transitive dependency. ext-luz is now standalone.
- Tests now appear in both VS Code's built-in **Testing** view AND the dedicated **ext-luz** panel in the activity bar.
- `engines.vscode` bumped from `^1.23.0` to `^1.74.0`.

### Added
- `ext-luz.forgeBinary` setting — path or name of the forge binary (defaults to `forge`, falls back to `~/.foundry/bin/forge`).
- `ext-luz.forgeArgs` setting — extra args passed to every `forge test` invocation.
- Failure messages now include `reason`, `counterexample` (for fuzz tests), and `decoded_logs`.
- Cancellation: stop button now actually kills the running forge process via SIGTERM.
- Robust forge JSON parser (no more fragile `sed | JSON.parse` pipeline).
- Fork-aware activation (`workspaceContains:foundry.toml` instead of `*`).

### Removed
- `vscode-test-adapter-api`, `vscode-test-adapter-util`, `tslib` runtime dependencies (no longer needed).
- Welcome view in the ext-luz panel (replaced by the test tree itself).

### Notes
- README now documents three install paths: Marketplace, GitHub Release, and source.

## [0.1.5] — 2026-05-03

### Added
- Custom activity bar entry (`ext-luz`) with monochrome SVG icon (circle with center dot).
- Welcome view with quick-link to the Test Explorer.
- New extension icon (`img/luz-logo.png`) replacing the upstream Foundry logo.

### Changed
- Settings namespace renamed from `foundryExplorer.*` to `ext-luz.*` (`logpanel`, `logfile`).
- Internal class renamed `FoundryAdapter` → `ExtLuzAdapter`.
- Output channel renamed `Foundry Explorer Log` → `ext-luz`.
- Log namespace renamed `foundryExplorer` → `ext-luz`.

### Removed
- Unused `img/foundry-logo.png`.

## [0.1.0] — 2026-05-03

### Changed
- Renamed extension from `foundry-vscode-test-adapter` to `ext-luz`.
- Publisher is now `olivmath` (was `naps62`).
- Repository moved to https://github.com/olivmath/ext-luz.
- Description and category updated (`Other` → `Testing`).

### Notes
- Behavior is unchanged from upstream `naps62/foundry-vscode-test-adapter@0.0.1`.
- Native VS Code Test API (`vscode.tests.createTestController`) migration and the
  remaining README TODOs (failure details, parser fix, tree polish) ship in v0.2.

### Credits
- Original work by [Miguel Palhas (naps62)](https://github.com/naps62).
