import * as os from "os";
import * as path from "path";
import * as vscode from "vscode";

export function configuredForgeBinary(
  scope?: vscode.ConfigurationScope
): string {
  return vscode.workspace
    .getConfiguration("ext-luz", scope)
    .get<string>("forgeBinary", "forge");
}

export function fallbackForgePath(): string {
  return path.join(os.homedir(), ".foundry", "bin", "forge");
}

export function configuredForgeArgs(
  scope?: vscode.ConfigurationScope
): string[] {
  return vscode.workspace
    .getConfiguration("ext-luz", scope)
    .get<string[]>("forgeArgs", []);
}
