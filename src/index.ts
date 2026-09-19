import type { Database } from "bun:sqlite"

import {
  createOpenCodeResourcePlugin,
  type ResourceOpenCodeHost,
  type ResourceToolRegistration,
} from "./adapter/opencode.js"
import type { TokenCounter } from "./resource/model.js"
import type { Model2VecModel } from "./resource/semantic-id/model2vec.js"
import type { PotionSemanticBaseGenerator } from "./resource/semantic-id/tags.js"
import type { MarkdownFragmenter } from "./search/fragment.js"
import type { QueryRankingPolicy } from "./search/query.js"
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

export interface ResourceToolRuntime {
  readonly database: Database
  readonly countTokens: TokenCounter
  readonly semanticIDs: PotionSemanticBaseGenerator
  readonly model: Model2VecModel
  readonly ranking: QueryRankingPolicy
  readonly fragmenter?: MarkdownFragmenter
  readonly now?: () => Date
}

export interface ResourceOpenCodePluginRuntime extends ResourceToolRuntime {
  readonly id: string
}

/** Compose the complete public Resource Tool surface from project-owned Tool modules. */
export function createResourceToolRegistration(
  host: ResourceOpenCodeHost,
  runtime: ResourceToolRuntime,
): ResourceToolRegistration {
  const writeDependencies = {
    countTokens: runtime.countTokens,
    model: runtime.model,
    ...(runtime.fragmenter === undefined ? {} : { fragmenter: runtime.fragmenter }),
    ...(runtime.now === undefined ? {} : { now: runtime.now }),
  }

  return Object.freeze({
    store: createStoreResourceTool(runtime.database, {
      topology: host.topology,
      semanticIDs: runtime.semanticIDs,
      ...writeDependencies,
    }),
    apply: createApplyResourceTool(runtime.database, writeDependencies),
    diff: createDiffResourceTool(runtime.database),
    get: createGetResourceTool(runtime.database),
    info: createInfoResourceTool(runtime.database),
    sections: createSectionsResourceTool(runtime.database),
    slice: createSliceResourceTool(runtime.database),
    lines: createLinesResourceTool(runtime.database),
    search: createSearchResourceTool(runtime.database, runtime.countTokens),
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

/** Register the complete Resource Tool surface through the normalized OVA boundary. */
export function createResourceOpenCodePlugin(
  runtime: ResourceOpenCodePluginRuntime,
) {
  return createOpenCodeResourcePlugin({
    id: runtime.id,
    createTools(host) {
      return createResourceToolRegistration(host, runtime)
    },
  })
}
