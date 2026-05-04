/**
 * Forge can interleave compiler warnings, banners, and download progress with
 * its --json output. We sweep stdout from the bottom up looking for a line that
 * starts with `{` and parses as valid JSON. That gives us the actual result
 * payload while ignoring any noise above it.
 */
export function parseForgeJson(stdout: string): unknown {
  const lines = stdout.split(/\r?\n/);

  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i]?.trim();
    if (!line || !line.startsWith("{")) continue;
    try {
      return JSON.parse(line);
    } catch {
      // try the next candidate line
    }
  }

  // Fallback: maybe forge pretty-printed JSON across multiple lines. Try to
  // find the first `{` and parse from there to the end.
  const firstBrace = stdout.indexOf("{");
  if (firstBrace !== -1) {
    const tail = stdout.slice(firstBrace);
    try {
      return JSON.parse(tail);
    } catch {
      // fall through
    }
  }

  throw new Error("Could not find valid JSON in forge output");
}

/**
 * Parse + validate in one step. Throws if the JSON shape doesn't match the
 * caller's guard, so consumers get a `T` they can safely use.
 */
export function parseForgeJsonAs<T>(
  stdout: string,
  guard: (v: unknown) => v is T,
  label: string
): T {
  const parsed = parseForgeJson(stdout);
  if (!guard(parsed)) {
    throw new Error(`forge output did not match expected shape: ${label}`);
  }
  return parsed;
}
