import type { Database } from "bun:sqlite"

import type { Model2VecModel } from "../resource/semantic-id/model2vec.js"
import { POTION_CODE_EMBEDDING_DIMENSIONS } from "../storage/vector.js"
import type { IndexUnitKind } from "./fragment.js"
import type { SemanticIndexCandidate } from "./rank.js"

function positiveInteger(value: number, label: string): number {
  if (!Number.isInteger(value) || value < 1) {
    throw new RangeError(`${label} must be a positive integer`)
  }
  return value
}

function serializeFloat32(values: Float32Array): Uint8Array {
  const bytes = new Uint8Array(values.length * Float32Array.BYTES_PER_ELEMENT)
  const view = new DataView(bytes.buffer)
  for (let index = 0; index < values.length; index += 1) {
    view.setFloat32(index * Float32Array.BYTES_PER_ELEMENT, values[index]!, true)
  }
  return bytes
}

function deserializeFloat32(bytes: Uint8Array, dimensions: number): Float32Array {
  const expected = dimensions * Float32Array.BYTES_PER_ELEMENT
  if (bytes.byteLength !== expected) {
    throw new Error(
      `Cached embedding byte length ${bytes.byteLength} does not match ${dimensions} dimensions`,
    )
  }
  const values = new Float32Array(dimensions)
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  for (let index = 0; index < dimensions; index += 1) {
    values[index] = view.getFloat32(index * Float32Array.BYTES_PER_ELEMENT, true)
  }
  return values
}

function normalizedEmbedding(model: Model2VecModel, text: string): Float32Array {
  const encoded = model.encode(text)
  if (encoded.length !== model.dimensions) {
    throw new Error(
      `Embedding dimension mismatch: model declares ${model.dimensions}, encode returned ${encoded.length}`,
    )
  }
  const output = new Float32Array(encoded.length)
  for (let index = 0; index < encoded.length; index += 1) {
    const value = encoded[index]!
    if (!Number.isFinite(value)) throw new Error("Embedding contains a non-finite value")
    output[index] = value
  }
  return output
}

export function embeddingProfile(model: Model2VecModel): string {
  if (model.modelID.trim().length === 0) throw new Error("Embedding model id must not be empty")
  positiveInteger(model.dimensions, "embedding dimensions")
  if (model.dimensions !== POTION_CODE_EMBEDDING_DIMENSIONS) {
    throw new Error(
      `Resource semantic index requires ${POTION_CODE_EMBEDDING_DIMENSIONS} dimensions, received ${model.dimensions}`,
    )
  }
  return `${model.modelID}:${model.dimensions}`
}

/**
 * Resolve one deterministic content embedding. Cache persistence is independent
 * from searchable vec0 membership, so a cached row never grants visibility.
 */
export function getOrCreateCachedEmbedding(
  database: Database,
  model: Model2VecModel,
  identity: string,
  text: string,
): Float32Array {
  if (identity.trim().length === 0) throw new TypeError("Embedding identity must not be empty")
  const profile = embeddingProfile(model)
  const row = database
    .query(
      `SELECT dimensions, embedding
       FROM embedding_cache
       WHERE identity = ? AND profile = ?`,
    )
    .get(identity, profile) as
    | { readonly dimensions: number; readonly embedding: Uint8Array }
    | null

  if (row !== null) {
    if (row.dimensions !== model.dimensions) {
      throw new Error("Cached embedding dimensions do not match the active profile")
    }
    return deserializeFloat32(row.embedding, row.dimensions)
  }

  const generated = normalizedEmbedding(model, text)
  database
    .query(
      `INSERT OR IGNORE INTO embedding_cache(
        identity, profile, dimensions, embedding, created_at
      ) VALUES (?, ?, ?, ?, ?)`,
    )
    .run(
      identity,
      profile,
      model.dimensions,
      serializeFloat32(generated),
      new Date().toISOString(),
    )

  const persisted = database
    .query(
      `SELECT dimensions, embedding
       FROM embedding_cache
       WHERE identity = ? AND profile = ?`,
    )
    .get(identity, profile) as
    | { readonly dimensions: number; readonly embedding: Uint8Array }
    | null
  if (persisted === null) throw new Error("Failed to persist embedding cache row")
  if (persisted.dimensions !== model.dimensions) {
    throw new Error("Persisted embedding dimensions do not match the active profile")
  }
  return deserializeFloat32(persisted.embedding, persisted.dimensions)
}

export function insertSemanticIndexRow(
  database: Database,
  indexUnitID: number,
  spaceID: number,
  kind: IndexUnitKind,
  embedding: Float32Array,
): void {
  positiveInteger(indexUnitID, "indexUnitID")
  positiveInteger(spaceID, "spaceID")
  database
    .query(
      `INSERT INTO search_vec(index_unit_id, space_id, unit_kind, embedding)
       VALUES (?, ?, ?, vec_f32(?))`,
    )
    .run(indexUnitID, spaceID, kind, embedding)
}

/** Remove searchable vector membership while the owning index-unit rows still exist. */
export function deleteSemanticIndexRows(
  database: Database,
  indexUnitIDs: readonly number[],
): void {
  const remove = database.query("DELETE FROM search_vec WHERE index_unit_id = ?")
  for (const indexUnitID of indexUnitIDs) {
    remove.run(positiveInteger(indexUnitID, "indexUnitID"))
  }
}

