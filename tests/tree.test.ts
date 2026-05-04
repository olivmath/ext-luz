import { describe, expect, it } from "vitest";
import {
  decodeId,
  encodeContractId,
  encodeFolderId,
  encodePathId,
  encodeTestId,
  filtersFromId,
  ID_PREFIX,
  isFolderId,
  labelForPath,
} from "../src/tree";

describe("encode helpers", () => {
  it("encodePathId prefixes with `path:`", () => {
    expect(encodePathId("test/Foo.t.sol")).toBe("path:test/Foo.t.sol");
  });

  it("encodeContractId joins file and contract with `:`", () => {
    expect(encodeContractId("test/Foo.t.sol", "FooTest")).toBe(
      "contract:test/Foo.t.sol:FooTest"
    );
  });

  it("encodeTestId joins file, contract and fn with `:`", () => {
    expect(encodeTestId("test/Foo.t.sol", "FooTest", "testBar")).toBe(
      "test:test/Foo.t.sol:FooTest:testBar"
    );
  });

  it("encodeFolderId stores the folder URI verbatim", () => {
    expect(encodeFolderId("file:///workspace/foo")).toBe(
      "folder:file:///workspace/foo"
    );
  });

  it("ID_PREFIX values are stable", () => {
    expect(ID_PREFIX.folder).toBe("folder:");
    expect(ID_PREFIX.path).toBe("path:");
    expect(ID_PREFIX.contract).toBe("contract:");
    expect(ID_PREFIX.test).toBe("test:");
  });
});

describe("isFolderId", () => {
  it("matches folder-encoded IDs", () => {
    expect(isFolderId(encodeFolderId("file:///workspace/x"))).toBe(true);
  });

  it("rejects path/contract/test IDs", () => {
    expect(isFolderId(encodePathId("test/Foo.t.sol"))).toBe(false);
    expect(isFolderId(encodeContractId("test/Foo.t.sol", "FooTest"))).toBe(
      false
    );
    expect(
      isFolderId(encodeTestId("test/Foo.t.sol", "FooTest", "testBar"))
    ).toBe(false);
  });

  it("rejects unknown / root", () => {
    expect(isFolderId("root")).toBe(false);
    expect(isFolderId("garbage")).toBe(false);
  });
});

describe("decodeId — round trips", () => {
  it("decodes path", () => {
    expect(decodeId(encodePathId("test/Foo.t.sol"))).toEqual({
      kind: "path",
      filePath: "test/Foo.t.sol",
    });
  });

  it("decodes contract", () => {
    expect(decodeId(encodeContractId("test/Foo.t.sol", "FooTest"))).toEqual({
      kind: "contract",
      filePath: "test/Foo.t.sol",
      contract: "FooTest",
    });
  });

  it("decodes test", () => {
    expect(
      decodeId(encodeTestId("test/Foo.t.sol", "FooTest", "testBar"))
    ).toEqual({
      kind: "test",
      filePath: "test/Foo.t.sol",
      contract: "FooTest",
      fn: "testBar",
    });
  });

  it("decodes folder", () => {
    expect(decodeId(encodeFolderId("file:///workspace/foo"))).toEqual({
      kind: "folder",
      folderUri: "file:///workspace/foo",
    });
  });

  it("preserves directory paths with colons in folder URI", () => {
    expect(decodeId("folder:file:///c:/Users/luc/repo")).toEqual({
      kind: "folder",
      folderUri: "file:///c:/Users/luc/repo",
    });
  });
});

describe("decodeId — edge cases", () => {
  it('returns root for the literal "root"', () => {
    expect(decodeId("root")).toEqual({ kind: "root" });
  });

  it("returns root for an unknown prefix", () => {
    expect(decodeId("unknown:foo")).toEqual({ kind: "root" });
  });

  it("returns root for an id without colon", () => {
    expect(decodeId("nope")).toEqual({ kind: "root" });
  });

  it("returns root for malformed contract id (no second colon)", () => {
    expect(decodeId("contract:onlyfile")).toEqual({ kind: "root" });
  });

  it("returns root for malformed test id (only one colon after prefix)", () => {
    expect(decodeId("test:foo")).toEqual({ kind: "root" });
  });

  it("returns root for test id missing the contract segment", () => {
    expect(decodeId("test:foo:bar")).toEqual({ kind: "root" });
  });
});

describe("filtersFromId", () => {
  it("returns no filters for root", () => {
    expect(filtersFromId("root")).toEqual([]);
  });

  it("returns no filters for folder (full discovery scope)", () => {
    expect(filtersFromId(encodeFolderId("file:///x"))).toEqual([]);
  });

  it("emits --match-path for path id", () => {
    expect(filtersFromId(encodePathId("test/Foo.t.sol"))).toEqual([
      "--match-path",
      "test/Foo.t.sol",
    ]);
  });

  it("emits --match-path + --match-contract for contract id", () => {
    expect(
      filtersFromId(encodeContractId("test/Foo.t.sol", "FooTest"))
    ).toEqual([
      "--match-path",
      "test/Foo.t.sol",
      "--match-contract",
      "FooTest",
    ]);
  });

  it("anchors --match-test with ^ and $ to avoid prefix matches", () => {
    expect(
      filtersFromId(encodeTestId("test/Foo.t.sol", "FooTest", "testBar"))
    ).toEqual([
      "--match-path",
      "test/Foo.t.sol",
      "--match-contract",
      "FooTest",
      "--match-test",
      "^testBar$",
    ]);
  });
});

describe("labelForPath", () => {
  it("returns the basename of a nested path", () => {
    expect(labelForPath("test/foo/Bar.t.sol")).toBe("Bar.t.sol");
  });

  it("returns the file itself when there is no directory", () => {
    expect(labelForPath("Bar.t.sol")).toBe("Bar.t.sol");
  });
});
