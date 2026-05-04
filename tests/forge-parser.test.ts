import { describe, expect, it } from "vitest";
import { isForgeRunJson } from "../src/forge/json";
import { parseForgeJson, parseForgeJsonAs } from "../src/forge/parser";

describe("parseForgeJson", () => {
  it("parses a single-line JSON object", () => {
    expect(parseForgeJson('{"a":1}')).toEqual({ a: 1 });
  });

  it("ignores compiler banners and warnings above the JSON", () => {
    const stdout = [
      "Compiler run successful",
      "Warning: foo",
      'Downloading solc 0.8.20...',
      '{"test/Foo.t.sol":{"FooTest":["testBar()"]}}',
    ].join("\n");
    expect(parseForgeJson(stdout)).toEqual({
      "test/Foo.t.sol": { FooTest: ["testBar()"] },
    });
  });

  it("picks the LAST JSON-looking line when several appear", () => {
    const stdout = ['{"warning":true}', '{"actual":42}'].join("\n");
    expect(parseForgeJson(stdout)).toEqual({ actual: 42 });
  });

  it("falls back to first-brace-to-end when JSON is pretty-printed across lines", () => {
    const stdout = ["Compiling...", "{", '  "key": "value"', "}", ""].join(
      "\n"
    );
    expect(parseForgeJson(stdout)).toEqual({ key: "value" });
  });

  it("tolerates CRLF line endings", () => {
    expect(parseForgeJson('preamble\r\n{"a":1}\r\n')).toEqual({ a: 1 });
  });

  it("throws when no JSON is present", () => {
    expect(() => parseForgeJson("nothing here")).toThrow(
      /Could not find valid JSON/
    );
  });

  it("throws when only invalid JSON-ish lines exist", () => {
    expect(() => parseForgeJson("{not json}\n{also not}")).toThrow(
      /Could not find valid JSON/
    );
  });

  it("ignores leading/trailing whitespace on the JSON line", () => {
    expect(parseForgeJson('   {"a":1}   ')).toEqual({ a: 1 });
  });
});

describe("parseForgeJsonAs", () => {
  it("returns the parsed value when guard passes", () => {
    const stdout =
      '{"test/Foo.t.sol:FooTest":{"test_results":{"testBar()":{"status":"Success","success":true}}}}';
    const parsed = parseForgeJsonAs(stdout, isForgeRunJson, "forge run");
    expect(Object.keys(parsed)).toContain("test/Foo.t.sol:FooTest");
  });

  it("throws a labelled error when the guard rejects the shape", () => {
    expect(() =>
      parseForgeJsonAs('{"unexpected":42}', isForgeRunJson, "forge run")
    ).toThrow(/forge run/);
  });

  it("propagates the underlying parse error if no JSON is present", () => {
    expect(() =>
      parseForgeJsonAs("not json at all", isForgeRunJson, "forge run")
    ).toThrow(/Could not find valid JSON/);
  });
});
