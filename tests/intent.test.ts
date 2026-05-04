import { describe, expect, it } from "vitest";
import { vi } from "vitest";

// `intent.ts` imports vscode purely for the `ExtensionContext` type
// (and runtime `context.globalState` access — supplied by the fake
// below). The module itself never reaches into the vscode API, so an
// empty stub is enough to keep the import resolvable under node.
vi.mock("vscode", () => ({}));

import type * as vscodeTypes from "vscode";
import {
  clearPendingIntent,
  isExpired,
  PENDING_INTENT_KEY,
  readPendingIntent,
  writePendingIntent,
} from "../src/professor/intent";

interface FakeContext {
  context: vscodeTypes.ExtensionContext;
  store: Map<string, unknown>;
}

function makeFakeContext(): FakeContext {
  const store = new Map<string, unknown>();
  const context = {
    globalState: {
      get: <T>(key: string, def?: T) =>
        store.has(key) ? (store.get(key) as T) : (def as T),
      update: async (key: string, value: unknown) => {
        if (value === undefined) store.delete(key);
        else store.set(key, value);
      },
    },
  } as unknown as vscodeTypes.ExtensionContext;
  return { context, store };
}

describe("pendingIntent storage", () => {
  it("round-trips writePendingIntent → readPendingIntent", async () => {
    const { context } = makeFakeContext();

    const before = Date.now();
    await writePendingIntent(context, "createClass");
    const after = Date.now();

    const read = readPendingIntent(context);
    expect(read).toBeDefined();
    expect(read!.kind).toBe("createClass");
    expect(typeof read!.createdAt).toBe("number");
    expect(read!.createdAt).toBeGreaterThanOrEqual(before);
    expect(read!.createdAt).toBeLessThanOrEqual(after);
  });

  it("returns undefined on a fresh (empty) context", () => {
    const { context } = makeFakeContext();
    expect(readPendingIntent(context)).toBeUndefined();
  });

  it("returns undefined after clearPendingIntent", async () => {
    const { context } = makeFakeContext();

    await writePendingIntent(context, "createClass");
    expect(readPendingIntent(context)).toBeDefined();

    await clearPendingIntent(context);
    expect(readPendingIntent(context)).toBeUndefined();
  });

  it("rejects stored value with wrong kind", async () => {
    const { context } = makeFakeContext();

    await context.globalState.update(PENDING_INTENT_KEY, {
      kind: "wrongKind",
      createdAt: 0,
    });

    expect(readPendingIntent(context)).toBeUndefined();
  });

  it("rejects stored value with non-numeric createdAt", async () => {
    const { context } = makeFakeContext();

    await context.globalState.update(PENDING_INTENT_KEY, {
      kind: "createClass",
      createdAt: "not a number",
    });

    expect(readPendingIntent(context)).toBeUndefined();
  });
});

describe("isExpired (TTL = 5min)", () => {
  it("returns false just inside the 5-minute window", () => {
    const now = 1_000_000_000;
    expect(
      isExpired({ kind: "createClass", createdAt: now - 299_999 }, now)
    ).toBe(false);
  });

  it("returns true just past the 5-minute window", () => {
    const now = 1_000_000_000;
    expect(
      isExpired({ kind: "createClass", createdAt: now - 300_001 }, now)
    ).toBe(true);
  });

  it("returns false when intent was just created (delta = 0)", () => {
    const now = 1_000_000_000;
    expect(
      isExpired({ kind: "createClass", createdAt: now }, now)
    ).toBe(false);
  });
});
