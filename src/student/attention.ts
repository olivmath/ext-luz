import * as vscode from "vscode";
import { apiCall } from "../api/client";
import { errorMessage, isApiError } from "../errors";
import * as log from "../log";
import { current as currentSession } from "../session";

let item: vscode.StatusBarItem | undefined;
let on = false;

export function init(context: vscode.ExtensionContext): void {
  item = vscode.window.createStatusBarItem(
    vscode.StatusBarAlignment.Left,
    100
  );
  item.command = "ext-luz.requestAttention";
  item.tooltip = "ext-luz: toggle attention request to the instructor";
  context.subscriptions.push(item);
  render();
  item.show();
}

function render(): void {
  if (!item) return;
  if (on) {
    item.text = "$(bell-dot) ext-luz: attention requested";
    item.backgroundColor = new vscode.ThemeColor(
      "statusBarItem.warningBackground"
    );
  } else {
    item.text = "$(bell) ext-luz";
    item.backgroundColor = undefined;
  }
}

export async function toggle(): Promise<void> {
  const session = currentSession();
  if (!session) {
    vscode.window.showWarningMessage(
      "ext-luz: no active session — join a class before requesting attention."
    );
    return;
  }
  on = !on;
  render();
  log.info(`attention: toggled ${on ? "on" : "off"} for ${session.sessionId}`);

  try {
    await apiCall("event-attention", {
      sessionId: session.sessionId,
      on,
    });
    vscode.window.showInformationMessage(
      on
        ? "ext-luz: attention requested."
        : "ext-luz: attention cleared."
    );
  } catch (err: unknown) {
    // Roll back the local state if the broadcast failed so the
    // statusbar reflects what the instructor will actually see.
    on = !on;
    render();
    const detail = isApiError(err)
      ? `${err.status} ${err.message}`
      : errorMessage(err);
    log.error(`attention: event-attention failed: ${detail}`);
    vscode.window.showErrorMessage(
      `ext-luz: attention request failed — ${detail}`
    );
  }
}

export function isOn(): boolean {
  return on;
}
