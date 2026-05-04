import * as path from "path";

export type DecodedId =
  | { kind: "root" }
  | { kind: "path"; filePath: string }
  | { kind: "contract"; filePath: string; contract: string }
  | { kind: "test"; filePath: string; contract: string; fn: string };

export function encodePathId(filePath: string): string {
  return `path:${filePath}`;
}

export function encodeContractId(filePath: string, contract: string): string {
  return `contract:${filePath}:${contract}`;
}

export function encodeTestId(
  filePath: string,
  contract: string,
  fn: string
): string {
  return `test:${filePath}:${contract}:${fn}`;
}

export function decodeId(id: string): DecodedId {
  if (id === "root") {
    return { kind: "root" };
  }

  const colon = id.indexOf(":");
  if (colon === -1) {
    return { kind: "root" };
  }

  const prefix = id.slice(0, colon);
  const rest = id.slice(colon + 1);

  switch (prefix) {
    case "path":
      return { kind: "path", filePath: rest };
    case "contract": {
      // rest = "<filePath>:<contract>"
      const idx = rest.lastIndexOf(":");
      if (idx === -1) return { kind: "root" };
      return {
        kind: "contract",
        filePath: rest.slice(0, idx),
        contract: rest.slice(idx + 1),
      };
    }
    case "test": {
      // rest = "<filePath>:<contract>:<fn>"
      const lastIdx = rest.lastIndexOf(":");
      if (lastIdx === -1) return { kind: "root" };
      const fn = rest.slice(lastIdx + 1);
      const remainder = rest.slice(0, lastIdx);
      const contractIdx = remainder.lastIndexOf(":");
      if (contractIdx === -1) return { kind: "root" };
      return {
        kind: "test",
        filePath: remainder.slice(0, contractIdx),
        contract: remainder.slice(contractIdx + 1),
        fn,
      };
    }
    default:
      return { kind: "root" };
  }
}

export function filtersFromId(id: string): string[] {
  const decoded = decodeId(id);
  switch (decoded.kind) {
    case "root":
      return [];
    case "path":
      return ["--match-path", decoded.filePath];
    case "contract":
      return [
        "--match-path",
        decoded.filePath,
        "--match-contract",
        decoded.contract,
      ];
    case "test":
      return [
        "--match-path",
        decoded.filePath,
        "--match-contract",
        decoded.contract,
        "--match-test",
        `^${decoded.fn}$`,
      ];
  }
}

export function labelForPath(filePath: string): string {
  return path.basename(filePath);
}
