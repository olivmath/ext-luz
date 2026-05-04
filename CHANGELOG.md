# Changelog

All notable changes to **ext-luz** are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.14.1] — 2026-05-04

### Changed
- Removed remaining textual mentions of the legacy third-party Test Explorer dependency from CHANGELOG and design notes. No code change.

## [0.14.0] — 2026-05-04

### Changed
- Repository housekeeping: removed historical attribution to the upstream project that this code base was derived from. `package.json` author is now `olivmath`; `LICENSE` carries `Copyright (c) 2026 olivmath`.
- Tightened `.vscodeignore` so the published `.vsix` no longer ships `tests/`, `scripts/`, `.github/`, `flow.md`, `vitest.config.ts`, or `.claude/`.

### Added
- GitHub Actions workflow `publish.yml` — pushes a tag matching `v*` build, package, and publish to the VS Code Marketplace and Open VSX, then upload the `.vsix` to a GitHub Release.

## [0.13.1] — 2026-05-04

### Fixed
- **Prof window no longer "enters as student" after a reload.** `session.current()` was reading from `globalState`, which is shared across every VS Code window on the machine. A student session in window A would set `ext-luz.sessionActive=true` in the prof's window B too, hiding the welcome view. `current()` now also requires the open workspace's first folder to match the stored `clonePath` — so each window only sees its own session. `globalState` is still the storage so a session set in the source window is visible in the cloned-folder window after `vscode.openFolder`.
- **Submit / git push now uses the GitHub access token instead of the OS keychain.** The aluno's push to their own fork was being rejected because the keychain had a different GitHub identity cached (typically the prof's). Submit now constructs a one-shot HTTPS URL with the student's `x-access-token` inline (the token already has `repo` scope from sign-in) and pushes to that URL, then wires up `branch.<name>.upstream` separately so a manual `git push` from the terminal still tracks origin.

## [0.13.0] — 2026-05-04

### Added — Workspace-aware "Create class"
The prof's `Create class` flow now reads the active workspace instead of asking for `owner/repo`. When the workspace is already a Foundry repo with a GitHub `origin` remote, the command jumps straight to the title prompt and creates the class. When it isn't, a QuickPick offers to **Open existing folder** or **Clone GitHub repo**, persists a 5-minute pending intent in `globalState`, and reloads the window — `activate()` re-fires `Create class` automatically so the prof lands on the working flow without re-clicking.

- New `professor/foundryDetect.ts`: probes `foundry.toml` in the first workspace folder and parses `git remote get-url origin` (https / `git@` / `ssh://` / `git://`).
- New `professor/intent.ts`: `globalState`-backed pending intent under `ext-luz.pendingIntent` with a 5-minute TTL and defensive shape checks.
- New `professor/openOrClone.ts`: QuickPick + Open Folder branch + Clone branch (inline `git clone --progress` into `~/ext-luz-classes/<repoName>`).
- `professor/createClass.ts` refactored: branches on the detection result, drops the `owner/repo` input, and only asks for the title in the happy path.
- `auth/session.ts` clears the pending intent on `signOut` so a different account doesn't inherit it.
- 29 new vitest cases covering the GitHub URL parser and the intent storage / TTL boundary.

### Changed — Hard fails for non-publishable repos
Creating a class now **requires** an `origin` remote pointing at GitHub. Repos with no remote, a non-GitHub remote, or an unparseable GitHub remote surface an actionable error and abort — no fallback into the Open/Clone helper. The student flow is untouched.

## [0.12.1] — 2026-05-04

### Fixed
- **Test discovery no longer fires outside of an active student session.** Previously, opening any workspace with a `foundry.toml` would auto-discover tests and populate the ext-luz test tree, which hid the welcome view (Sign in / Create class / Join with link) and made it look like the user had silently entered student mode. Discovery now early-exits unless `session.isActiveInWorkspace()` is true — i.e., the open workspace is the clonePath of an active session. The welcome view stays put until the user explicitly Joins a class. Leaving a session also clears any discovered test items so the welcome view returns immediately.

## [0.12.0] — 2026-05-04

### Added — Live Supabase backend
ext-luz now talks to a real Supabase backend instead of mock data. Joining a class hits live edge functions, the classroom panel updates via Supabase Realtime, submits push to the student's GitHub fork, and edits stream as typing events to the prof.

