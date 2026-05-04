import { describe, expect, it } from "vitest";
import { errorMessage, isErrnoException } from "../src/errors";

describe("errorMessage", () => {
  it("returns the message of an Error instance", () => {
    expect(errorMessage(new Error("boom"))).toBe("boom");
  });

  it("returns a thrown string verbatim", () => {
    expect(errorMessage("plain reason")).toBe("plain reason");
  });

  it("JSON-stringifies plain objects", () => {
    expect(errorMessage({ code: 42, kind: "fail" })).toBe(
      '{"code":42,"kind":"fail"}'
    );
  });

  it("falls back to String(...) when JSON.stringify throws (cycles)", () => {
    const cycle: Record<string, unknown> = {};
    cycle.self = cycle;
    expect(errorMessage(cycle)).toBe("[object Object]");
  });

  it("handles undefined / null without throwing", () => {
    expect(errorMessage(undefined)).toBe(String(undefined));
    expect(errorMessage(null)).toBe(String(null));
  });

  it("preserves message of Error subclasses", () => {
    class CustomError extends Error {
      constructor() {
        super("custom!");
        this.name = "CustomError";
      }
    }
    expect(errorMessage(new CustomError())).toBe("custom!");
  });
});

describe("isErrnoException", () => {
  it("accepts an Error with a string `code`", () => {
    const err = Object.assign(new Error("nope"), { code: "ENOENT" });
    expect(isErrnoException(err)).toBe(true);
  });

  it("rejects a plain Error without `code`", () => {
    expect(isErrnoException(new Error("no code"))).toBe(false);
  });

  it("rejects a plain object that mimics the shape", () => {
    expect(isErrnoException({ message: "x", code: "ENOENT" })).toBe(false);
  });

  it("rejects an Error with a numeric `code`", () => {
    const err = Object.assign(new Error("nope"), { code: 42 });
    expect(isErrnoException(err)).toBe(false);
  });

  it("rejects null/undefined/primitive throws", () => {
    expect(isErrnoException(null)).toBe(false);
    expect(isErrnoException(undefined)).toBe(false);
    expect(isErrnoException("ENOENT")).toBe(false);
  });
});
