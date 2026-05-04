/**
 * Strongly-typed shapes for forge's `--json` output.
 *
 * forge stable as of 2025 emits two JSON shapes we care about:
 *   - `forge test --list --json` → `ForgeListJson`
 *   - `forge test --json`        → `ForgeRunJson`
 *
 * Both are loose maps keyed by file path / contract key, so the guards
 * here only check the *outer* shape (object whose values are plain
 * objects). Inner shapes are validated lazily at the call site.
 */

export type ForgeDuration = { secs: number; nanos: number } | number;

export interface ForgeCounterexample {
  args?: readonly unknown[];
  calldata?: string;
}

export interface ForgeTestResult {
  status: string; // "Success" | "Failure" | "Skipped" | …
  success?: boolean;
  reason?: string | null;
  counterexample?: ForgeCounterexample | null;
  decoded_logs?: readonly string[] | null;
  duration?: ForgeDuration;
}

export interface ForgeContractResults {
  test_results: Readonly<Record<string, ForgeTestResult>>;
  duration?: ForgeDuration;
}

export type ForgeRunJson = Readonly<Record<string, ForgeContractResults>>;

/** `forge test --list --json` → file → contract → list of test signatures. */
export type ForgeListJson = Readonly<
  Record<string, Readonly<Record<string, readonly string[]>>>
>;

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

export function isForgeListJson(v: unknown): v is ForgeListJson {
  if (!isPlainObject(v)) return false;
  for (const file of Object.keys(v)) {
    const contracts = v[file];
    if (!isPlainObject(contracts)) return false;
    for (const contract of Object.keys(contracts)) {
      const sigs = contracts[contract];
      if (!Array.isArray(sigs) || !sigs.every((s) => typeof s === "string")) {
        return false;
      }
    }
  }
  return true;
}

export function isForgeRunJson(v: unknown): v is ForgeRunJson {
  if (!isPlainObject(v)) return false;
  for (const contractKey of Object.keys(v)) {
    const entry = v[contractKey];
    if (!isPlainObject(entry)) return false;
    if (!isPlainObject((entry as { test_results?: unknown }).test_results)) {
      return false;
    }
  }
  return true;
}

export function durationMs(d: ForgeDuration | undefined): number {
  if (d === undefined) return 0;
  if (typeof d === "number") return d;
  return d.secs * 1000 + d.nanos / 1_000_000;
}
