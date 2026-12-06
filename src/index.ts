import type { Database } from "bun:sqlite"

import {
  createOpenCodeResourcePlugin,
  type ResourceOpenCodeHost,
  type ResourceToolExecutionContext,
  type ResourceToolRegistration,
} from "./adapter/opencode.js"
import { createResourceActionRegistry } from "./exposure/action-registry.js"
import { createCodeResourceTools, createDirectResourceTool, readResourceExposureMode } from "./exposure/direct-tool.js"
import type { TokenCounter } from "./resource/model.js"
import type { Model2VecModel } from "./resource/semantic-id/model2vec.js"
import type { PotionSemanticBaseGenerator } from "./resource/semantic-id/tags.js"
import type { MarkdownFragmenter } from "./search/fragment.js"
import type { QueryRankingPolicy } from "./search/query.js"
import { WorkspaceResourceDatabases } from "./storage/database.js"
import { reclaimMissingRootResources } from "./storage/root-cleanup.js"
import { createApplyResourceTool } from "./tools/apply.js"
import { createDiffResourceTool } from "./tools/diff.js"
import { createGetResourceTool } from "./tools/get.js"
import { createInfoResourceTool } from "./tools/info.js"
import { createLikeResourceTool } from "./tools/like.js"
import { createLinesResourceTool } from "./tools/lines.js"
import { createQueryResourceTool } from "./tools/query.js"
import { createSearchResourceTool } from "./tools/search.js"
import { createSectionsResourceTool } from "./tools/sections.js"
import { createSliceResourceTool } from "./tools/slice.js"
import { createStoreResourceTool } from "./tools/store.js"
import type { ResourceToolDatabase } from "./tools/database.js"

export {
  createOpenCodeResourcePlugin,
  type OpenCodeResourcePluginOptions,
  type ResourceOpenCodeHost,
  type ResourceSessionInfo,
  type ResourceSessionTopology,
  type ResourceToolArgument,
  type ResourceToolDefinition,
  type ResourceToolExecutionContext,
  type ResourceToolRegistration,
} from "./adapter/opencode.js"
export type { ResourceToolDatabase } from "./tools/database.js"

export interface ResourceToolRuntime {
  readonly database: ResourceToolDatabase
  readonly countTokens: TokenCounter
  readonly semanticIDs: Pick<PotionSemanticBaseGenerator, "generate">
  readonly model: Model2VecModel
  readonly ranking: QueryRankingPolicy
  readonly fragmenter?: MarkdownFragmenter
  readonly now?: () => Date
}

export interface ResourceOpenCodePluginRuntime
  extends Omit<ResourceToolRuntime, "database"> {
  readonly id: string
  readonly prepareTool?: (name: string) => Promise<void>
}

/** Compose the complete public Resource Tool surface from project-owned Tool modules. */
export function createResourceToolRegistration(
  host: ResourceOpenCodeHost,
  runtime: ResourceToolRuntime,
): ResourceToolRegistration {
  const writeDependencies = {
    topology: host.topology,
    countTokens: runtime.countTokens,
    model: runtime.model,
    ...(runtime.fragmenter === undefined ? {} : { fragmenter: runtime.fragmenter }),
    ...(runtime.now === undefined ? {} : { now: runtime.now }),
  }

  return Object.freeze({
    store: createStoreResourceTool(runtime.database, {
      semanticIDs: runtime.semanticIDs,
      ...writeDependencies,
    }),
    apply: createApplyResourceTool(runtime.database, writeDependencies),
    diff: createDiffResourceTool(runtime.database, host.topology),
    get: createGetResourceTool(runtime.database, host.topology),
    info: createInfoResourceTool(runtime.database, host.topology),
    sections: createSectionsResourceTool(runtime.database, host.topology),
    slice: createSliceResourceTool(runtime.database, host.topology),
    lines: createLinesResourceTool(runtime.database, host.topology),
    search: createSearchResourceTool(runtime.database, runtime.countTokens, host.topology),
    query: createQueryResourceTool(runtime.database, {
      topology: host.topology,
      model: runtime.model,
      ranking: runtime.ranking,
      ...(runtime.fragmenter === undefined ? {} : { fragmenter: runtime.fragmenter }),
    }),
    like: createLikeResourceTool(runtime.database, {
      topology: host.topology,
      model: runtime.model,
      ...(runtime.fragmenter === undefined ? {} : { fragmenter: runtime.fragmenter }),
    }),
  })
}

