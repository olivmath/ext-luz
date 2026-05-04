import * as vscode from "vscode";

/**
 * v0.5.0 mock — surfaces a fake side-by-side diff for a submitted file.
 * Real diffs come from the backend git fetch in v0.7+.
 *
 * URI scheme: extluz-mock:<side>/<nick>/<filePath>
 *   side  ∈ "original" | "student"
 *   nick  is the student's GitHub login
 */
export const MOCK_SCHEME = "extluz-mock";

const ORIGINAL_TEMPLATE = `// ORIGINAL — base repo content
// (mock for v0.5.0; real diffs land in v0.7+ once the backend is in)

contract Counter {
    uint256 public count;

    function increment() public {
        count += 1;
    }
}
`;

const STUDENT_TEMPLATE = (nick: string) => `// STUDENT VERSION — submitted by @${nick}
// (mock for v0.5.0; real diffs land in v0.7+ once the backend is in)

contract Counter {
    uint256 public count;
    address public owner;

    constructor() {
        owner = msg.sender;
    }

    function increment() public {
        require(msg.sender == owner, "not owner");
        count += 1;
    }
}
`;

type DiffSide = "original" | "student";

function isDiffSide(value: string | undefined): value is DiffSide {
  return value === "original" || value === "student";
}

export class MockDiffProvider implements vscode.TextDocumentContentProvider {
  provideTextDocumentContent(uri: vscode.Uri): string {
    // Path starts with `/` after parse; trim it
    const segments = uri.path.replace(/^\//, "").split("/");
    const side = segments[0];
    const nick = segments[1] || "anon";
    if (isDiffSide(side) && side === "student") return STUDENT_TEMPLATE(nick);
    return ORIGINAL_TEMPLATE;
  }
}

export function registerMockDiff(
  context: vscode.ExtensionContext
): void {
  context.subscriptions.push(
    vscode.workspace.registerTextDocumentContentProvider(
      MOCK_SCHEME,
      new MockDiffProvider()
    )
  );
}

export async function openStudentDiff(
  nick: string,
  filePath: string
): Promise<void> {
  const left = vscode.Uri.from({
    scheme: MOCK_SCHEME,
    path: `/original/_/${filePath}`,
  });
  const right = vscode.Uri.from({
    scheme: MOCK_SCHEME,
    path: `/student/${nick}/${filePath}`,
  });
  await vscode.commands.executeCommand(
    "vscode.diff",
    left,
    right,
    `${filePath} — original ↔ @${nick}`
  );
}
