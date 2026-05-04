import * as vscode from "vscode";
import * as session from "../session";
import { startHeartbeat } from "../student/heartbeat";

export class HeartbeatController {
  private current: vscode.Disposable | undefined;

  start(context: vscode.ExtensionContext): void {
    const s = session.current();
    if (!s || this.current) return;
    this.current = startHeartbeat(s.sessionId);
    context.subscriptions.push(this.current);
  }

  dispose(): void {
    if (this.current) {
      this.current.dispose();
      this.current = undefined;
    }
  }
}
