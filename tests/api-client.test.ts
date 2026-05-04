import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

// Mock the auth/session module so apiCall sees a stable bearer token.
const TEST_TOKEN = "ghp_test_token_123";
const TEST_LOGIN = "tester";

const getCurrentSessionMock = vi.fn().mockResolvedValue({
  accessToken: TEST_TOKEN,
  login: TEST_LOGIN,
  githubId: "42",
});

vi.mock("../src/auth/session", () => ({
  getCurrentSession: () => getCurrentSessionMock(),
}));

// Stub vscode for any transitive import in client/log/etc.
vi.mock("vscode", () => ({
  window: {
    createOutputChannel: () => ({
      appendLine: vi.fn(),
      dispose: vi.fn(),
    }),
  },
  workspace: {
    getConfiguration: () => ({ get: () => false }),
  },
}));

type FetchMock = ReturnType<typeof vi.fn>;

function makeResponse(
  status: number,
  body: unknown,
  ok?: boolean
): Response {
  const text =
    typeof body === "string" ? body : JSON.stringify(body);
  return {
    ok: ok ?? (status >= 200 && status < 300),
    status,
    statusText: `HTTP ${status}`,
    json: async () =>
      typeof body === "string" ? JSON.parse(body) : body,
    text: async () => text,
    headers: new Map() as unknown as Headers,
  } as unknown as Response;
}

function getAuthHeader(init: RequestInit | undefined): string {
  const headers = (init?.headers ?? {}) as Record<string, string>;
  return headers.Authorization ?? headers.authorization ?? "";
}

describe("apiCall", () => {
  let fetchMock: FetchMock;
  let apiCall: typeof import("../src/api/client")["apiCall"];

  beforeEach(async () => {
    fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    vi.resetModules();
    ({ apiCall } = await import("../src/api/client"));
    getCurrentSessionMock.mockResolvedValue({
      accessToken: TEST_TOKEN,
      login: TEST_LOGIN,
      githubId: "42",
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it("returns parsed JSON body on 200", async () => {
    fetchMock.mockResolvedValueOnce(
      makeResponse(200, { ok: true, sessionId: "abc" })
    );

    const result = await apiCall<{ ok: boolean; sessionId: string }>(
      "session-create",
      { foo: "bar" }
    );

    expect(result).toEqual({ ok: true, sessionId: "abc" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("includes a bearer Authorization header from the current session", async () => {
    fetchMock.mockResolvedValueOnce(makeResponse(200, {}));

    await apiCall("session-get", { id: "x" });

    const init = fetchMock.mock.calls[0][1] as RequestInit;
    const auth = getAuthHeader(init);
    expect(auth).toContain(TEST_TOKEN);
    expect(auth.toLowerCase()).toContain("bearer");
  });

  it("sends body as JSON with content-type application/json", async () => {
    fetchMock.mockResolvedValueOnce(makeResponse(200, {}));

    const body = { sessionId: "abc", on: true };
    await apiCall("event-attention", body);

    const init = fetchMock.mock.calls[0][1] as RequestInit;
    expect(init.method).toBe("POST");
    expect(typeof init.body).toBe("string");
    expect(JSON.parse(init.body as string)).toEqual(body);
    const headers = (init.headers ?? {}) as Record<string, string>;
    const ct =
      headers["content-type"] ?? headers["Content-Type"] ?? "";
    expect(ct.toLowerCase()).toContain("application/json");
  });

  it("throws an ApiError-shaped error on 4xx", async () => {
    fetchMock.mockResolvedValueOnce(
      makeResponse(404, { message: "not found" }, false)
    );

    let thrown: unknown;
    try {
      await apiCall("session-get", { id: "missing" });
    } catch (e) {
      thrown = e;
    }

    expect(thrown).toBeDefined();
    const err = thrown as { status?: number; message?: string };
    expect(err.status).toBe(404);
    expect(typeof err.message).toBe("string");
  });

  it("throws an ApiError-shaped error on 5xx", async () => {
    fetchMock.mockResolvedValueOnce(
      makeResponse(503, { message: "unavailable" }, false)
    );

    let thrown: unknown;
    try {
      await apiCall("event-typing", { sessionId: "abc" });
    } catch (e) {
      thrown = e;
    }

    expect(thrown).toBeDefined();
    const err = thrown as { status?: number; message?: string };
    expect(err.status).toBe(503);
    expect(typeof err.message).toBe("string");
  });

  it("propagates a body string in the error for diagnostics", async () => {
    fetchMock.mockResolvedValueOnce(
      makeResponse(400, "validation failed", false)
    );

    let thrown: unknown;
    try {
      await apiCall("session-join", { sessionId: "abc" });
    } catch (e) {
      thrown = e;
    }

    const err = thrown as {
      status?: number;
      message?: string;
      body?: unknown;
    };
    expect(err.status).toBe(400);
    // Either `message` carries the body text, or `body` field is populated.
    const messageOrBody =
      (err.message ?? "") + JSON.stringify(err.body ?? "");
    expect(messageOrBody).toContain("validation failed");
  });
});
