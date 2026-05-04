import * as vscode from "vscode";
import { ForgeTestResult } from "./json";

function buildAiPrompt(
  result: ForgeTestResult,
  contractKey: string,
  fnName: string
): string {
  const parts: string[] = [
    `My Solidity Foundry test \`${fnName}\` in \`${contractKey}\` failed.`,
    ``,
    `**Reason:**`,
    result.reason ?? "(no reason returned by forge)",
  ];
  if (result.counterexample) {
    parts.push(``, `**Counterexample:**`);
    if (result.counterexample.args) {
      parts.push(`- args: \`${JSON.stringify(result.counterexample.args)}\``);
    }
    if (result.counterexample.calldata) {
      parts.push(`- calldata: \`${result.counterexample.calldata}\``);
    }
  }
  if (result.decoded_logs && result.decoded_logs.length > 0) {
    parts.push(``, `**Logs:**`, "```", ...result.decoded_logs, "```");
  }
  parts.push(
    ``,
    `Please explain why the assertion failed and suggest a minimal fix to either the test or the production code. Reference the standard \`forge-std\` cheatcodes if relevant.`
  );
  return parts.join("\n");
}

export function buildTestMessage(
  result: ForgeTestResult,
  contractKey: string,
  fnName: string
): vscode.TestMessage {
  const md = new vscode.MarkdownString();
  md.isTrusted = true;
  md.supportThemeIcons = true;

  md.appendMarkdown(`### $(error) ${fnName}\n\n`);
  md.appendMarkdown(`**Contract:** \`${contractKey}\`\n\n`);

  md.appendMarkdown(`**Reason**\n\n`);
  md.appendCodeblock(result.reason ?? "Test failed", "text");

  if (result.counterexample) {
    md.appendMarkdown(`\n**Counterexample**\n\n`);
    if (result.counterexample.args) {
      md.appendMarkdown(
        `- args: \`${JSON.stringify(result.counterexample.args)}\`\n`
      );
    }
    if (result.counterexample.calldata) {
      md.appendMarkdown(`- calldata: \`${result.counterexample.calldata}\`\n`);
    }
  }

  if (result.decoded_logs && result.decoded_logs.length > 0) {
    md.appendMarkdown(`\n**Logs**\n\n`);
    md.appendCodeblock(result.decoded_logs.join("\n"), "text");
  }

  const prompt = buildAiPrompt(result, contractKey, fnName);
  const cmdArgs = encodeURIComponent(JSON.stringify([prompt]));
  md.appendMarkdown(
    `\n\n---\n\n[$(sparkle) Ask the VS Code AI to explain this failure](command:ext-luz.askAI?${cmdArgs})`
  );

  return new vscode.TestMessage(md);
}
