import * as vscode from "vscode";
import { apiCall } from "../api/client";
import { errorMessage, isApiError } from "../errors";
import * as log from "../log";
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
 * Multi-step InputBox flow to create a class. POSTs to the
 * `session-create` edge function which is the source of truth for the
 * class id; we fall back to a locally generated id if the backend
 * doesn't return one (offline scenarios — class still works locally).
 */
export async function createClassFlow(): Promise<ProfClass | undefined> {
  // Step 1/2 — Base repository
  const baseRepo = await vscode.window.showInputBox({
    title: "Create class — Base repository",
    prompt: "owner/repo or full git URL",
    placeHolder: "huntly/cpf-validator",
    ignoreFocusOut: true,
    validateInput: (value) => {
      const trimmed = value.trim();
      if (!trimmed) return "Repository is required";
      const isShort = /^[\w.-]+\/[\w.-]+$/.test(trimmed);
      const isUrl = /^(https?:\/\/|git@|ssh:\/\/|git:\/\/)/.test(trimmed);
      if (!isShort && !isUrl)
        return "Use 'owner/repo' or a full git URL";
      return null;
    },
  });
  if (!baseRepo) return undefined;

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

  const trimmedRepo = baseRepo.trim();
  const trimmedTitle = title.trim();
  let classId = generateClassId();

  try {
    const r = await apiCall<SessionCreateResponse>("session-create", {
      baseRepo: trimmedRepo,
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

  const joinUrl = makeJoinUrl(classId, trimmedRepo);
  const cls: ProfClass = {
    classId,
    title: trimmedTitle,
    baseRepo: trimmedRepo,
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