- Edge functions deployed: `session-create`, `session-join`, `session-get`, `event-typing`, `event-tests`, `event-attention`, `event-submit` — all auth-gated by GitHub bearer.
- Realtime subscription via `@supabase/supabase-js` `postgres_changes` on the `events` table; the prof panel renders deltas as students join, type, run tests, ask for attention, and submit.
- Heartbeat: `onDidChangeTextDocument` debounced 3s emits `event-typing`. Typing status decays after 30s of quiet client-side.
- Real submit: `git push origin student/<sessionId>` to the student's fork (created via `POST /repos/{owner}/{repo}/forks`), then `event-submit` records sha + fork URL + branch.
- Side-by-side diff for prof: `extluz-gh:` content provider pulls files from the GitHub Contents API, no local clone of the fork required.
- Verbose logs: `src/log.ts` exposes `debug/info/warn/error`. `info`, `warn`, `error` always write to the `ext-luz` Output channel; `debug` is gated by the `ext-luz.logpanel` setting. API client logs every request URL, latency, and status (without the bearer token) when `logpanel` is on.
- New dep: `@supabase/supabase-js ^2.105.1`.

### Removed — All mock paths
- `admin/test` demo shortcut (Create class) — gone.
- `test` mock-join shortcut (Join with link) — gone.
- `MockDiffProvider`, `joinMockSession`, `src/professor/mockData.ts` — gone.
- The 10 fake students that populated `admin/test` classes — gone.

Real classes start empty and populate as students join through the real backend. Use a real `owner/repo` and a real student account to exercise the flow.

### Changed — Breaking
- **GitHub OAuth scope bumped `read:user` → `repo`.** After upgrading, sign out and sign back in; VS Code will re-prompt for repository permissions (needed to fork base repos and push student branches).
- API errors now throw `ApiError` (`src/errors.ts`) carrying `status` + parsed body so callers can branch on the failure mode.

### Schema
- `events` table added to the `supabase_realtime` publication with `replica identity full`.
- RLS deny-all on `sessions`/`students`/`events`. Edge functions use the service role and bypass RLS; the policies block direct anon-key access as defense in depth.

## [0.9.1] — 2026-05-04

### Fixed
- **Submit / Leave / Refresh icons reappear in the session title bar.** The `ext-luz.sessionActive` context key was being driven by `session.isActiveInWorkspace()` — a strict equality check between the open workspace folder and the stored `clonePath`. Any mismatch (path normalization differences, a mock session opened in a window without a workspace folder, etc.) silently flipped the context to `false`, so the title-bar icons disappeared even though the dashboard tree clearly knew the session was active. Context now derives directly from `session.current() !== undefined`, matching what the dashboard already shows. Welcome view's `!ext-luz.sessionActive` clause keeps working because it now lines up with the same source of truth.

## [0.9.0] — 2026-05-04

### Added — Student dashboard (Tela 10, minimal)

The session-active state finally has its own UI inside the ext-luz panel. Joining a class (real or mock) now shows the student dashboard rather than leaving the welcome view stuck.

