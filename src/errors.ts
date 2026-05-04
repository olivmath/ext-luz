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
