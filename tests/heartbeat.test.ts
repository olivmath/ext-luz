import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

// Capture the listener registered with `onDidChangeTextDocument` so tests
// can simulate keystroke events by invoking it directly.
let registeredListener: ((e: unknown) => void) | undefined;
let listenerDisposed = false;

vi.mock("vscode", () => {
  return {
    workspace: {
      onDidChangeTextDocument: (listener: (e: unknown) => void) => {
        registeredListener = listener;
        listenerDisposed = false;
        return {
          dispose: () => {
            listenerDisposed = true;
            registeredListener = undefined;
          },
        };
      },
    },
    Disposable: class {
      constructor(public _fn: () => void) {}
      dispose() {
        this._fn();
      }
    },
  };
});

// Mock the api client used by heartbeat. The real module pulls vscode in
// transitively via `auth/session`, so we cut the dep here.
const apiCallMock = vi.fn().mockResolvedValue({ ok: true });
vi.mock("../src/api/client", () => ({
  apiCall: (...args: unknown[]) => apiCallMock(...args),
  ApiError: class ApiError extends Error {},
}));

// Silence log writes to vscode output channel.
vi.mock("../src/log", () => ({
  debug: vi.fn(),
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
}));

import { startHeartbeat } from "../src/student/heartbeat";

describe("startHeartbeat (debounce 3s)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    apiCallMock.mockClear();
    registeredListener = undefined;
    listenerDisposed = false;
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.clearAllMocks();
  });

  it("collapses 5 keystrokes within 3s into a single apiCall", async () => {
    const disposable = startHeartbeat("session-1");
    expect(registeredListener).toBeDefined();

    for (let i = 0; i < 5; i++) {
      registeredListener!({
      document: { uri: { scheme: "file" } },
      contentChanges: [{ text: "x" }],
    });
      await vi.advanceTimersByTimeAsync(400); // 5 × 400ms = 2s total
    }

    expect(apiCallMock).not.toHaveBeenCalled();

    // Push past the 3s debounce window from the LAST keystroke.
    await vi.advanceTimersByTimeAsync(3100);

    expect(apiCallMock).toHaveBeenCalledTimes(1);
    const [path, body] = apiCallMock.mock.calls[0];
    expect(path).toBe("event-typing");
    expect(body).toMatchObject({ sessionId: "session-1" });

    disposable.dispose();
  });

  it("fires twice when keystrokes are separated by >3s", async () => {
    const disposable = startHeartbeat("session-2");

    registeredListener!({
      document: { uri: { scheme: "file" } },
      contentChanges: [{ text: "x" }],
    });
    await vi.advanceTimersByTimeAsync(3100);
    expect(apiCallMock).toHaveBeenCalledTimes(1);

    // 4s of quiet, then a fresh keystroke.
    await vi.advanceTimersByTimeAsync(4000);
    registeredListener!({
      document: { uri: { scheme: "file" } },
      contentChanges: [{ text: "x" }],
    });
    await vi.advanceTimersByTimeAsync(3100);

    expect(apiCallMock).toHaveBeenCalledTimes(2);
    disposable.dispose();
  });

  it("dispose() mid-debounce cancels the pending fire", async () => {
    const disposable = startHeartbeat("session-3");

    registeredListener!({
      document: { uri: { scheme: "file" } },
      contentChanges: [{ text: "x" }],
    });
    await vi.advanceTimersByTimeAsync(1000);
    disposable.dispose();
    await vi.advanceTimersByTimeAsync(5000);

    expect(apiCallMock).not.toHaveBeenCalled();
    expect(listenerDisposed).toBe(true);
  });
});
