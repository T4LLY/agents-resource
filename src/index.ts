import {
  createOpenCodeResourcePlugin,
  type ResourceOpenCodeHost,
  type ResourceToolExecutionContext,
  type ResourceToolRegistration,
} from "./adapter/opencode.js"
import type { TokenCounter } from "./resource/model.js"
import type { Model2VecModel } from "./resource/semantic-id/model2vec.js"
import type { PotionSemanticBaseGenerator } from "./resource/semantic-id/tags.js"
import type { MarkdownFragmenter } from "./search/fragment.js"
import type { QueryRankingPolicy } from "./search/query.js"
import { WorkspaceResourceDatabases, workspaceResourceDatabasePath } from "./storage/database.js"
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
  readonly semanticIDs: PotionSemanticBaseGenerator
  readonly model: Model2VecModel
  readonly ranking: QueryRankingPolicy
  readonly fragmenter?: MarkdownFragmenter
  readonly now?: () => Date
}

export interface ResourceOpenCodePluginRuntime
  extends Omit<ResourceToolRuntime, "database"> {
  readonly id: string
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
    }),
    like: createLikeResourceTool(runtime.database, {
      topology: host.topology,
      model: runtime.model,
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
    v2ToolNamespace: { name: "resource", description: "Session-scoped Resource tools" },
    createTools(host) {
      const databases = new WorkspaceResourceDatabases()
      const startupByPath = new Map<string, Promise<void>>()
      let disposed = false

      async function beforeTool(context: ResourceToolExecutionContext): Promise<void> {
        if (disposed) throw new Error("Resource plugin setup is disposed")
        const worktree = requireWorkspaceRoot(context)
        const path = workspaceResourceDatabasePath(worktree)
        let startup = startupByPath.get(path)
        if (startup === undefined) {
          // Cache the in-flight cleanup so concurrent first Tools cannot bypass it.
          startup = reclaimMissingRootResources(databases.get(worktree), host.topology)
          startupByPath.set(path, startup)
        }
        await startup
        if (disposed) throw new Error("Resource plugin setup is disposed")
      }

      cleanups.set(host, async () => {
        disposed = true
        // Do not close a handle while its asynchronous first-use cleanup is active.
        await Promise.allSettled(startupByPath.values())
        databases.close()
      })

      const tools = createResourceToolRegistration(host, {
        database(context) {
          return databases.get(requireWorkspaceRoot(context))
        },
        countTokens: runtime.countTokens,
        semanticIDs: runtime.semanticIDs,
        model: runtime.model,
        ranking: runtime.ranking,
        ...(runtime.fragmenter === undefined ? {} : { fragmenter: runtime.fragmenter }),
        ...(runtime.now === undefined ? {} : { now: runtime.now }),
      })

      return Object.freeze(Object.fromEntries(
        Object.entries(tools).map(([name, tool]) => [name, Object.freeze({
          ...tool,
          async execute(
            args: Readonly<Record<string, unknown>>,
            context: ResourceToolExecutionContext,
          ) {
            context.abort?.throwIfAborted()
            await beforeTool(context)
            context.abort?.throwIfAborted()
            return tool.execute(args, context)
          },
        })]),
      ))
    },
    async cleanup(host) {
      const cleanup = cleanups.get(host)
      if (cleanup === undefined) return
      cleanups.delete(host)
      await cleanup()
    },
  })
}
