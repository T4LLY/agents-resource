import { readFile } from "node:fs/promises"

import type { Database } from "bun:sqlite"

import {
  authorizeScope,
  type SessionTopology,
} from "../auth/authorize.js"
import { parseResourceScopeSelector } from "../auth/space.js"
import type { TokenCounter } from "../resource/model.js"
import type { Model2VecModel } from "../resource/semantic-id/model2vec.js"
import { withAllocatedResourceID } from "../resource/semantic-id/ordinal.js"
import {
  generateResourceSemanticBase,
  type PotionSemanticBaseGenerator,
} from "../resource/semantic-id/tags.js"
import {
  prepareResourceVersionContent,
  replaceResourceVersionIndex,
  toPersistedUtcTimestamp,
} from "../resource/version.js"
import type { MarkdownFragmenter } from "../search/fragment.js"
import {
  ensureResourceSpace,
  insertResourceRecord,
  insertResourceSectionRecords,
  insertResourceVersionRecord,
} from "../storage/repository.js"

const UTF8_DECODER = new TextDecoder("utf-8", { fatal: true })

export interface StoreResourceInput {
  readonly scope: "self" | "parent" | "child"
  readonly child_id?: string
  readonly content?: string
  readonly file?: string
}

export interface StoreResourceDependencies {
  readonly topology: SessionTopology
  readonly countTokens: TokenCounter
  readonly semanticIDs: PotionSemanticBaseGenerator
  readonly model: Model2VecModel
  readonly fragmenter?: MarkdownFragmenter
  readonly now?: () => Date
}

export interface StoreResourceResult {
  readonly id: string
  readonly version: 1
}

async function readUtf8File(path: string): Promise<string> {
  if (path.trim().length === 0) throw new TypeError("file must be a non-empty path")
  const bytes = await readFile(path)
  try {
    return UTF8_DECODER.decode(bytes)
  } catch (error) {
    throw new TypeError("Resource file must contain valid UTF-8 text", { cause: error })
  }
}

async function resolveStoreBody(input: StoreResourceInput): Promise<string> {
  const hasContent = input.content !== undefined
  const hasFile = input.file !== undefined
  if (hasContent === hasFile) {
    throw new TypeError("store requires exactly one of content or file")
  }
  return hasContent ? input.content! : readUtf8File(input.file!)
}

/** Create one new Resource and its immutable Version 1 atomically. */
export async function storeResource(
  database: Database,
  callerSessionID: string,
  input: StoreResourceInput,
  dependencies: StoreResourceDependencies,
): Promise<StoreResourceResult> {
  const selector = parseResourceScopeSelector(input.scope, input.child_id)
  const space = await authorizeScope(callerSessionID, selector, dependencies.topology)
  const body = await resolveStoreBody(input)
  const prepared = prepareResourceVersionContent(body, dependencies.countTokens)
  const semanticBase = generateResourceSemanticBase(
    dependencies.semanticIDs,
    prepared.body,
    prepared.mime,
  )
  const createdAt = toPersistedUtcTimestamp(dependencies.now?.() ?? new Date())

  return withAllocatedResourceID(database, semanticBase, (allocation) => {
    const spaceID = ensureResourceSpace(database, space)
    insertResourceRecord(database, {
      id: allocation.resourceID,
      spaceID,
      createdAt,
      currentVersion: 1,
    })
    insertResourceVersionRecord(database, {
      resourceID: allocation.resourceID,
      version: 1,
      body: prepared.body,
      mime: prepared.mime,
      versionCreatedAt: createdAt,
      tokens: prepared.tokens,
      lines: prepared.lines,
    })

    const sections = prepared.sections.map((section) =>
      Object.freeze({ resourceID: allocation.resourceID, version: 1, ...section }),
    )
    insertResourceSectionRecords(database, sections)
    replaceResourceVersionIndex(
      database,
      allocation.resourceID,
      Object.freeze({
        resourceID: allocation.resourceID,
        version: 1,
        body: prepared.body,
        mime: prepared.mime,
        versionCreatedAt: createdAt,
        tokens: prepared.tokens,
        lines: prepared.lines,
      }),
      sections,
      dependencies.model,
      dependencies.fragmenter === undefined ? {} : { fragmenter: dependencies.fragmenter },
    )

    return Object.freeze({ id: allocation.resourceID, version: 1 as const })
  })
}
