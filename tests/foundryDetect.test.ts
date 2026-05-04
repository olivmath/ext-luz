import { describe, expect, it, vi } from "vitest";

// foundryDetect.ts imports `vscode` at module top-level (used inside
// detectFoundryRepo). We don't exercise that path here — only the pure
// URL helpers — but the import needs to resolve under node, so stub it.
vi.mock("vscode", () => ({
  workspace: {
    workspaceFolders: undefined,
  },
}));

import {
  isGitHubUrl,
  parseGitHubRemote,
} from "../src/professor/foundryDetect";

describe("parseGitHubRemote", () => {
  it("parses https://github.com/owner/repo", () => {
    expect(parseGitHubRemote("https://github.com/owner/repo")).toEqual({
      owner: "owner",
      repo: "repo",
    });
  });

  it("parses https://github.com/owner/repo.git", () => {
    expect(
      parseGitHubRemote("https://github.com/owner/repo.git")
    ).toEqual({ owner: "owner", repo: "repo" });
  });

  it("parses https://github.com/owner/repo/ (trailing slash)", () => {
    expect(parseGitHubRemote("https://github.com/owner/repo/")).toEqual({
      owner: "owner",
      repo: "repo",
    });
  });

  it("parses http://github.com/owner/repo.git", () => {
    expect(
      parseGitHubRemote("http://github.com/owner/repo.git")
    ).toEqual({ owner: "owner", repo: "repo" });
  });

  it("parses git@github.com:owner/repo.git", () => {
    expect(
      parseGitHubRemote("git@github.com:owner/repo.git")
    ).toEqual({ owner: "owner", repo: "repo" });
  });

  it("parses git@github.com:owner/repo (no .git)", () => {
    expect(parseGitHubRemote("git@github.com:owner/repo")).toEqual({
      owner: "owner",
      repo: "repo",
    });
  });

  it("parses ssh://git@github.com/owner/repo.git", () => {
    expect(
      parseGitHubRemote("ssh://git@github.com/owner/repo.git")
    ).toEqual({ owner: "owner", repo: "repo" });
  });

  it("parses ssh://git@github.com/owner/repo (no .git)", () => {
    expect(
      parseGitHubRemote("ssh://git@github.com/owner/repo")
    ).toEqual({ owner: "owner", repo: "repo" });
  });

  it("returns undefined for GitLab URLs", () => {
    expect(
      parseGitHubRemote("https://gitlab.com/owner/repo.git")
    ).toBeUndefined();
  });

  it("returns undefined for Bitbucket URLs", () => {
    expect(
      parseGitHubRemote("https://bitbucket.org/owner/repo")
    ).toBeUndefined();
  });

  it("returns undefined for non-URL strings", () => {
    expect(parseGitHubRemote("not a url at all")).toBeUndefined();
  });

  it("returns undefined for empty input", () => {
    expect(parseGitHubRemote("")).toBeUndefined();
  });

  it("returns undefined for incomplete GitHub URL (no repo segment)", () => {
    expect(parseGitHubRemote("https://github.com/owner")).toBeUndefined();
  });
});

describe("isGitHubUrl", () => {
  it("accepts https://github.com/x/y", () => {
    expect(isGitHubUrl("https://github.com/x/y")).toBe(true);
  });

  it("accepts http://github.com/x/y", () => {
    expect(isGitHubUrl("http://github.com/x/y")).toBe(true);
  });

  it("accepts git@github.com:x/y.git", () => {
    expect(isGitHubUrl("git@github.com:x/y.git")).toBe(true);
  });

  it("accepts ssh://git@github.com/x/y", () => {
    expect(isGitHubUrl("ssh://git@github.com/x/y")).toBe(true);
  });

  it("accepts git://github.com/x/y.git", () => {
    expect(isGitHubUrl("git://github.com/x/y.git")).toBe(true);
  });

  it("rejects https://gitlab.com/x/y", () => {
    expect(isGitHubUrl("https://gitlab.com/x/y")).toBe(false);
  });

  it("rejects random text", () => {
    expect(isGitHubUrl("random text")).toBe(false);
  });

  it("rejects empty string", () => {
    expect(isGitHubUrl("")).toBe(false);
  });
});
