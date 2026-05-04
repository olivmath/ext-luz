import { apiCall } from "../api/client";
import { errorMessage, isApiError } from "../errors";
import * as log from "../log";

export interface EmitTestsEventArgs {
  sessionId: string;
  passed: number;
  total: number;
  durationMs: number;
}

/**
 * Fire-and-forget POST to `event-tests` after a forge run completes.
 * Errors are logged but never surfaced to the user — the test run UI
 * already shows pass/fail; the classroom event is best-effort.
 */
export function emitTestsEvent(args: EmitTestsEventArgs): void {
  const { sessionId, passed, total, durationMs } = args;
  void apiCall("event-tests", {
    sessionId,
    passed,
    total,
    durationMs,
  }).catch((err: unknown) => {
    const detail = isApiError(err)
      ? `${err.status} ${err.message}`
      : errorMessage(err);
    log.warn(`tests-event: event-tests failed: ${detail}`);
  });
}
