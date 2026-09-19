import {
  CAPABILITIES,
  createOpenCodeServerPlugin,
  type CustomToolArgument as OpenCodeToolArgument,
  type CustomToolExecutionContext as OpenCodeToolExecutionContext,
  type CustomToolRegistration as OpenCodeToolRegistration,
  type OpenCodeServerPluginModule,
  type SessionInfo as OpenCodeSessionInfo,
  type SessionTopology as OpenCodeSessionTopology,
} from "@t4lly/opencode-version-adapter"

export interface ResourceSessionInfo {
  readonly id: string
  readonly parentID?: string
}

/** Project-owned topology contract used by authorization and unit tests. */
export interface ResourceSessionTopology {
  get(sessionID: string): Promise<ResourceSessionInfo>
  children(sessionID: string): Promise<readonly ResourceSessionInfo[]>
}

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

export interface ResourceToolDefinition {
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
  createTools(host: ResourceOpenCodeHost): ResourceToolRegistration
}

/**
 * Build the project OpenCode boundary without exposing generation-specific host
 * APIs to Resource/auth/search code.
 */
export function createOpenCodeResourcePlugin(
  options: OpenCodeResourcePluginOptions,
): OpenCodeServerPluginModule {
  return createOpenCodeServerPlugin({
    id: options.id,
    requiredCapabilities: [
      CAPABILITIES.sessionTopology,
      CAPABILITIES.customToolRegistration,
    ],
    createBindings({ sessionTopology }) {
      if (sessionTopology === undefined) {
        throw new Error("OpenCode Session topology capability is unavailable")
      }

      const topology = createResourceSessionTopology(sessionTopology)
      return {
        customToolRegistration: createOpenCodeToolRegistration(
          options.createTools(Object.freeze({ topology })),
        ),
      }
    },
  })
}

function createResourceSessionTopology(
  topology: OpenCodeSessionTopology,
): ResourceSessionTopology {
  return Object.freeze({
    async get(sessionID: string): Promise<ResourceSessionInfo> {
      return normalizeSessionInfo(await topology.get(sessionID))
    },
    async children(sessionID: string): Promise<readonly ResourceSessionInfo[]> {
      return Object.freeze(
        (await topology.children(sessionID)).map(normalizeSessionInfo),
      )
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
): OpenCodeToolRegistration {
  return Object.freeze(
    Object.fromEntries(
      Object.entries(tools).map(([name, definition]) => [
        name,
        {
          description: definition.description,
          args: Object.freeze(
            Object.fromEntries(
              Object.entries(definition.args).map(([key, argument]) => [
                key,
                argument satisfies OpenCodeToolArgument,
              ]),
            ),
          ),
          execute(
            args: Readonly<Record<string, unknown>>,
            context: OpenCodeToolExecutionContext,
          ) {
            return definition.execute(args, normalizeToolContext(context))
          },
        },
      ]),
    ),
  )
}

function normalizeToolContext(
  context: OpenCodeToolExecutionContext,
): ResourceToolExecutionContext {
  return Object.freeze({
    sessionID: context.sessionID,
    ...(context.messageID === undefined ? {} : { messageID: context.messageID }),
    ...(context.agent === undefined ? {} : { agent: context.agent }),
    ...(context.directory === undefined ? {} : { directory: context.directory }),
    ...(context.worktree === undefined ? {} : { worktree: context.worktree }),
    ...(context.abort === undefined ? {} : { abort: context.abort }),
  })
}
