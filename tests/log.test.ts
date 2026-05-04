import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

const appendLineMock = vi.fn();
const getConfigMock = vi.fn();

vi.mock("vscode", () => {
  return {
    window: {
      createOutputChannel: () => ({
        appendLine: appendLineMock,
        dispose: vi.fn(),
      }),
    },
    workspace: {
      getConfiguration: (...args: unknown[]) => getConfigMock(...args),
    },
  };
});

// log.ts may cache the OutputChannel + config across calls. Re-import per
// test via dynamic import + vi.resetModules to keep state clean.
async function freshLog(): Promise<typeof import("../src/log")> {
  vi.resetModules();
  return await import("../src/log");
}

function configReturn(logpanel: boolean) {
  return {
    get: (_key: string, _default?: unknown) => logpanel,
  };
}

describe("log levels", () => {
  beforeEach(() => {
    appendLineMock.mockClear();
    getConfigMock.mockReset();
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it("debug is silent when ext-luz.logpanel === false", async () => {
    getConfigMock.mockReturnValue(configReturn(false));
    const log = await freshLog();

    log.debug("should not appear");

    expect(appendLineMock).not.toHaveBeenCalled();
  });

  it("debug writes when ext-luz.logpanel === true", async () => {
    getConfigMock.mockReturnValue(configReturn(true));
    const log = await freshLog();

    log.debug("hello debug");

    expect(appendLineMock).toHaveBeenCalledTimes(1);
    const written = appendLineMock.mock.calls[0][0] as string;
    expect(written).toContain("hello debug");
    expect(written.toLowerCase()).toContain("debug");
  });

  it("info always writes with [info] prefix", async () => {
    getConfigMock.mockReturnValue(configReturn(false));
    const log = await freshLog();

    log.info("hello info");

    expect(appendLineMock).toHaveBeenCalledTimes(1);
    const written = appendLineMock.mock.calls[0][0] as string;
    expect(written).toContain("hello info");
    expect(written.toLowerCase()).toContain("info");
  });

  it("warn always writes with [warn] prefix", async () => {
    getConfigMock.mockReturnValue(configReturn(false));
    const log = await freshLog();

    log.warn("hello warn");

    expect(appendLineMock).toHaveBeenCalledTimes(1);
    const written = appendLineMock.mock.calls[0][0] as string;
    expect(written).toContain("hello warn");
    expect(written.toLowerCase()).toContain("warn");
  });

  it("error always writes with [error] prefix even when logpanel is false", async () => {
    getConfigMock.mockReturnValue(configReturn(false));
    const log = await freshLog();

    log.error("kaboom");

    expect(appendLineMock).toHaveBeenCalledTimes(1);
    const written = appendLineMock.mock.calls[0][0] as string;
    expect(written).toContain("kaboom");
    expect(written.toLowerCase()).toContain("error");
  });

  it("levels carry distinct prefixes from each other", async () => {
    getConfigMock.mockReturnValue(configReturn(true));
    const log = await freshLog();

    log.debug("a");
    log.info("b");
    log.warn("c");
    log.error("d");

    expect(appendLineMock).toHaveBeenCalledTimes(4);
    const lines = appendLineMock.mock.calls.map((c) => c[0] as string);
    expect(lines[0].toLowerCase()).toContain("debug");
    expect(lines[1].toLowerCase()).toContain("info");
    expect(lines[2].toLowerCase()).toContain("warn");
    expect(lines[3].toLowerCase()).toContain("error");
  });
});