export function encodeSemanticText(
  model: Model2VecModel,
  text: string,
): Float32Array {
  return normalizedEmbedding(model, text)
}

interface SemanticCandidateRow {
  readonly index_unit_id: number | bigint
  readonly resource_id: string
  readonly version: number
  readonly unit_kind: IndexUnitKind
  readonly section_index: number | null
  readonly tokens: number
  readonly distance: number
}

function semanticCandidate(row: SemanticCandidateRow): SemanticIndexCandidate {
  const indexUnitID = Number(row.index_unit_id)
  positiveInteger(indexUnitID, "index unit id")
  positiveInteger(row.version, "version")
  if (!Number.isInteger(row.tokens) || row.tokens < 0) {
    throw new Error("Persisted candidate tokens are invalid")
  }
  if (!Number.isFinite(row.distance) || row.distance < 0) {
    throw new Error("sqlite-vec returned an invalid distance")
  }
  return Object.freeze({
    indexUnitID,
    resourceID: row.resource_id,
    version: row.version,
    unitKind: row.unit_kind,
    ...(row.section_index === null ? {} : { sectionIndex: row.section_index }),
    tokens: row.tokens,
    distance: row.distance,
  })
}

function semanticRowCount(
  database: Database,
  spaceID: number,
  kind?: IndexUnitKind,
): number {
  const row = (kind === undefined
    ? database
        .query(
          `SELECT count(*) AS count
           FROM index_units
           JOIN resources ON resources.id = index_units.resource_id
           WHERE index_units.space_id = ?
             AND index_units.unit_kind <> 'json'
             AND resources.current_version = index_units.version`,
        )
        .get(spaceID)
    : database
        .query(
          `SELECT count(*) AS count
           FROM index_units
           JOIN resources ON resources.id = index_units.resource_id
           WHERE index_units.space_id = ?
             AND index_units.unit_kind = ?
             AND resources.current_version = index_units.version`,
        )
        .get(spaceID, kind)) as { readonly count: number | bigint } | null
  if (row === null) return 0
  const count = Number(row.count)
  if (!Number.isSafeInteger(count) || count < 0) {
    throw new Error("Invalid sqlite-vec candidate count")
  }
  return count
}

/**
 * Retrieve every semantic candidate from one already-authorized Space. Using k
 * equal to the filtered row count avoids introducing an unspecified v1 public
 * candidate limit while keeping nearest-neighbor work inside sqlite-vec.
 */
export function findSemanticCandidates(
  database: Database,
  spaceID: number,
  embedding: Float32Array,
  kind?: IndexUnitKind,
): readonly SemanticIndexCandidate[] {
  positiveInteger(spaceID, "spaceID")
  if (embedding.length !== POTION_CODE_EMBEDDING_DIMENSIONS) {
    throw new RangeError(
      `Semantic query requires ${POTION_CODE_EMBEDDING_DIMENSIONS} dimensions`,
    )
  }
  const count = semanticRowCount(database, spaceID, kind)
  if (count === 0) return Object.freeze([])

  const rows = (kind === undefined
    ? database
        .query(
          `SELECT
            search_vec.index_unit_id,
            index_units.resource_id,
            index_units.version,
            index_units.unit_kind,
            index_units.section_index,
            COALESCE(sections.tokens, index_units.tokens) AS tokens,
            search_vec.distance
           FROM search_vec
           JOIN index_units ON index_units.id = search_vec.index_unit_id
           JOIN resources ON resources.id = index_units.resource_id
           LEFT JOIN sections
             ON sections.resource_id = index_units.resource_id
            AND sections.version = index_units.version
            AND sections.section_index = index_units.section_index
           WHERE search_vec.embedding MATCH ?
             AND search_vec.space_id = ?
             AND k = ?
             AND resources.current_version = index_units.version
           ORDER BY search_vec.distance`,
        )
        .all(embedding, spaceID, count)
    : database
        .query(
          `SELECT
            search_vec.index_unit_id,
            index_units.resource_id,
            index_units.version,
            index_units.unit_kind,
            index_units.section_index,
            COALESCE(sections.tokens, index_units.tokens) AS tokens,
            search_vec.distance
           FROM search_vec
           JOIN index_units ON index_units.id = search_vec.index_unit_id
           JOIN resources ON resources.id = index_units.resource_id
           LEFT JOIN sections
             ON sections.resource_id = index_units.resource_id
            AND sections.version = index_units.version
            AND sections.section_index = index_units.section_index
           WHERE search_vec.embedding MATCH ?
             AND search_vec.space_id = ?
             AND search_vec.unit_kind = ?
             AND k = ?
             AND resources.current_version = index_units.version
           ORDER BY search_vec.distance`,
        )
        .all(embedding, spaceID, kind, count)) as readonly SemanticCandidateRow[]

  const candidates = rows.map(semanticCandidate)
  candidates.sort((left, right) => {
    const distance = left.distance - right.distance
    return distance !== 0 ? distance : left.indexUnitID - right.indexUnitID
  })
  return Object.freeze(candidates)
}
