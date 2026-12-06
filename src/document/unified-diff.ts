import { parsePatch } from "diff"

/** Check the existing apply contract without reading a Resource or file. */
export function assertUnifiedDiffHunks(patch: string): void {
  if (!parsePatch(patch).some(({ hunks }) => hunks.length > 0)) {
    throw new TypeError("diff must contain at least one unified diff hunk")
  }
}
