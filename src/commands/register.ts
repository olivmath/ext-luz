import * as vscode from "vscode";
import { apiCall } from "../api/client";
import { signIn, signOut } from "../auth/session";
import { HeartbeatController } from "../context/heartbeat";
import { ClassroomContextSync } from "../context/sync";
import { errorMessage } from "../errors";
import * as log from "../log";
import {
  copyJoinUrl,
  createClassFlow,
  endClass,
} from "../professor/createClass";
import { openStudentDiff } from "../professor/diff";
import { ClassroomNode, ProfessorTreeProvider } from "../professor/panel";
import * as profClass from "../professor/profClass";
import * as attention from "../student/attention";
import { submit as submitSession } from "../student/submit";
import { TestStatusTracker } from "../testStatus";
import { TreeNode } from "../treeView";
import { handleRunRequest, testItemFromNode } from "./runRequest";
import { joinSession, leaveSession } from "./sessionFlow";

export interface RegisterCommandsDeps {
  context: vscode.ExtensionContext;
  controller: vscode.TestController;
  statusTracker: TestStatusTracker;
  professorProvider: ProfessorTreeProvider;
  heartbeat: HeartbeatController;
  classroomSync: ClassroomContextSync;
  syncAuthContext: () => Promise<void>;
  syncStatusBar: () => Promise<void>;
  syncAuthLabel: () => Promise<void>;
  discoverAll: () => Promise<void>;
}

export function registerCommands(
  deps: RegisterCommandsDeps
): vscode.Disposable[] {
  return [
    registerAuthCommands(deps),
    registerTestRunCommands(deps),
    registerSessionCommands(deps),
    registerClassroomCommands(deps),
  ].flat();
}

function registerAuthCommands(deps: RegisterCommandsDeps): vscode.Disposable[] {
  const { syncAuthContext, syncStatusBar, syncAuthLabel } = deps;
  return [
    vscode.commands.registerCommand("ext-luz.signIn", async () => {
      try {
        const s = await signIn();
        await syncAuthContext();
        await syncStatusBar();
        await syncAuthLabel();
        vscode.window.showInformationMessage(
          `ext-luz: signed in as @${s.login}`
        );
      } catch (err: unknown) {
        vscode.window.showErrorMessage(
          `ext-luz sign-in failed: ${errorMessage(err)}`
        );
      }
    }),
    vscode.commands.registerCommand("ext-luz.signOut", async () => {
      await signOut();
      await syncAuthContext();
      await syncStatusBar();
      await syncAuthLabel();
      vscode.window.showInformationMessage("ext-luz: signed out");
    }),
    vscode.commands.registerCommand("ext-luz.dev.ping", async () => {
      try {
        const r = await apiCall<{ ok: boolean; login: string }>(
          "session-create",
          {}
        );
        vscode.window.showInformationMessage(
          `ext-luz: api echo OK — login=${r.login}`
        );
      } catch (err: unknown) {
        vscode.window.showErrorMessage(
          `ext-luz api ping failed: ${errorMessage(err)}`
        );
      }
    }),
  ];
}

function registerTestRunCommands(
  deps: RegisterCommandsDeps
): vscode.Disposable[] {
  const { controller, statusTracker, discoverAll } = deps;
  return [
    vscode.commands.registerCommand("ext-luz.refresh", async () => {
      log.info("Manual refresh triggered");
      statusTracker.reset();
      await discoverAll();
    }),
    vscode.commands.registerCommand(
      "ext-luz.runTest",
      async (node?: TreeNode) => {
        const target = testItemFromNode(node);
        if (!target) {
          vscode.window.showWarningMessage(
            "ext-luz: no test selected to run."
          );
          return;
        }
        const request = new vscode.TestRunRequest([target]);
        const tokenSource = new vscode.CancellationTokenSource();
        try {
          await handleRunRequest(
            controller,
            statusTracker,
            request,
            tokenSource.token
          );
        } finally {
          tokenSource.dispose();
        }
      }
    ),
    vscode.commands.registerCommand("ext-luz.askAI", async (prompt: string) => {
      // Try the built-in Chat command first (Copilot Chat / VS Code AI).
      // If unavailable, copy the prompt to the clipboard and notify.
      try {
        await vscode.commands.executeCommand("workbench.action.chat.open", {
          query: prompt,
        });
      } catch {
        try {
          // Older VS Code / alternative chat extensions
          await vscode.commands.executeCommand(
            "workbench.panel.chat.view.copilot.focus"
          );
          await vscode.env.clipboard.writeText(prompt);
          vscode.window.showInformationMessage(
            "ext-luz: chat opened — prompt copied to clipboard, paste it in."
          );
        } catch {
          await vscode.env.clipboard.writeText(prompt);
          vscode.window.showInformationMessage(
            "ext-luz: no chat extension available. Failure prompt copied to clipboard."
          );
        }
      }
    }),
  ];
}

