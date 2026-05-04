import * as vscode from "vscode";
import { apiCall } from "../api/client";
import { errorMessage, isApiError } from "../errors";
import * as log from "../log";

const DEBOUNCE_MS = 3_000;

/**
 * Watch document changes and post a single `event-typing` per quiet
 * window of `DEBOUNCE_MS` (3s, per spec). Fire-and-forget — failures
 * log to the Output channel, never toast.
 */
export function startHeartbeat(sessionId: string): vscode.Disposable {
  let timer: NodeJS.Timeout | undefined;
  let disposed = false;

  const flush = (): void => {
    timer = undefined;
    if (disposed) return;
    void apiCall("event-typing", { sessionId }).catch((err: unknown) => {
      const detail = isApiError(err)
        ? `${err.status} ${err.message}`
        : errorMessage(err);
      log.warn(`heartbeat: event-typing failed: ${detail}`);
    });
  };

  const sub = vscode.workspace.onDidChangeTextDocument((e) => {
    if (disposed) return;
    // Skip output channels and non-file documents — only the user's
    // actual code edits should count as "typing".
    if (e.document.uri.scheme !== "file") return;
    if (e.contentChanges.length === 0) return;
    if (timer) clearTimeout(timer);
    timer = setTimeout(flush, DEBOUNCE_MS);
  });

  log.info(`heartbeat: started for session ${sessionId}`);

  return {
    dispose: () => {
      disposed = true;
      if (timer) {
        clearTimeout(timer);
        timer = undefined;
      }
      sub.dispose();
      log.info(`heartbeat: stopped for session ${sessionId}`);
    },
  };
}
