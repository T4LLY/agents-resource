import {
  CAPABILITIES,
  createOpenCodeServerPlugin,
  SessionNotFoundError as OpenCodeSessionNotFoundError,
  type CustomToolExposure,
  type CustomToolArgument as OpenCodeToolArgument,
  type CustomToolExecutionContext as OpenCodeToolExecutionContext,
  type CustomToolRegistration as OpenCodeToolRegistration,
  type OpenCodeServerPluginModule,
  type SessionInfo as OpenCodeSessionInfo,
  type SessionInspector as OpenCodeSessionInspector,
} from "@t4lly/opencode-version-adapter"

import {
  ResourceSessionNotFoundError,
  type SessionInfo,
  type SessionTopology,
} from "../auth/authorize.js"

export type ResourceSessionInfo = SessionInfo
/** Project-owned topology contract used by authorization and unit tests. */
export type ResourceSessionTopology = SessionTopology

export type ResourceToolArgument =
  | {
      readonly type: "string"
      readonly description?: string
      readonly optional?: boolean
      readonly minLength?: number
      readonly maxLength?: number
    }
  | {
      readonly type: "number"
      readonly description?: string
      readonly optional?: boolean
      readonly minimum?: number
      readonly maximum?: number
      readonly integer?: boolean
    }
  | {
      readonly type: "boolean"
      readonly description?: string
      readonly optional?: boolean
    }

export interface ResourceToolExecutionContext {
  readonly sessionID: string
  readonly messageID?: string
  readonly agent?: string
  readonly directory?: string
  readonly worktree?: string
  readonly abort?: AbortSignal
}

export type PreparedToolExecution =
  | { readonly kind: "result"; readonly text: string }
  | { readonly kind: "execute"; execute(context: ResourceToolExecutionContext): string | Promise<string> }

export interface ResourceToolDefinition {
  readonly strictArguments?: boolean
  /** Pure argument validation and routing before workspace inspection. */
  prepare?(args: Readonly<Record<string, unknown>>): PreparedToolExecution
  readonly description: string
  readonly args: Readonly<Record<string, ResourceToolArgument>>
  execute(
    args: Readonly<Record<string, unknown>>,
    context: ResourceToolExecutionContext,
  ): string | Promise<string>
}

export type ResourceToolRegistration = Readonly<
  Record<string, ResourceToolDefinition>
>

export interface ResourceOpenCodeHost {
  readonly topology: ResourceSessionTopology
}

export interface OpenCodeResourcePluginOptions {
  readonly id: string
  readonly v2ToolNamespace?: { readonly name: string; readonly description: string }
  selectExposure?(generation: "v1" | "v2", hostOptions: unknown): CustomToolExposure
  createTools(host: ResourceOpenCodeHost, exposure?: CustomToolExposure): ResourceToolRegistration
  cleanup?(host: ResourceOpenCodeHost): void | Promise<void>
}

/**
 * Build the project OpenCode boundary without exposing generation-specific host
 * APIs to Resource/auth/search code.
 */
export function createOpenCodeResourcePlugin(
  options: OpenCodeResourcePluginOptions,
): OpenCodeServerPluginModule {
  if (options.selectExposure !== undefined && options.v2ToolNamespace !== undefined) {
    throw new Error("Cannot combine legacy namespace and explicit Resource exposure")
  }
  const create = (generation: "v1" | "v2") => createOpenCodeServerPlugin({
    id: options.id,
    ...(options.v2ToolNamespace === undefined ? {} : { v2ToolNamespace: options.v2ToolNamespace }),
    requiredCapabilities: [
      ...(options.cleanup === undefined ? [] : [CAPABILITIES.serverLifecycle]),
      CAPABILITIES.sessionInspection,
      CAPABILITIES.customToolRegistration,
    ],
    createBindings({ sessionInspection, options: hostOptions }) {
      if (sessionInspection === undefined) {
        throw new Error("OpenCode Session inspection capability is unavailable")
      }

      const exposure = options.selectExposure?.(generation, hostOptions)
      const host = Object.freeze({ topology: createResourceSessionTopology(sessionInspection) })
      const cleanup = options.cleanup
      const bindings = {
        ...(exposure === undefined ? {} : { customToolExposure: exposure }),
        customToolRegistration: createOpenCodeToolRegistration(
          options.createTools(host, exposure),
          sessionInspection,
        ),
      }
      if (cleanup !== undefined) {
        return {
          ...bindings,
          lifecycleCleanup: () => cleanup(host),
        }
      }
      return bindings
    },
  })
  const v1 = create("v1")
  const v2 = create("v2")
  return { id: options.id, server: v1.server, setup: v2.setup }
}

function createResourceSessionTopology(
  inspection: OpenCodeSessionInspector,
): ResourceSessionTopology {
  return Object.freeze({
    async get(sessionID: string): Promise<ResourceSessionInfo> {
      try {
        return normalizeSessionInfo(await inspection.get(sessionID))
      } catch (error) {
        if (error instanceof OpenCodeSessionNotFoundError && error.sessionID === sessionID) {
          throw new ResourceSessionNotFoundError(sessionID, { cause: error })
        }
        throw error
      }
    },
  })
}

function normalizeSessionInfo(info: OpenCodeSessionInfo): ResourceSessionInfo {
  return Object.freeze({
    id: info.id,
    ...(info.parentID === undefined ? {} : { parentID: info.parentID }),
  })
}

function createOpenCodeToolRegistration(
  tools: ResourceToolRegistration,
  inspection: OpenCodeSessionInspector,
): OpenCodeToolRegistration {
  return Object.freeze(
    Object.fromEntries(
      Object.entries(tools).map(([name, definition]) => [
        name,
        {
          ...(definition.strictArguments === undefined ? {} : { strictArguments: definition.strictArguments }),
          description: definition.description,
          args: Object.freeze(
            Object.fromEntries(
              Object.entries(definition.args).map(([key, argument]) => [
                key,
                argument satisfies OpenCodeToolArgument,
              ]),
            ),
          ),
          async execute(
            args: Readonly<Record<string, unknown>>,
            context: OpenCodeToolExecutionContext,
          ) {
            context.abort?.throwIfAborted()
            const prepared = definition.prepare?.(args)
            if (prepared?.kind === "result") return prepared.text
            const normalized = await normalizeToolContext(context, inspection)
            context.abort?.throwIfAborted()
            return prepared === undefined
              ? definition.execute(args, normalized)
              : prepared.execute(normalized)
          },
        },
      ]),
    ),
  )
}

async function normalizeToolContext(
  context: OpenCodeToolExecutionContext,
  inspection: OpenCodeSessionInspector,
): Promise<ResourceToolExecutionContext> {
  let directory = context.directory
  let worktree = context.worktree

  // OpenCode v2 custom tools expose Session identity but not directory/worktree.
  // The inspected Session location is the verified v2 workspace root.
  if (directory === undefined && worktree === undefined) {
    const session = await inspection.get(context.sessionID)
    directory = session.directory
    worktree = session.directory
  }

  return Object.freeze({
    sessionID: context.sessionID,
    ...(context.messageID === undefined ? {} : { messageID: context.messageID }),
    ...(context.agent === undefined ? {} : { agent: context.agent }),
    ...(directory === undefined ? {} : { directory }),
    ...(worktree === undefined ? {} : { worktree }),
    ...(context.abort === undefined ? {} : { abort: context.abort }),
  })
}
