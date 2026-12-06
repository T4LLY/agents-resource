import { withPublicResourceID } from "../resource/public-id.js"
import { readFile } from "node:fs/promises"

import type { Database } from "bun:sqlite"

import type { ResourceToolDefinition, ResourceToolExecutionContext } from "../adapter/opencode.js"

import {
  jsonResult,
  optionalString,
  requireString,
  resolveToolFilePath,
  runAbortable,
} from "./arguments.js"
import { resolveResourceToolDatabase, type ResourceToolDatabase } from "./database.js"

import {
  authorizeScope,
  resolveResourceSpaceRootSessionID,
  type SessionTopology,
} from "../auth/authorize.js"
import { parseResourceScopeSelector } from "../auth/space.js"
import type { TokenCounter } from "../resource/model.js"
import type { Model2VecModel } from "../resource/semantic-id/model2vec.js"
import {
  previewResourceIDAllocation,
  ResourceIDAllocationConflict,
  withAllocatedResourceID,
} from "../resource/semantic-id/ordinal.js"
import {
  generateResourceSemanticBase,
  type PotionSemanticBaseGenerator,
} from "../resource/semantic-id/tags.js"
import {
  prepareResourceVersionContent,
  prepareResourceVersionIndex,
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

const UTF8_DECODER = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true })

export interface StoreResourceInput {
  readonly scope: "self" | "parent" | "child"
  readonly child_id?: string
  readonly content?: string
  readonly file?: string
}

export interface StoreResourceDependencies {
  readonly topology: SessionTopology
  readonly countTokens: TokenCounter
  readonly semanticIDs: Pick<PotionSemanticBaseGenerator, "generate">
  readonly model: Model2VecModel
  readonly fragmenter?: MarkdownFragmenter
  readonly now?: () => Date
  readonly abort?: AbortSignal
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
  dependencies.abort?.throwIfAborted()
  const selector = parseResourceScopeSelector(input.scope, input.child_id)
  const space = await authorizeScope(callerSessionID, selector, dependencies.topology)
  dependencies.abort?.throwIfAborted()
  const body = await resolveStoreBody(input)
  dependencies.abort?.throwIfAborted()
  // Revalidate ownership after asynchronous file input, before preparing any writes.
  const rootSessionID = await resolveResourceSpaceRootSessionID(space, dependencies.topology)
  dependencies.abort?.throwIfAborted()
  const prepared = prepareResourceVersionContent(body, dependencies.countTokens)
  const semanticBase = generateResourceSemanticBase(
    dependencies.semanticIDs,
    prepared.body,
    prepared.mime,
  )
  const createdAt = toPersistedUtcTimestamp(dependencies.now?.() ?? new Date())

  for (;;) {
    dependencies.abort?.throwIfAborted()
    const preview = previewResourceIDAllocation(database, semanticBase)
    const versionRecord = Object.freeze({
      resourceID: preview.resourceID,
      version: 1,
      body: prepared.body,
      mime: prepared.mime,
      versionCreatedAt: createdAt,
      tokens: prepared.tokens,
      lines: prepared.lines,
    })
    const sections = prepared.sections.map((section) =>
      Object.freeze({ resourceID: preview.resourceID, version: 1, ...section }),
    )
    dependencies.abort?.throwIfAborted()
    const preparedIndex = prepareResourceVersionIndex(
      database,
      versionRecord,
      sections,
      dependencies.model,
      dependencies.fragmenter === undefined ? {} : { fragmenter: dependencies.fragmenter },
    )

    dependencies.abort?.throwIfAborted()
    try {
      return withAllocatedResourceID(database, semanticBase, (allocation) => {
        const spaceID = ensureResourceSpace(database, space)
        insertResourceRecord(database, {
          id: allocation.resourceID,
          spaceID,
          rootSessionID,
          createdAt,
          currentVersion: 1,
        })
        insertResourceVersionRecord(database, versionRecord)
        insertResourceSectionRecords(database, sections)
        replaceResourceVersionIndex(
          database,
          allocation.resourceID,
          versionRecord,
          preparedIndex,
        )

        return Object.freeze({ id: allocation.resourceID, version: 1 as const })
      }, preview.resourceID)
    } catch (error) {
      if (error instanceof ResourceIDAllocationConflict) continue
      throw error
    }
  }
}


export function createStoreResourceTool(
  database: ResourceToolDatabase,
  dependencies: StoreResourceDependencies,
): ResourceToolDefinition {
  return Object.freeze({
    description: "Store a new Resource in a private or direct parent-child shared scope.",
    args: Object.freeze({
      scope: Object.freeze({ type: "string" as const, minLength: 1 }),
      child_id: Object.freeze({ type: "string" as const, optional: true, minLength: 1 }),
      content: Object.freeze({ type: "string" as const, optional: true }),
      file: Object.freeze({ type: "string" as const, optional: true, minLength: 1 }),
    }),
    async execute(args: Readonly<Record<string, unknown>>, context: ResourceToolExecutionContext) {
      const scope = requireString(args, "scope")
      if (scope !== "self" && scope !== "parent" && scope !== "child") {
        throw new TypeError("scope must be self, parent, or child")
      }
      const childID = optionalString(args, "child_id")
      const content = optionalString(args, "content", { allowEmpty: true })
      const file = optionalString(args, "file")
      const resolvedFile =
        file === undefined ? undefined : resolveToolFilePath(file, context.directory)
      const invocationDependencies =
        context.abort === undefined ? dependencies : { ...dependencies, abort: context.abort }
      const result = await runAbortable(context, () =>
        storeResource(
          resolveResourceToolDatabase(database, context),
          context.sessionID,
          {
            scope,
            ...(childID === undefined ? {} : { child_id: childID }),
            ...(content === undefined ? {} : { content }),
            ...(resolvedFile === undefined ? {} : { file: resolvedFile }),
          },
          invocationDependencies,
        ),
      )
      return jsonResult(withPublicResourceID(result))
    },
  })
}
