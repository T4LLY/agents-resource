import type { Database } from "bun:sqlite"

import type { Model2VecModel } from "../resource/semantic-id/model2vec.js"
import { POTION_CODE_EMBEDDING_DIMENSIONS } from "../storage/vector.js"
import type { IndexUnitKind } from "./fragment.js"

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
