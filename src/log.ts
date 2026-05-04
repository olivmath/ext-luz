import * as vscode from "vscode";

let channel: vscode.OutputChannel | undefined;

function getChannel(): vscode.OutputChannel {
  if (!channel) {
    channel = vscode.window.createOutputChannel("ext-luz");
  }
  return channel;
}

function isEnabled(): boolean {
  return vscode.workspace
    .getConfiguration("ext-luz")
    .get<boolean>("logpanel", false);
}

function timestamp(): string {
  return new Date().toISOString();
}

export function info(msg: string): void {
  if (isEnabled()) {
    getChannel().appendLine(`[${timestamp()}] [info]  ${msg}`);
  }
}

export function warn(msg: string): void {
  if (isEnabled()) {
    getChannel().appendLine(`[${timestamp()}] [warn]  ${msg}`);
  }
}

export function error(msg: string): void {
  // errors always written, regardless of logpanel setting
  getChannel().appendLine(`[${timestamp()}] [error] ${msg}`);
}

export function dispose(): void {
  if (channel) {
    channel.dispose();
    channel = undefined;
  }
}