function registerSessionCommands(
  deps: RegisterCommandsDeps
): vscode.Disposable[] {
  const { heartbeat, controller } = deps;
  return [
    vscode.commands.registerCommand("ext-luz.joinSession", () => joinSession()),
    vscode.commands.registerCommand("ext-luz.submit", () => submitSession()),
    vscode.commands.registerCommand("ext-luz.requestAttention", () =>
      attention.toggle()
    ),
    vscode.commands.registerCommand("ext-luz.leaveSession", () =>
      leaveSession(heartbeat, controller)
    ),
    vscode.commands.registerCommand("ext-luz.openRepo", async () => {
      await vscode.env.openExternal(
        vscode.Uri.parse("https://github.com/olivmath/ext-luz")
      );
    }),
  ];
}

function registerClassroomCommands(
  deps: RegisterCommandsDeps
): vscode.Disposable[] {
  const { context, professorProvider, classroomSync } = deps;
  return [
    vscode.commands.registerCommand("ext-luz.classroom.refresh", () => {
      professorProvider.refresh();
    }),
    vscode.commands.registerCommand(
      "ext-luz.classroom.removeStudent",
      async (node?: ClassroomNode) => {
        const student = node?.kind === "student" ? node.student : undefined;
        const nick = student?.nick;
        const displayName = student?.displayName ?? nick;
        if (!nick) {
          vscode.window.showWarningMessage("ext-luz: no student selected.");
          return;
        }
        const choice = await vscode.window.showWarningMessage(
          `Remove @${displayName} from the class?`,
          { modal: false },
          "Remove",
          "Cancel"
        );
        if (choice !== "Remove") return;
        professorProvider.removeStudent(nick);
        vscode.window.showInformationMessage(
          `ext-luz: @${displayName} removed.`
        );
      }
    ),
    vscode.commands.registerCommand(
      "ext-luz.openStudentDiff",
      (nick: string, filePath: string) => openStudentDiff(nick, filePath)
    ),
    vscode.commands.registerCommand("ext-luz.classroom.focus", async () => {
      await vscode.commands.executeCommand("workbench.view.extension.ext-luz");
    }),
    vscode.commands.registerCommand("ext-luz.classroom.setFilter", async () => {
      const q = await vscode.window.showInputBox({
        title: "Filter students",
        prompt: "Free text (nick, display name, status)",
        value: "",
        ignoreFocusOut: true,
      });
      if (q === undefined) return;
      professorProvider.setFilter(q);
    }),
    vscode.commands.registerCommand("ext-luz.createClass", async () => {
      const cls = await createClassFlow(context);
      await classroomSync.refresh();
      if (cls) {
        // Reveal the classroom view. Two-step:
        //   1. Open the ext-luz container so the panel becomes visible.
        //   2. After a small delay, focus the classroom view (the `when`
        //      clause needs a tick to re-evaluate after setContext).
        await vscode.commands.executeCommand(
          "workbench.view.extension.ext-luz"
        );
        await new Promise((resolve) => setTimeout(resolve, 150));
        try {
          await vscode.commands.executeCommand("ext-luz.classroomTree.focus");
        } catch (err: unknown) {
          log.warn(`could not focus classroomTree: ${errorMessage(err)}`);
        }
      }
    }),
    vscode.commands.registerCommand("ext-luz.copyJoinUrl", async () => {
      const cls = profClass.active();
      if (!cls) {
        vscode.window.showInformationMessage(
          "ext-luz: sem aula ativa pra copiar link."
        );
        return;
      }
      await copyJoinUrl(cls);
    }),
    vscode.commands.registerCommand("ext-luz.endClass", async () => {
      const cls = profClass.active();
      if (!cls) return;
      await endClass(cls);
      await classroomSync.refresh();
    }),
    vscode.commands.registerCommand(
      "ext-luz.openClass",
      async (classId: string) => {
        const cls = profClass.recents().find((c) => c.classId === classId);
        if (!cls) {
          vscode.window.showWarningMessage(
            `ext-luz: class #${classId} is not in recent.`
          );
          return;
        }
        await profClass.setActive({ ...cls, createdAt: Date.now() });
        await classroomSync.refresh();
        vscode.window.showInformationMessage(
          `ext-luz: class #${classId} reopened.`
        );
      }
    ),
  ];
}
