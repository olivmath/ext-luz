export interface RepoCoords {
  owner: string;
  repo: string;
}

/**
 * Parse a GitHub repository reference into `{ owner, repo }`.
 * Accepts:
 *   - short form:  `owner/repo`
 *   - SSH form:    `git@github.com:owner/repo(.git)?`
 *   - HTTPS form:  `https://github.com/owner/repo(.git)?/?`
 *
 * Returns `undefined` for empty input or unrecognized formats.
 */
export function parseRepoCoords(input: string): RepoCoords | undefined {
  if (!input) return undefined;

  const short = input.match(/^([\w.-]+)\/([\w.-]+?)(?:\.git)?$/);
  if (short) return { owner: short[1]!, repo: short[2]! };

  const ssh = input.match(/^git@github\.com:([\w.-]+)\/([\w.-]+?)(?:\.git)?$/);
  if (ssh) return { owner: ssh[1]!, repo: ssh[2]! };

  const https = input.match(
    /^https?:\/\/github\.com\/([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/
  );
  if (https) return { owner: https[1]!, repo: https[2]! };

  return undefined;
}
