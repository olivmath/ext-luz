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

export async function createClassFlow(): Promise<ProfClass | undefined> {
  // Step 1 — base repo
  const baseRepo = await vscode.window.showInputBox({
    title: "ext-luz — Criar aula (1/2)",
    prompt: "Repositório base da aula (owner/repo ou URL completa)",
    placeHolder: "huntly/cpf-validator",
    ignoreFocusOut: true,
    validateInput: (value) => {
      const trimmed = value.trim();
      if (!trimmed) return "Repositório é obrigatório";
      // Accept owner/repo OR full git url
      const isShort = /^[\w.-]+\/[\w.-]+$/.test(trimmed);
      const isUrl = /^(https?:\/\/|git@|ssh:\/\/|git:\/\/)/.test(trimmed);
      if (!isShort && !isUrl)
        return "Use 'owner/repo' ou uma URL git completa";
      return null;
    },
  });
  if (!baseRepo) return undefined;

  // Step 2 — class title
  const title = await vscode.window.showInputBox({
    title: "ext-luz — Criar aula (2/2)",
    prompt: "Título da aula",
    placeHolder: "Validador de CPF · TDD",
    ignoreFocusOut: true,
    validateInput: (value) =>
      value.trim().length === 0 ? "Título é obrigatório" : null,
  });
  if (!title) return undefined;

  const classId = generateClassId();
  const joinUrl = makeJoinUrl(classId);
  const cls: ProfClass = {
    classId,
    title: title.trim(),
    baseRepo: baseRepo.trim(),
    joinUrl,
    createdAt: Date.now(),
  };

  await setActive(cls);
  await vscode.env.clipboard.writeText(joinUrl);

  // Tela 3 — surfaced as a notification (the panel header carries the
  // ongoing state, so an extra modal here would just be noise).
  const choice = await vscode.window.showInformationMessage(
    `Aula criada — #${classId} · link copiado pra área de transferência`,
    "Copiar de novo",
    "Encerrar"
  );

  if (choice === "Copiar de novo") {
    await vscode.env.clipboard.writeText(joinUrl);
    vscode.window.showInformationMessage("ext-luz: link copiado.");
  } else if (choice === "Encerrar") {
    await setActive(undefined);
  }

  return cls;
}

export async function copyJoinUrl(cls: ProfClass): Promise<void> {
  await vscode.env.clipboard.writeText(cls.joinUrl);
  vscode.window.showInformationMessage(
    `ext-luz: link da #${cls.classId} copiado.`
  );
}

export async function endClass(cls: ProfClass): Promise<void> {
  const choice = await vscode.window.showWarningMessage(
    `Encerrar a aula #${cls.classId} (${cls.title})?`,
    { modal: false },
    "Encerrar",
    "Cancelar"
  );
  if (choice !== "Encerrar") return;
  await setActive(undefined);
  vscode.window.showInformationMessage(
    `ext-luz: aula #${cls.classId} encerrada.`
  );
}
