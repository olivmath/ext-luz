/**
 * Normalize a thrown value into a printable message. `catch (err: unknown)`
 * is the only safe shape — every site that needs the message goes through
 * here so we don't sprinkle `(err as any).message` across the codebase.
 */
export function errorMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  if (typeof err === "string") return err;
  try {
    // JSON.stringify returns `undefined` for undefined / functions / symbols
    return JSON.stringify(err) ?? String(err);
  } catch {
    return String(err);
  }
}

/**
 * Type guard for Node spawn errors that carry a `code` field (ENOENT etc.).
 * `Error` alone doesn't carry it, and `NodeJS.ErrnoException` is structural.
 */
export function isErrnoException(err: unknown): err is NodeJS.ErrnoException {
  return err instanceof Error && typeof (err as NodeJS.ErrnoException).code === "string";
}

/**
 * Typed error for failed Supabase edge function calls. `body` is the raw
 * response body (parsed when possible, otherwise the text) and is useful
 * for surfacing structured error fields without re-parsing at every call
 * site.
 */
export class ApiError extends Error {
  readonly status: number;
  readonly body: unknown;

  constructor(status: number, message: string, body: unknown) {
    super(`api ${status}: ${message}`);
    this.name = "ApiError";
    this.status = status;
    this.body = body;
  }
}

export function isApiError(err: unknown): err is ApiError {
  return err instanceof ApiError;
}
