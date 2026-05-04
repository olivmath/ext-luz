import * as vscode from "vscode";
import {
  ProfClass,
  generateClassId,
  makeJoinUrl,
  setActive,
} from "./profClass";

/**
 * Tela 2 — multi-step InputBox flow to create a class.
 * Tela 3 — surfaced via the success notification with the link.
 *
 * v0.6.0 — purely local. v0.7+ posts to Supabase `session-create` and
 * stores the canonical class id returned by the backend.
 */

export const MOCK_REPO = "admin/test";

export async function createClassFlow(): Promise<ProfClass | undefined> {
  // Step 1/2 — Base repository
  const baseRepo = await vscode.window.showInputBox({
    title: "Create class — Base repository",
    prompt: "owner/repo or full git URL — type 'admin/test' for a mock demo class",
    placeHolder: "huntly/cpf-validator",
    ignoreFocusOut: true,
    validateInput: (value) => {
      const trimmed = value.trim();
      if (!trimmed) return "Repository is required";
      if (trimmed === MOCK_REPO) return null; // mock shortcut bypasses URL validation
      const isShort = /^[\w.-]+\/[\w.-]+$/.test(trimmed);
      const isUrl = /^(https?:\/\/|git@|ssh:\/\/|git:\/\/)/.test(trimmed);
      if (!isShort && !isUrl)
        return "Use 'owner/repo' or a full git URL";
      return null;
    },
  });
  if (!baseRepo) return undefined;

  // Mock shortcut — demo path that skips title input and confirmation,
  // drops the user straight into the populated classroom panel.
  if (baseRepo.trim() === MOCK_REPO) {
    const cls: ProfClass = {
      classId: "mock",
      title: "Demo class",
      baseRepo: MOCK_REPO,
      joinUrl: makeJoinUrl("mock", MOCK_REPO),
      createdAt: Date.now(),
    };
    await setActive(cls);
    vscode.window.showInformationMessage(
      "ext-luz: mock class active — populated with demo students."
    );
    return cls;
  }

  // Step 2/2 — Class title
  const title = await vscode.window.showInputBox({
    title: "Create class — Title",
    prompt: "Class title",
    placeHolder: "CPF Validator · TDD",
    ignoreFocusOut: true,
    validateInput: (value) =>
      value.trim().length === 0 ? "Title is required" : null,
  });
  if (!title) return undefined;

  // Step 3 — final confirmation before we generate state and copy
  // anything to the clipboard
  const confirm = await vscode.window.showInformationMessage(
    `Create class "${title.trim()}" using ${baseRepo.trim()}?`,
    { modal: true },
    "Create"
  );
  if (confirm !== "Create") return undefined;

  const classId = generateClassId();
  const joinUrl = makeJoinUrl(classId, baseRepo.trim());
  const cls: ProfClass = {
    classId,
    title: title.trim(),
    baseRepo: baseRepo.trim(),
    joinUrl,
    createdAt: Date.now(),
  };

  await setActive(cls);
  await vscode.env.clipboard.writeText(joinUrl);

  // Non-blocking notification — the dashboard opens right after
  // (via the createClass command in extension.ts).
  vscode.window.showInformationMessage(
    `Class #${classId} created — join link copied to the clipboard.`
  );

  return cls;
}

export async function copyJoinUrl(cls: ProfClass): Promise<void> {
  // Always regenerate from (classId, baseRepo) so classes created on a
  // previous version pick up the current join-URL format.
  const url = makeJoinUrl(cls.classId, cls.baseRepo);
  await vscode.env.clipboard.writeText(url);
  vscode.window.showInformationMessage(
    `Class #${cls.classId} link copied.`
  );
}

export async function endClass(cls: ProfClass): Promise<void> {
  const choice = await vscode.window.showWarningMessage(
    `End class #${cls.classId} (${cls.title})?`,
    { modal: true, detail: "Students currently joined will lose the live panel; the class becomes read-only in your Recents." },
    "End class"
  );
  if (choice !== "End class") return;
  await setActive(undefined);
  vscode.window.showInformationMessage(
    `Class #${cls.classId} ended.`
  );
}
