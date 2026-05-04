import { describe, expect, it } from "vitest";
import {
  generateMockClassroom,
  MockStudent,
  statusLabel,
  StudentStatusKind,
} from "../src/professor/mockData";

const ALL_STATUSES: StudentStatusKind[] = [
  "joined",
  "cloning",
  "typing",
  "tests-running",
  "tests-done",
  "attention-requested",
  "submitted",
];

describe("statusLabel", () => {
  it("returns a non-empty label for every status", () => {
    for (const s of ALL_STATUSES) {
      expect(statusLabel(s).length).toBeGreaterThan(0);
    }
  });

  it("returns specific human-readable strings for known kinds", () => {
    expect(statusLabel("joined")).toBe("joined");
    expect(statusLabel("cloning")).toBe("cloning…");
    expect(statusLabel("submitted")).toBe("submitted");
    expect(statusLabel("attention-requested")).toBe("needs help");
  });
});

describe("generateMockClassroom", () => {
  it("returns the canonical 10-seat demo classroom", () => {
    const room = generateMockClassroom();
    expect(room.students).toHaveLength(10);
    expect(room.title).toBe("Demo class");
    expect(room.sessionId).toBe("demo-001");
  });

  it("startedAt is 30 minutes before the seed", () => {
    const seed = 1_700_000_000_000;
    const room = generateMockClassroom(seed);
    expect(room.startedAt).toBe(seed - 30 * 60 * 1000);
  });

  it("avatar URL points at github profile picture", () => {
    const room = generateMockClassroom(42);
    for (const s of room.students) {
      expect(s.avatarUrl).toMatch(/^https:\/\/github\.com\/.+\.png\?size=44$/);
    }
  });

  it("uses unique nicks across the seat list", () => {
    const room = generateMockClassroom(1);
    const nicks = room.students.map((s) => s.nick);
    expect(new Set(nicks).size).toBe(nicks.length);
  });

  it("submission metadata only appears when status is `submitted`", () => {
    const room = generateMockClassroom(7);
    for (const s of room.students) {
      if (s.status === "submitted") {
        expect(s.branchName).toBeDefined();
        expect(s.shortSha).toMatch(/^[0-9a-f]{7}$/);
        expect(s.commitCount).toBeGreaterThan(0);
        expect(s.submittedFiles?.length ?? 0).toBeGreaterThan(0);
      } else {
        expect(s.branchName).toBeUndefined();
        expect(s.shortSha).toBeUndefined();
        expect(s.commitCount).toBeUndefined();
        expect(s.submittedFiles).toBeUndefined();
      }
    }
  });

  it("test results only present for tests-done / submitted students", () => {
    const room = generateMockClassroom(123);
    for (const s of room.students) {
      const hasResults =
        s.status === "tests-done" || s.status === "submitted";
      expect(s.passed !== undefined).toBe(hasResults);
      expect(s.total !== undefined).toBe(hasResults);
      expect(s.score !== undefined).toBe(hasResults);
      if (hasResults) {
        expect(s.passed!).toBeGreaterThanOrEqual(0);
        expect(s.total!).toBeGreaterThanOrEqual(s.passed!);
      }
    }
  });

  it("submitted file marker is one of A/M/D, with consistent counts", () => {
    const room = generateMockClassroom(999);
    for (const s of room.students) {
      for (const f of s.submittedFiles ?? []) {
        expect(["A", "M", "D"]).toContain(f.marker);
        if (f.marker === "A") expect(f.removed).toBe(0);
        if (f.marker === "D") expect(f.added).toBe(0);
        expect(f.added).toBeGreaterThanOrEqual(0);
        expect(f.removed).toBeGreaterThanOrEqual(0);
      }
    }
  });

  it("lastEventAt is in the recent past relative to the seed", () => {
    const seed = 1_700_000_000_000;
    const room = generateMockClassroom(seed);
    for (const s of room.students) {
      expect(s.lastEventAt).toBeLessThanOrEqual(seed);
      expect(s.lastEventAt).toBeGreaterThanOrEqual(seed - 120_000);
    }
  });

  it("status is always a known kind", () => {
    const room = generateMockClassroom(555);
    for (const s of room.students as MockStudent[]) {
      expect(ALL_STATUSES).toContain(s.status);
    }
  });
});
