import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

// fork.ts is pure-fetch, but it imports `../log` which pulls vscode in
// transitively. Mock log to keep this suite vscode-free.
vi.mock("../src/log", () => ({
  debug: vi.fn(),
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
}));

import { ensureFork } from "../src/student/fork";

type FetchMock = ReturnType<typeof vi.fn>;

function makeResponse(
  status: number,
  body: unknown,
  ok?: boolean
): Response {
  return {
    ok: ok ?? (status >= 200 && status < 300),
    status,
    statusText: `status ${status}`,
    json: async () => body,
    text: async () =>
      typeof body === "string" ? body : JSON.stringify(body),
    headers: new Map() as unknown as Headers,
  } as unknown as Response;
}

describe("ensureFork", () => {
  let fetchMock: FetchMock;

  beforeEach(() => {
    fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("returns isSelf=true and bypasses fetch when owner === login", async () => {
    const result = await ensureFork({
      owner: "olivmath",
      repo: "ext-luz",
      token: "ghp_xxx",
      login: "olivmath",
    });

    expect(result).toEqual({
      cloneUrl: "https://github.com/olivmath/ext-luz.git",
      isSelf: true,
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("returns clone_url from a 202 fork response", async () => {
    fetchMock.mockResolvedValueOnce(
      makeResponse(202, {
        clone_url: "https://github.com/student/ext-luz.git",
      })
    );

    const result = await ensureFork({
      owner: "olivmath",
      repo: "ext-luz",
      token: "ghp_xxx",
      login: "student",
    });

    expect(result.isSelf).toBe(false);
    expect(result.cloneUrl).toBe(
      "https://github.com/student/ext-luz.git"
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const call = fetchMock.mock.calls[0];
    expect(call[0]).toBe(
      "https://api.github.com/repos/olivmath/ext-luz/forks"
    );
    const init = call[1] as RequestInit;
    expect(init.method).toBe("POST");
    const headers = init.headers as Record<string, string>;
    // Authorization should carry the user token (form may be `token X` or `Bearer X`)
    const auth = headers.Authorization ?? headers.authorization ?? "";
    expect(auth).toContain("ghp_xxx");
  });

  it("falls back to GET /repos/<login>/<repo> on 422 fork-already-exists", async () => {
    fetchMock
      .mockResolvedValueOnce(
        makeResponse(422, { message: "fork already exists" }, false)
      )
      .mockResolvedValueOnce(
        makeResponse(200, {
          clone_url: "https://github.com/student/ext-luz.git",
        })
      );

    const result = await ensureFork({
      owner: "olivmath",
      repo: "ext-luz",
      token: "ghp_xxx",
      login: "student",
    });

    expect(result).toEqual({
      cloneUrl: "https://github.com/student/ext-luz.git",
      isSelf: false,
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[1][0]).toBe(
      "https://api.github.com/repos/student/ext-luz"
    );
  });

  it("throws on 401 unauthorized", async () => {
    fetchMock.mockResolvedValueOnce(
      makeResponse(401, { message: "Bad credentials" }, false)
    );

    await expect(
      ensureFork({
        owner: "olivmath",
        repo: "ext-luz",
        token: "bad",
        login: "student",
      })
    ).rejects.toThrow();
  });

  it("throws on 5xx server errors", async () => {
    fetchMock.mockResolvedValueOnce(
      makeResponse(503, { message: "Service Unavailable" }, false)
    );

    await expect(
      ensureFork({
        owner: "olivmath",
        repo: "ext-luz",
        token: "ghp_xxx",
        login: "student",
      })
    ).rejects.toThrow();
  });
});
