# Onboarding Flow Redesign — Design

**Date:** 2026-05-04
**Status:** Approved
**Scope:** Reshape the extension's first-open experience so the prof's "Create class" flow consumes the current workspace when it's already a Foundry repo, and offers a guided open/clone helper otherwise. Student flow stays as-is.

## Goal

The prof should not have to re-type `owner/repo` when the active workspace already is the class repo. When the workspace isn't suitable, the extension should help the prof get into a usable workspace instead of failing.

## Entry gates (unchanged)

```
not authenticated  →  viewsWelcome: "Sign in with GitHub"
authenticated      →  viewsWelcome: "Create class" | "Enter w/ link"
sessionActive      →  test tree (student) | classroom tree (prof)
```

The `when` clauses on `ext-luz.testTree` and `ext-luz.classroomTree` already cover this; no `package.json` changes.

## Prof flow — `ext-luz.createClass`

```
detectFoundryRepo()
  ├─ SIM → parseGitHubRemote()
  │         ├─ ok    → askTitle() → session-create → setActive() → focus dashboard
  │         └─ erro  → error hard: "push to GitHub first" (no fallback)
  │
  └─ NÃO → QuickPick:
            ├─ Open existing folder    → showOpenDialog → persistIntent → openFolder (reload)
            ├─ Clone GitHub repo       → inputURL + showOpenDialog (parent) → cloneRepo → persistIntent → openFolder (reload)
            └─ Cancel                  → return
```

After reload, `activate()` reads `pendingIntent`, clears it, and re-runs `ext-luz.createClass`. The fresh execution will land on the SIM branch if the new workspace is a Foundry repo with a GitHub remote, or on the NÃO branch again if the prof opened/cloned something else.

### Detection rules

| Concept | Rule |
|---|---|
| "Is Foundry repo" | `foundry.toml` exists in the **first** workspace folder root |
| "Has GitHub remote" | `git remote get-url origin` succeeds and parses as one of: `https://github.com/<owner>/<repo>(.git)?`, `git@github.com:<owner>/<repo>(.git)?`, `ssh://git@github.com/<owner>/<repo>(.git)?` |
| `baseRepo` payload | Always `owner/repo` short form, regardless of remote URL style |

### Error policy when remote is missing or non-GitHub

Hard fail. The user explicitly chose this — no fallback into the NÃO branch.

| Condition | Message |
|---|---|
| No `origin` remote | "ext-luz: this Foundry repo has no `origin` remote. Push it to GitHub first." |
| Remote is non-GitHub | "ext-luz: only GitHub repos are supported as the class base. Current `origin`: `<url>`." |
| Remote is GitHub but parse fails | "ext-luz: could not parse GitHub remote `<url>`." |

## Student flow — `ext-luz.joinSession` (unchanged)

```
input link → session-join → ensureFork → showOpenDialog (parent dir)
           → cloneRepo → session.set → open folder prompt → dashboard
```

Already implemented at `src/commands/sessionFlow.ts`. No changes.

## Pending intent (cross-reload retry)

The Open Folder / Clone branches reload the VS Code window, so the original `createClass` invocation dies. We persist a small intent record in `globalState` and re-fire the command on next `activate()`.

| Field | Value |
|---|---|
| Storage key | `ext-luz.pendingIntent` |
| Shape | `{ kind: "createClass"; createdAt: number }` |
| TTL | 5 minutes (any older intent is dropped silently) |
| When written | Right before triggering `vscode.openFolder` from the QuickPick branches |
| When cleared | (a) after re-firing on activate, (b) on sign-out, (c) on TTL expiry |

`activate()` placement — after `initAuthSession` and `installAuthContext` resolve, before initial `discoverAll`:

```ts
const intent = readPendingIntent(context);
if (intent && !isExpired(intent) && isAuthenticated()) {
  clearPendingIntent(context);
  await vscode.commands.executeCommand("ext-luz.createClass");
}
```

The re-fire is silent (no "continue creating class?" confirmation) — the prof just clicked through the flow seconds ago.

## File layout

| Path | Action |
|---|---|
| `src/professor/foundryDetect.ts` | **new** — `detectFoundryRepo()`, `parseGitHubRemote(url): { owner, repo } \| undefined` |
| `src/professor/openOrClone.ts` | **new** — QuickPick + Open/Clone executors; persists intent before reload |
| `src/professor/intent.ts` | **new** — `readPendingIntent`, `writePendingIntent`, `clearPendingIntent`, TTL helper |
| `src/professor/createClass.ts` | **refactor** — drop the `owner/repo` input, branch on `detectFoundryRepo`, only ask title in SIM branch |
| `src/extension.ts` | **edit** — read+clear+re-fire intent in `activate()` after auth init |
| `src/auth/session.ts` | **edit** — call `clearPendingIntent` from `signOut` |
| `tests/foundryDetect.test.ts` | **new** — remote URL parser cases (https/ssh/git@/non-GitHub/malformed) |
| `tests/intent.test.ts` | **new** — round-trip + TTL expiry |

`package.json`, view definitions, and command IDs do not change.

## Edge cases

| Case | Behavior |
|---|---|
| Repo Foundry, no remote | Hard error, abort |
| Repo Foundry, GitLab/Bitbucket remote | Hard error, abort |
| Repo Foundry, GitHub remote but `session-create` fails | Existing error path in `createClass.ts` (already present) |
| QuickPick cancelled in NÃO branch | Return to welcome, no intent persisted |
| Reload lands on still-non-Foundry workspace | Re-fire hits NÃO branch again; prof can retry or cancel — no infinite loop because intent is cleared on each fire |
| Intent older than 5 min on activate | Dropped silently |
| User signs out before reload completes | Auth gate blocks; intent cleared on sign-out anyway |
| Multi-root workspace | Only the first folder is checked (consistent with current discovery) |

## Out of scope

- Creating a GitHub repo from inside the extension (rejected in Q1).
- GitLab / Bitbucket / self-hosted Git support.
- Treating multi-root workspaces as separate classes.
- Recovering intent after a VS Code crash beyond the 5-minute TTL.
- Changes to the student flow.
- Welcome screen visual redesign.

## Testing

`vitest` is the existing harness. Two new suites:

- `foundryDetect.test.ts` — parse table for GitHub URL formats (https w/ and w/o `.git`, ssh `git@`, ssh `ssh://`, GitLab → undefined, malformed → undefined).
- `intent.test.ts` — write/read round-trip with a fake `Memento`; expiry honored at TTL boundary.

Manual test loop (Extension Development Host via `F5`):

1. Auth fresh → welcome shows Sign in.
2. Sign in → welcome shows Create class / Enter w/ link.
3. Open a Foundry repo with `origin` on GitHub → Create class → only title prompted → dashboard opens.
4. Open a Foundry repo without `origin` → Create class → hard error.
5. Open a non-Foundry folder → Create class → QuickPick → Open Folder → reload → flow re-fires automatically.
6. Empty workspace → Create class → QuickPick → Clone repo → input URL → choose parent dir → reload → flow re-fires.
7. Cancel QuickPick → returns silently.
