import { parsePublicResourceID, RESOURCE_ID_DESCRIPTION, withPublicResourceID } from "../resource/public-id.js"
import { readFile } from "node:fs/promises"

import type { Database } from "bun:sqlite"
import { applyPatch } from "diff"
import { assertUnifiedDiffHunks } from "../document/unified-diff.js"

import type { ResourceToolDefinition, ResourceToolExecutionContext } from "../adapter/opencode.js"

import {
  jsonResult,
  optionalString,
  resolveToolFilePath,
  runAbortable,
} from "./arguments.js"
import { resolveResourceToolDatabase, type ResourceToolDatabase } from "./database.js"

import { assertSpaceAccessible, type SessionTopology } from "../auth/authorize.js"
import type { TokenCounter } from "../resource/model.js"
import type { Model2VecModel } from "../resource/semantic-id/model2vec.js"
import {
  prepareResourceVersionContent,
  prepareResourceVersionIndex,
  readAuthorizedResourceVersion,
  replaceResourceVersionIndex,
  toPersistedUtcTimestamp,
} from "../resource/version.js"
import type { MarkdownFragmenter } from "../search/fragment.js"
import { withImmediateTransaction } from "../storage/database.js"
import {
  getResourceRecord,
  insertResourceSectionRecords,
  insertResourceVersionRecord,
  updateResourceCurrentVersion,
} from "../storage/repository.js"

const UTF8_DECODER = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true })

export interface ApplyResourceInput {
  readonly id: string
  readonly diff?: string
  readonly file?: string
}

export interface ApplyResourceDependencies {
  readonly topology: SessionTopology
  readonly countTokens: TokenCounter
  readonly model: Model2VecModel
  readonly fragmenter?: MarkdownFragmenter
  readonly now?: () => Date
  readonly abort?: AbortSignal
}

export interface ApplyResourceResult {
  readonly id: string
  readonly version: number
}

async function readUtf8File(path: string): Promise<string> {
  if (path.trim().length === 0) throw new TypeError("file must be a non-empty path")
  const bytes = await readFile(path)
  try {
    return UTF8_DECODER.decode(bytes)
  } catch (error) {
    throw new TypeError("Diff file must contain valid UTF-8 text", { cause: error })
  }
}

async function resolveDiff(input: ApplyResourceInput): Promise<string> {
  const hasDiff = input.diff !== undefined
  const hasFile = input.file !== undefined
  if (hasDiff === hasFile) {
    throw new TypeError("apply requires exactly one of diff or file")
  }
  return hasDiff ? input.diff! : readUtf8File(input.file!)
}

/** Apply a unified diff to only the current Version and append one immutable Version. */
export async function applyResourceDiff(
  database: Database,
  callerSessionID: string,
  input: ApplyResourceInput,
  dependencies: ApplyResourceDependencies,
): Promise<ApplyResourceResult> {
  dependencies.abort?.throwIfAborted()
  const selected = await readAuthorizedResourceVersion(
    database,
    callerSessionID,
    input.id,
    dependencies.topology,
  )
  dependencies.abort?.throwIfAborted()
  const patch = await resolveDiff(input)
  dependencies.abort?.throwIfAborted()
  // File I/O can suspend long enough for the direct edge to be revoked.
  await assertSpaceAccessible(callerSessionID, selected.resource.space, dependencies.topology)
  dependencies.abort?.throwIfAborted()
  assertUnifiedDiffHunks(patch)

  const patched = applyPatch(selected.version.body, patch)
  if (patched === false) {
    throw new Error("Unified diff does not apply cleanly to the current Resource version")
  }
  if (patched === selected.version.body) {
    throw new Error("Unified diff must change the current Resource version")
  }

  const prepared = prepareResourceVersionContent(patched, dependencies.countTokens)
  const nextVersion = selected.version.version + 1
  const versionCreatedAt = toPersistedUtcTimestamp(dependencies.now?.() ?? new Date())
  const versionRecord = Object.freeze({
    resourceID: selected.resource.id,
    version: nextVersion,
    body: prepared.body,
    mime: prepared.mime,
    versionCreatedAt,
    tokens: prepared.tokens,
    lines: prepared.lines,
  })
  const sections = prepared.sections.map((section) =>
    Object.freeze({ resourceID: selected.resource.id, version: nextVersion, ...section }),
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
  return withImmediateTransaction(database, () => {
    const current = getResourceRecord(database, selected.resource.id)
    if (current === undefined) throw new Error("Resource disappeared before apply committed")
    if (current.currentVersion !== selected.version.version) {
      throw new Error("Resource current version changed before apply committed")
    }

    insertResourceVersionRecord(database, versionRecord)
    insertResourceSectionRecords(database, sections)
    updateResourceCurrentVersion(
      database,
      selected.resource.id,
      selected.version.version,
      nextVersion,
    )
    replaceResourceVersionIndex(
      database,
      selected.resource.id,
      versionRecord,
      preparedIndex,
    )

    return Object.freeze({ id: selected.resource.id, version: nextVersion })
  })
}


export function createApplyResourceTool(
  database: ResourceToolDatabase,
  dependencies: ApplyResourceDependencies,
): ResourceToolDefinition {
  return Object.freeze({
    description: "Apply one unified diff to the current Resource version.",
    args: Object.freeze({
      id: Object.freeze({ type: "string" as const, minLength: 1, description: RESOURCE_ID_DESCRIPTION }),
      diff: Object.freeze({ type: "string" as const, optional: true, minLength: 1 }),
      file: Object.freeze({ type: "string" as const, optional: true, minLength: 1 }),
    }),
    async execute(args: Readonly<Record<string, unknown>>, context: ResourceToolExecutionContext) {
      const id = parsePublicResourceID(args["id"])
      const diff = optionalString(args, "diff")
      const file = optionalString(args, "file")
      const resolvedFile =
        file === undefined ? undefined : resolveToolFilePath(file, context.directory)
      const invocationDependencies =
        context.abort === undefined ? dependencies : { ...dependencies, abort: context.abort }
      const result = await runAbortable(context, () =>
        applyResourceDiff(
          resolveResourceToolDatabase(database, context),
          context.sessionID,
          {
            id,
            ...(diff === undefined ? {} : { diff }),
            ...(resolvedFile === undefined ? {} : { file: resolvedFile }),
          },
          invocationDependencies,
        ),
      )
      return jsonResult(withPublicResourceID(result))
    },
  })
}
