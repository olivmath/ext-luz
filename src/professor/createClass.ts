import * as vscode from "vscode";
import { apiCall } from "../api/client";
import { errorMessage, isApiError } from "../errors";
import * as log from "../log";
import { detectFoundryRepo } from "./foundryDetect";
import { runOpenOrCloneFlow } from "./openOrClone";
import {
  ProfClass,
  generateClassId,
  makeJoinUrl,
  setActive,
} from "./profClass";

interface SessionCreateResponse {
  id?: string;
  classId?: string;
  baseRepo?: string;
  title?: string;
  joinUrl?: string;
}

/**
 * Drive the prof's "create class" flow off the active workspace.
 * If the workspace is a Foundry repo with a GitHub remote, only ask
 * for the title; otherwise hand off to the Open/Clone helper which
 * persists a pending intent and reloads VS Code so the next activate
 * can re-fire this command.
 */
export async function createClassFlow(
  context: vscode.ExtensionContext
): Promise<ProfClass | undefined> {
  const status = await detectFoundryRepo();

  if (status.kind === "no-workspace" || status.kind === "no-foundry") {
    await runOpenOrCloneFlow(context);
    return undefined;
  }

  if (status.kind === "no-remote") {
    vscode.window.showErrorMessage(
      "ext-luz: this Foundry repo has no `origin` remote. Push it to GitHub first."
    );
    return undefined;
  }

  if (status.kind === "non-github-remote") {
    vscode.window.showErrorMessage(
      `ext-luz: only GitHub repos are supported as the class base. Current \`origin\`: \`${status.remoteUrl}\`.`
    );
    return undefined;
  }

  if (status.kind === "unparseable-remote") {
    vscode.window.showErrorMessage(
      `ext-luz: could not parse GitHub remote \`${status.remoteUrl}\`.`
    );
    return undefined;
  }

  const baseRepo = `${status.coords.owner}/${status.coords.repo}`;

  // Only the title prompt — the base repo comes from the workspace.
  const title = await vscode.window.showInputBox({
    title: "Create class — Title",
    prompt: "Class title",
    placeHolder: "CPF Validator · TDD",
    ignoreFocusOut: true,
    validateInput: (value) =>
      value.trim().length === 0 ? "Title is required" : null,
  });
  if (!title) return undefined;

  const trimmedTitle = title.trim();

  const confirm = await vscode.window.showInformationMessage(
    `Create class "${trimmedTitle}" using ${baseRepo}?`,
    { modal: true },
    "Create"
  );
  if (confirm !== "Create") return undefined;

  let classId = generateClassId();

  try {
    const r = await apiCall<SessionCreateResponse>("session-create", {
      baseRepo,
      title: trimmedTitle,
    });
    const remoteId = r.id ?? r.classId;
    if (remoteId) classId = remoteId;
    log.info(`createClass: backend returned id=${classId}`);
  } catch (err: unknown) {
    const detail = isApiError(err)
      ? `${err.status} ${err.message}`
      : errorMessage(err);
    log.error(`createClass: session-create failed: ${detail}`);
    vscode.window.showErrorMessage(
      `ext-luz: backend rejected the class — ${detail}`
    );
    return undefined;
  }

  const joinUrl = makeJoinUrl(classId, baseRepo);
  const cls: ProfClass = {
    classId,
    title: trimmedTitle,
    baseRepo,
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