- **Session header** at the top of the tree: `Session #<id>` (or "Mock session") with a green broadcast icon, repo URL as the description, full session metadata in the tooltip.
- **Score row** below it: `X/Y passing` (or "No tests run yet") with a status icon — green check when 100%, red X when 0%, amber when partial — and a `XX%` description. Counts come from the live `TestStatusTracker`.
- **Empty state** node when no Foundry tests are present in the workspace (e.g., the mock session that maps to the user's current folder): `No tests in this workspace · open a foundry.toml folder`.
- **Tests render below the dashboard** (real test items from the `TestController`) when the workspace does have a `foundry.toml`.

### Fixed
- **Welcome view no longer leaks into the session.** Added `when: !ext-luz.sessionActive` to the welcome contents — Create class / Join with link buttons disappear the moment a session is active. Without this, joining a session via the `test` shortcut left the user staring at the welcome buttons because the test tree was empty.

### Notes
- The dashboard is still TreeView-based — no progress bar, no integrated Submit / Pedir atenção buttons in the body. Submit / Leave stay in the title bar; Pedir atenção stays in the status bar. The polished webview version with the score-block / progress-bar / inline-buttons layout from the Tela 10 mockup ships once the rest of the dashboard wiring is settled.

## [0.8.5] — 2026-05-04

### Changed
- **Reverted v0.8.3's "always-collapsible" student rows.** Showing a chevron on every row to keep alignment was confusing — users clicked rows that didn't actually expand. The chevron now appears only on submitted students (the original behavior). The horizontal jump on submission is back as a known limitation; the proper fix lives in the webview migration.
- **Live class header now shows the class title as the view title.** While a class is active the sidebar header reads `EXT-LUZ: DEMO CLASS` (with `#mock` as a smaller right-aligned description), instead of `EXT-LUZ: LIVE CLASS · V0.8.4`. The version stays in the welcome view title (`EXT-LUZ: V0.8.5`).
- The classroom tree no longer needs its own redundant header row: the header row inside the tree was duplicating the same info that's now in the view title — but since we still want the live indicator and active count visible, the inline header row stays for now. Cleaner consolidation lives with the webview migration.

## [0.8.4] — 2026-05-04

### Fixed
- **Student dashboard now opens after Join with link.**
  - For the `test` mock shortcut: after setting the session state, the ext-luz panel is opened and the test tree focused automatically. The mock now also writes the *current* workspace as its `clonePath`, so `isActiveInWorkspace()` correctly reports the window as a session.
  - For the real clone flow: when the cloned workspace activates, the extension detects via `isActiveInWorkspace()` that it was opened as a session clone and auto-opens the ext-luz panel. Previously the panel stayed collapsed and the user had to click the activity bar manually.

## [0.8.3] — 2026-05-04

### Fixed
- **Student rows no longer jump horizontally** when any one of them is expandable. VS Code reserves a chevron column for the whole list as soon as one row is `Collapsed`, but our previous logic only made submitted rows collapsible — so the moment a single submission landed, every other row shifted to make room for the chevron column. Now every student row is `Collapsed` so the chevron column is always reserved and the avatars/labels stay aligned regardless of who has submitted. Expanding a non-submitted student returns no children (the TreeView API doesn't have a "reserve chevron column without making the row expandable" option).

## [0.8.2] — 2026-05-04

### Fixed
- **Mock students no longer leak into real classes.** The 10 fake students used to populate the panel for *any* active class, even ones created from a real `owner/repo`. Now they only show up for the `admin/test` demo shortcut. Real classes show an empty state with a "Waiting for students to join…" row instead — the actual students will flow in from the backend in v0.9+.

## [0.8.1] — 2026-05-04

### Fixed
- **Duplicate "EXT-LUZ: EXT-LUZ V0.X" in the view header.** The activity bar container is already labeled "ext-luz", and VS Code joins it with the per-view title via " : ". We were setting both to include "ext-luz", which produced the duplication. View title is now just the short version (`v0.8.1` and `Live class · v0.8.1`), so the rendered header reads `EXT-LUZ: V0.8.1` and `EXT-LUZ: LIVE CLASS · V0.8.1`.
- **Welcome title bar trimmed** — `+` Create class and `person-add` Join with link were duplicated in both the title bar and the welcome body buttons. Removed from the title bar; only the GitHub icon remains in the welcome chrome. Refresh now appears only when a session is active (it's only meaningful for re-discovering Foundry tests, which only matters mid-session).

## [0.8.0] — 2026-05-04

### Added — Demo shortcuts

Two literal-string shortcuts for live demos and screenshots — they skip
all form steps and drop the user straight into the populated UI.

- **Professor mock**: type `admin/test` as the repository in **Create class** → no title prompt, no confirmation, no clipboard write. Class `#mock` titled "Demo class" goes live immediately and the classroom panel opens with the 10 mock students.
- **Student mock**: type `test` as the URL in **Join with link** → no folder picker, no `git clone`, no real clone path. A fake session lands in `globalState` so the `ext-luz.sessionActive` context flips and the title bar swaps to Submit / Leave. Useful for exercising the student-side wiring without an internet connection or a real Foundry repo.

Both shortcuts are documented inline in the input box prompts.

## [0.7.5] — 2026-05-04

### Changed
- **Version moved into the view title.** The sidebar header now reads `EXT-LUZ V0.7.5` on the welcome and `LIVE CLASS · EXT-LUZ V0.7.5` once a class is active. Set dynamically via `TreeView.title` from `context.extension.packageJSON.version`, so future bumps don't require touching package.json string fields again.
- **GitHub icon moved to the title bar of the welcome view.** A `$(github)` action sits at the right of the welcome header. Clicking opens https://github.com/olivmath/ext-luz via `vscode.env.openExternal`. Available from the command palette as `ext-luz: Open the ext-luz GitHub repository`.
- **Classroom title bar trimmed to two actions:** `$(stop-circle) End class` and `$(refresh) Refresh classroom`. The previous Create class / Copy join URL / Filter buttons are gone — they cluttered the live-class header. Copy join URL stays available from the command palette.
- **Filter row removed from inside the classroom tree.** It was visual noise in the live view; live filtering still ships in the command palette as `ext-luz: Filter students` (plumbing kept for the v0.8+ webview migration where filtering becomes a real input field).

### Removed
- Welcome view footer line (`ext-luz v… $(github)`). The codicon never rendered there — viewsWelcome only expands codicons inside action buttons. Both pieces of info (version + repo link) are now in the title bar.

### Added
- New command `ext-luz.openRepo` for the title-bar GitHub icon and command palette access.

## [0.7.3] — 2026-05-04

### Changed
- **Create class flow** — confirmation moved to the right place:
  1. Base repository (owner/repo or git URL)
  2. Class title
  3. **Modal confirmation** ("Create class \"<title>\" using <repo>?")
  4. Dashboard opens + non-blocking notification "Class #abcd created — join link copied to the clipboard."

  Previously the post-creation notification carried "Copy again" / "End class" actions, which felt like a second confirmation after the class was already live. The actions removed; clipboard copy is automatic and the same actions are still reachable from the view title bar (`$(link)` Copy class link, `$(stop-circle)` End class).

## [0.7.2] — 2026-05-04

### Changed
- Welcome footer simplified: version + GitHub icon on a single line (`ext-luz v0.7.2 $(github)`). The previous render had a literal `---` horizontal rule and the GitHub link as a full-width button, which read as another action. Now it's a discreet footer line; clicking the icon still opens the repo (tooltip carries the URL for accessibility).

## [0.7.1] — 2026-05-04

### Added
- Welcome view footer: extension version (`ext-luz v0.7.1`) and a `$(github) github.com/olivmath/ext-luz` link to the repo. Helpful during dogfooding to know which build is running and to jump to issues quickly.

### Notes
- The version string is hard-coded in `package.json` viewsWelcome (declarative only — no runtime templating). Bumping the package version requires updating the welcome string in the same diff. Future versions might surface this dynamically via a `WebviewViewProvider`.

## [0.7.0] — 2026-05-04

### Added
- **Remove student** action — inline trash icon on each student row in the classroom panel, with a confirmation prompt. Mock-only for now (filters local state); v0.7+ will issue a backend kick.

### Fixed
- Cold open no longer drops the prof straight into the classroom mock. The previously persisted active class is cleared on activation, so every fresh window lands on the welcome (Create class / Join with link). The user has to opt back in via Create class or Recents (when Recents lands later).
- After Create class succeeds, the classroom panel now actually opens. The `setContext` → `view.focus` race was fixed by waiting one tick (~150 ms) for VS Code to re-evaluate the `when` clause before issuing `ext-luz.classroomTree.focus`.
- Header and Filter rows in the classroom now render with proper codicons (`broadcast` red dot + `filter`/`filter-filled`) via `iconPath: ThemeIcon`. Previously they showed the literal `$(name)` text because `$()` syntax doesn't expand in TreeItem labels.

### Changed
- Dropped the colored emoji score badges (🟢/🟡/🔴) from the student description — emojis broke alignment and the user prefers no-emoji UI. Score is now shown as plain `N/10`. Real color-coded badges need a webview migration (tracked for v0.8+).
- Student description is padded to soft column widths so adjacent rows mostly line up: `<status>` (16ch) · `<passed>/<total>` (6ch) · `<score>/10`.

### Removed
- Recent classes were rendered in the classroom tree when no class was active — that bypassed the welcome screen. Removed for v0.7.0; recents will come back as a webview-rendered list in the welcome surface (v0.8+).

## [0.6.1] — 2026-05-04

### Removed
- `ext-luz.mode` setting and `ext-luz.toggleMode` command. Role is now derived from the action: clicking **Create class** drops the user into the live-class view; **Join with link** keeps them on the student panel. No more manual mode flipping.

### Changed
- All UI strings translated to English (welcome, prompts, notifications, status bar, tree headers).
- Sidebar view title is now **"ext-luz"** when idle (welcome) and **"Live class"** when a class is active.
- Welcome view (no active class) is now just two actions: `$(add) Create class` and `$(link) Join with link`.
- After `Create class`, the classroom panel is focused automatically — the prof lands on the live view ready to wait for students.
- View visibility is now state-driven via `ext-luz.classroomActive` context key (set whenever the active class changes), replacing the manual mode setting.
- Class header now reads `<title> · #<id> · X/N active · live`.
- "Filter students…" / "tests done" / etc — all student status labels and toolbar titles in English.
- Reset mock classroom title from "TDD Solidity — turma demo" to "Demo class".

### Notes
- Tela 4's full visual polish (full-width amber row for `attention-requested`, in-row `…` action menu, rich score badges) is **not** achievable with VS Code's TreeView API — that requires a webview migration. Tracked for v0.7.0+.

## [0.6.0] — 2026-05-04

### Added — Professor UX (Telas 1, 2, 3, 4, 5)

First V1-aligned professor flow. Still mocked end-to-end; the wiring to the Supabase backend lands in v0.7+.

**Tela 1 — Boas-vindas**
- Classroom panel welcome view rewritten for the prof side: "Aulas ao vivo" title + Criar aula + Entrar com link + atalho pra voltar ao modo aluno.

**Tela 2 — Criar aula**
- New `ext-luz.createClass` command — multi-step flow (1/2 repo base com validação `owner/repo` ou URL git, 2/2 título). Generates a 4-char hex `classId` and a `vscode://olivmath.ext-luz/join?id=<id>` join URL.

**Tela 3 — Aula criada**
- After creation, the join URL is copied to the clipboard and surfaced in a notification with "Copiar de novo" / "Encerrar" actions.

**Tela 4 — Painel da turma**
- Header row with `$(broadcast) <título>` + `#<classId> · X/N ativos` description.
- Inline filter row (`$(filter) Filtrar alunos…`) — clicking opens an InputBox; the panel re-renders restricted to matches in nick/displayName/status.
- Score badge color coded with emoji (🟢 ≥8 / 🟡 ≥4 / 🔴 <4) inside the description (no row-level coloring API in TreeView yet).
- Sort: attention-requested first, submitted second, then tests-running, typing, idle.
- Title-bar toolbar: Criar aula · Copiar link · Filtrar · Encerrar · Refresh · Toggle mode.

**Tela 5 — Aluno expandido**
- Submitted students expand into:
  - A branch row with `$(git-branch) <branch>` and `<n> commits · <sha>` description.
  - File rows with diff icons (`diff-modified` / `diff-added` / `diff-removed`) and `+N −M  M/A/D` description; clicking still opens the side-by-side mock diff.
- Branch / commit / sha / file marker / +/- counts all generated by `mockData.ts`.

**Tela 14 — Status bar (prof)**
- New left-side item `$(broadcast) Aula ao vivo · #<classId>` shown when a class is active. Clicking focuses the ext-luz panel.

### Added — Backend scaffold (Supabase, Phase 4)

First piece of the backend; no real handlers yet. Lays out the schema and edge function skeletons so v0.7+ can plug in real wiring.

- `supabase/` initialized via `supabase init` (CLI 2.90.0, Deno 2.7.12) and linked to project id `infoyuyekawclobqcmpe`.
- `supabase/migrations/20260504000000_init.sql` — `sessions`, `students`, `student_status_kind` enum, `events` (with latest-snapshot view) + indexes.
- `supabase/functions/{session-create,session-join,session-get,event-typing,event-tests,event-attention,event-submit}/index.ts` — Deno Edge Function stubs returning `501` with `{ ok, stub, method, note }` JSON.
- `supabase/README.md` — setup, link, deploy commands, project id, roadmap v0.7+.
- `.vscodeignore` extended with `supabase/**` so the backend stays out of the extension `.vsix`.

### Added — State / commands

- New module `src/professor/profClass.ts` — active class + recents (max 8) in `globalState`, `relativeTime` helper.
- New module `src/professor/createClass.ts` — multi-step create + copyJoinUrl + endClass flows.
- New module `src/professor/statusBar.ts` — prof status bar item.
- New commands: `ext-luz.createClass`, `ext-luz.copyJoinUrl`, `ext-luz.endClass`, `ext-luz.openClass` (recents), `ext-luz.classroom.focus`, `ext-luz.classroom.setFilter`.

### Notes

- v0.6.0 is purely local — `ext-luz.createClass` does not POST anywhere yet, the classroom data is regenerated mock, and the Supabase functions return `501`. v0.7+ wires the prof side to the backend; v0.8+ wires the student side; v0.9+ syncs both.
- Custom URI handler for `vscode://olivmath.ext-luz/join?id=` (Tela 7) is **not** implemented yet — it lands with the student-side V1 alignment in the next minor.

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
- Drops the legacy third-party Test Explorer dependency. ext-luz is now standalone.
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
- New extension icon (`img/luz-logo.png`).

### Changed
- Settings namespace renamed from `foundryExplorer.*` to `ext-luz.*` (`logpanel`, `logfile`).
- Internal class renamed `FoundryAdapter` → `ExtLuzAdapter`.
- Output channel renamed `Foundry Explorer Log` → `ext-luz`.
- Log namespace renamed `foundryExplorer` → `ext-luz`.

### Removed
- Unused `img/foundry-logo.png`.

## [0.1.0] — 2026-05-03

### Added
- Initial publish under publisher `olivmath` at https://github.com/olivmath/ext-luz.

### Notes
- Native VS Code Test API (`vscode.tests.createTestController`) migration and the
  remaining README TODOs (failure details, parser fix, tree polish) ship in v0.2.
