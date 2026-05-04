/**
 * v0.5.0 — Mock classroom data.
 *
 * Real students stream in from the backend in v0.7+. This module fakes a
 * 10-seat classroom backed by real GitHub usernames so identicons and
 * avatars render against actual profile pictures.
 */

export type StudentStatusKind =
  | "joined"
  | "cloning"
  | "typing"
  | "tests-running"
  | "tests-done"
  | "attention-requested"
  | "submitted";

export interface MockStudent {
  nick: string;
  displayName: string;
  avatarUrl: string;
  status: StudentStatusKind;
  passed?: number;
  total?: number;
  score?: number;
  lastEventAt: number;
  submittedFiles?: string[];
}

export interface MockClassroom {
  sessionId: string;
  title: string;
  startedAt: number;
  students: MockStudent[];
}

const NICKS = [
  "octocat",
  "torvalds",
  "defunkt",
  "mojombo",
  "pjhyett",
  "wycats",
  "ezmobius",
  "ivey",
  "evanphx",
  "vanpelt",
];

const SUBMITTABLE_FILES = [
  "test/Counter.t.sol",
  "src/Counter.sol",
  "test/Flipper.t.sol",
  "src/Flipper.sol",
  "test/Token.t.sol",
  "src/Token.sol",
];

function pickStatus(): StudentStatusKind {
  // Weighted distribution biased toward in-progress states for a more
  // realistic demo (more dots happening than empty seats).
  const weighted: StudentStatusKind[] = [
    "typing",
    "typing",
    "typing",
    "tests-running",
    "tests-running",
    "tests-done",
    "tests-done",
    "tests-done",
    "attention-requested",
    "submitted",
    "submitted",
    "joined",
    "cloning",
  ];
  return weighted[Math.floor(Math.random() * weighted.length)];
}

function pickFiles(): string[] {
  const count = 1 + Math.floor(Math.random() * 3);
  const shuffled = SUBMITTABLE_FILES.slice().sort(() => Math.random() - 0.5);
  return shuffled.slice(0, count);
}

export function generateMockClassroom(seed = Date.now()): MockClassroom {
  const students: MockStudent[] = NICKS.map((nick, i) => {
    const status = pickStatus();
    const total = 5 + Math.floor(Math.random() * 6); // 5–10
    const hasResults = status === "tests-done" || status === "submitted";
    const passed = hasResults ? Math.floor(Math.random() * (total + 1)) : undefined;
    const score = hasResults && passed !== undefined
      ? Number(((passed / total) * 10).toFixed(1))
      : undefined;
    const submittedFiles = status === "submitted" ? pickFiles() : undefined;
    return {
      nick,
      displayName: nick,
      avatarUrl: `https://github.com/${nick}.png?size=44`,
      status,
      passed,
      total: hasResults ? total : undefined,
      score,
      lastEventAt: seed - Math.floor(Math.random() * 120_000),
      submittedFiles,
    };
  });
  return {
    sessionId: "demo-001",
    title: "TDD Solidity — turma demo",
    startedAt: seed - 30 * 60 * 1000,
    students,
  };
}

export function statusLabel(s: StudentStatusKind): string {
  switch (s) {
    case "joined":
      return "joined";
    case "cloning":
      return "cloning…";
    case "typing":
      return "typing";
    case "tests-running":
      return "running tests…";
    case "tests-done":
      return "tests done";
    case "attention-requested":
      return "needs help";
    case "submitted":
      return "submitted";
  }
}