function requireWorkspaceRoot(context: ResourceToolExecutionContext): string {
  const worktree = context.worktree?.trim()
  if (worktree === undefined || worktree.length === 0) {
    throw new Error("OpenCode worktree context is required for workspace-local Resource storage")
  }
  return worktree
}

/** Register the complete Resource Tool surface through the normalized OVA boundary. */
export function createResourceOpenCodePlugin(
  runtime: ResourceOpenCodePluginRuntime,
) {
  const cleanups = new WeakMap<ResourceOpenCodeHost, () => Promise<void>>()
  return createOpenCodeResourcePlugin({
    id: runtime.id,
    selectExposure(generation, options) {
      return readResourceExposureMode(generation, options) === "code"
        ? { codemode: true, namespace: { name: "resource", description: "Session-scoped Resource tools" } }
        : { codemode: false }
    },
    createTools(host, exposure) {
      const databases = new WorkspaceResourceDatabases()
      const startupByDatabase = new Map<Database, Promise<void>>()
      const activeTools = new Set<Promise<string>>()
      const invocationDatabases = new WeakMap<ResourceToolExecutionContext, Database>()
      let disposed = false
      let disposal: Promise<void> | undefined

      async function beforeTool(context: ResourceToolExecutionContext): Promise<Database> {
        if (disposed) throw new Error("Resource plugin setup is disposed")
        const database = databases.get(requireWorkspaceRoot(context))
        let startup = startupByDatabase.get(database)
        if (startup === undefined) {
          // Share initialization by actual handle, including workspace path aliases.
          startup = reclaimMissingRootResources(database, host.topology)
          startupByDatabase.set(database, startup)
        }
        try {
          await startup
        } catch (error) {
          // A failed initialization must not permanently poison this handle.
          if (startupByDatabase.get(database) === startup) startupByDatabase.delete(database)
          throw error
        }
        if (disposed) throw new Error("Resource plugin setup is disposed")
        return database
      }

      cleanups.set(host, () => {
        disposed = true
        // Reject new work; drain admitted invocations before closing their handles.
        disposal ??= Promise.allSettled(activeTools).then(() => {
          databases.close()
          startupByDatabase.clear()
        })
        return disposal
      })

      const tools = createResourceToolRegistration(host, {
        database(context) {
          const database = invocationDatabases.get(context)
          if (database === undefined) throw new Error("Resource Tool database is not initialized")
          return database
        },
        countTokens: runtime.countTokens,
        semanticIDs: runtime.semanticIDs,
        model: runtime.model,
        ranking: runtime.ranking,
        ...(runtime.fragmenter === undefined ? {} : { fragmenter: runtime.fragmenter }),
        ...(runtime.now === undefined ? {} : { now: runtime.now }),
      })

      const wrapped = Object.freeze(Object.fromEntries(
        Object.entries(tools).map(([name, tool]) => [name, Object.freeze({
          ...tool,
          async execute(
            args: Readonly<Record<string, unknown>>,
            context: ResourceToolExecutionContext,
          ) {
            if (disposed) throw new Error("Resource plugin setup is disposed")
            context.abort?.throwIfAborted()
            const execution = Promise.resolve().then(async () => {
              const database = await beforeTool(context)
              context.abort?.throwIfAborted()
              if (disposed) throw new Error("Resource plugin setup is disposed")
              await runtime.prepareTool?.(name)
              if (disposed) throw new Error("Resource plugin setup is disposed")
              context.abort?.throwIfAborted()
              invocationDatabases.set(context, database)
              try {
                return await tool.execute(args, context)
              } finally {
                invocationDatabases.delete(context)
              }
            })
            activeTools.add(execution)
            try {
              return await execution
            } finally {
              activeTools.delete(execution)
            }
          },
        })]),
      ))
      const registry = createResourceActionRegistry(wrapped)
      return exposure?.codemode === true
        ? createCodeResourceTools(registry)
        : Object.freeze({ resource: createDirectResourceTool(registry) })
    },
    async cleanup(host) {
      const cleanup = cleanups.get(host)
      if (cleanup === undefined) return
      await cleanup()
    },
  })
}
