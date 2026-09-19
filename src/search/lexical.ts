import type { Database } from "bun:sqlite"

function positiveInteger(value: number, label: string): number {
  if (!Number.isInteger(value) || value < 1) {
    throw new RangeError(`${label} must be a positive integer`)
  }
  return value
}

export function insertLexicalIndexRow(
  database: Database,
  indexUnitID: number,
  spaceID: number,
  text: string,
): void {
  positiveInteger(indexUnitID, "indexUnitID")
  positiveInteger(spaceID, "spaceID")
  database
    .query(
      "INSERT INTO search_fts(rowid, index_unit_id, space_id, text) VALUES (?, ?, ?, ?)",
    )
    .run(indexUnitID, indexUnitID, spaceID, text)
}

/** Remove searchable FTS membership while the owning index-unit rows still exist. */
export function deleteLexicalIndexRows(
  database: Database,
  indexUnitIDs: readonly number[],
): void {
  const remove = database.query("DELETE FROM search_fts WHERE rowid = ?")
  for (const indexUnitID of indexUnitIDs) {
    remove.run(positiveInteger(indexUnitID, "indexUnitID"))
  }
}
