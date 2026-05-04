import * as vscode from "vscode";

let channel: vscode.OutputChannel | undefined;

function getChannel(): vscode.OutputChannel {
  if (!channel) {
    channel = vscode.window.createOutputChannel("ext-luz");
  }
  return channel;
}

function logpanelEnabled(): boolean {
  return vscode.workspace
    .getConfiguration("ext-luz")
    .get<boolean>("logpanel", false);
}

function timestamp(): string {
  return new Date().toISOString();
}

function format(level: string, msg: string, extra?: unknown): string {
  if (extra === undefined) {
    return `[${timestamp()}] [${level}] ${msg}`;
  }
  let extraStr: string;
  try {
    extraStr =
      typeof extra === "string" ? extra : JSON.stringify(extra);
  } catch {
    extraStr = String(extra);
  }
  return `[${timestamp()}] [${level}] ${msg} ${extraStr}`;
}

/**
 * `debug` is gated behind the `ext-luz.logpanel` setting — verbose
 * tracing for development that we don't want in production output.
 */
export function debug(msg: string, extra?: unknown): void {
  if (!logpanelEnabled()) return;
  getChannel().appendLine(format("debug", msg, extra));
}

/**
 * `info` always writes — operational signal that should land regardless
 * of the logpanel toggle.
 */
export function info(msg: string, extra?: unknown): void {
  getChannel().appendLine(format("info", msg, extra));
}

/**
 * `warn` always writes — non-fatal anomalies should be visible.
 */
export function warn(msg: string, extra?: unknown): void {
  getChannel().appendLine(format("warn", msg, extra));
}

/**
 * `error` always writes — operators should always see error traces
 * regardless of the logpanel toggle.
 */
export function error(msg: string, extra?: unknown): void {
  getChannel().appendLine(format("error", msg, extra));
}

export function dispose(): void {
  if (channel) {
    channel.dispose();
    channel = undefined;
  }
}
