import { describe, expect, it } from "vitest";
import {
  durationMs,
  isForgeListJson,
  isForgeRunJson,
} from "../src/forge/json";

describe("durationMs", () => {
  it("returns 0 for undefined", () => {
    expect(durationMs(undefined)).toBe(0);
  });

  it("treats numeric duration as already-in-ms", () => {
    expect(durationMs(123)).toBe(123);
  });

  it("converts {secs, nanos} to ms", () => {
    expect(durationMs({ secs: 1, nanos: 500_000_000 })).toBe(1500);
  });

  it("handles zero secs/nanos", () => {
    expect(durationMs({ secs: 0, nanos: 0 })).toBe(0);
  });

  it("rounds down sub-ms nanos to fractional ms", () => {
    expect(durationMs({ secs: 0, nanos: 1_000 })).toBeCloseTo(0.001, 6);
  });
});

describe("isForgeListJson", () => {
  it("accepts an empty object", () => {
    expect(isForgeListJson({})).toBe(true);
  });

  it("accepts the canonical forge --list shape", () => {
    expect(
      isForgeListJson({
        "test/Foo.t.sol": {
          FooTest: ["testBar()", "testBaz(uint256)"],
        },
      })
    ).toBe(true);
  });

  it("rejects when contracts are not arrays of strings", () => {
    expect(
      isForgeListJson({
        "test/Foo.t.sol": {
          FooTest: [{ name: "testBar" }],
        },
      })
    ).toBe(false);
  });

  it("rejects when a contract value is not an object", () => {
    expect(isForgeListJson({ "test/Foo.t.sol": "FooTest" })).toBe(false);
  });

  it("rejects null, arrays and primitives at the top level", () => {
    expect(isForgeListJson(null)).toBe(false);
    expect(isForgeListJson([])).toBe(false);
    expect(isForgeListJson("oops")).toBe(false);
    expect(isForgeListJson(42)).toBe(false);
  });
});

describe("isForgeRunJson", () => {
  it("accepts an empty object", () => {
    expect(isForgeRunJson({})).toBe(true);
  });

  it("accepts a contract entry with test_results", () => {
    expect(
      isForgeRunJson({
        "test/Foo.t.sol:FooTest": {
          test_results: {
            "testBar()": { status: "Success", success: true },
          },
        },
      })
    ).toBe(true);
  });

  it("rejects when test_results is missing", () => {
    expect(
      isForgeRunJson({
        "test/Foo.t.sol:FooTest": { duration: { secs: 0, nanos: 0 } },
      })
    ).toBe(false);
  });

  it("rejects when contract entry is not an object", () => {
    expect(
      isForgeRunJson({
        "test/Foo.t.sol:FooTest": "not-an-object",
      })
    ).toBe(false);
  });

  it("rejects null and arrays", () => {
    expect(isForgeRunJson(null)).toBe(false);
    expect(isForgeRunJson([])).toBe(false);
  });
});
