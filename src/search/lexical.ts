import type { Database } from "bun:sqlite"

import type { RankedIndexCandidate } from "./rank.js"

function positiveInteger(value: number, label: string): number {
  if (!Number.isInteger(value) || value < 1) {
    throw new RangeError(`${label} must be a positive integer`)
  }
  return value
}

function nonEmptyQuery(query: string): string {
  if (query.length === 0) throw new TypeError("query must be non-empty")
  return query
}

function quoteFtsPhrase(value: string): string {
  return `"${value.replaceAll('"', '""')}"`
}

/** Treat Tool query text as literal lexical input, never as FTS5 query syntax. */
function literalFtsQuery(query: string): string {
  const chunks = Array.from(nonEmptyQuery(query).matchAll(/\S+/gu), ({ 0: chunk }) => chunk)
  if (chunks.length === 0) return '""'
  return chunks.map(quoteFtsPhrase).join(" ")
}

interface CandidateRow {
  readonly index_unit_id: number | bigint
  readonly resource_id: string
  readonly version: number
  readonly unit_kind: RankedIndexCandidate["unitKind"]
  readonly section_index: number | null
  readonly tokens: number
}

function candidate(row: CandidateRow): RankedIndexCandidate {
  const indexUnitID = Number(row.index_unit_id)
  positiveInteger(indexUnitID, "index unit id")
  positiveInteger(row.version, "version")
  if (!Number.isInteger(row.tokens) || row.tokens < 0) {
    throw new Error("Persisted candidate tokens are invalid")
  }
  return Object.freeze({
    indexUnitID,
    resourceID: row.resource_id,
    version: row.version,
    unitKind: row.unit_kind,
    ...(row.section_index === null ? {} : { sectionIndex: row.section_index }),
    tokens: row.tokens,
  })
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

/** Retrieve one authorized Space's lexical candidates in FTS5 rank order. */
export function findLexicalCandidates(
  database: Database,
  spaceID: number,
  query: string,
  resourceID?: string,
): readonly RankedIndexCandidate[] {
  positiveInteger(spaceID, "spaceID")
  const search = literalFtsQuery(query)

  const rows = (resourceID === undefined
    ? database
        .query(
          `SELECT
            index_units.id AS index_unit_id,
            index_units.resource_id,
            index_units.version,
            index_units.unit_kind,
            index_units.section_index,
            COALESCE(sections.tokens, index_units.tokens) AS tokens
           FROM search_fts
           JOIN index_units ON index_units.id = search_fts.index_unit_id
           JOIN resources ON resources.id = index_units.resource_id
           LEFT JOIN sections
             ON sections.resource_id = index_units.resource_id
            AND sections.version = index_units.version
            AND sections.section_index = index_units.section_index
           WHERE search_fts MATCH ?
             AND search_fts.space_id = ?
             AND resources.current_version = index_units.version
           ORDER BY bm25(search_fts), search_fts.rowid`,
        )
        .all(search, spaceID)
    : database
        .query(
          `SELECT
            index_units.id AS index_unit_id,
            index_units.resource_id,
            index_units.version,
            index_units.unit_kind,
            index_units.section_index,
            COALESCE(sections.tokens, index_units.tokens) AS tokens
           FROM search_fts
           JOIN index_units ON index_units.id = search_fts.index_unit_id
           JOIN resources ON resources.id = index_units.resource_id
           LEFT JOIN sections
             ON sections.resource_id = index_units.resource_id
            AND sections.version = index_units.version
            AND sections.section_index = index_units.section_index
           WHERE search_fts MATCH ?
             AND search_fts.space_id = ?
             AND index_units.resource_id = ?
             AND resources.current_version = index_units.version
           ORDER BY bm25(search_fts), search_fts.rowid`,
        )
        .all(search, spaceID, resourceID)) as readonly CandidateRow[]

  return Object.freeze(rows.map(candidate))
}
