import type { PreparedToolExecution, ResourceToolArgument, ResourceToolDefinition, ResourceToolRegistration } from "../adapter/opencode.js"
import {
  isResourceAction,
  RESOURCE_ACTIONS,
  validateResourceAction,
  type ResourceAction,
  type ResourceActionRegistry,
  type ResourceArguments,
} from "./action-registry.js"

import { RESOURCE_ID_DESCRIPTION } from "../resource/public-id.js"
import { HELP_ARGUMENTS, renderResourceHelp, validateHelpArguments } from "./help-renderer.js"

const ACTION_NAMES = [...RESOURCE_ACTIONS, "help"].join(", ")
const SELECTORS = Object.freeze({
  action: Object.freeze({ type: "string", optional: true, description: `Operation: ${ACTION_NAMES}. Omit only for general Help.` }),
  ...HELP_ARGUMENTS,
} satisfies Record<string, ResourceToolArgument>)

/** A deliberately broad flat schema; the selected operation owns actual constraints. */
export function createFlatResourceArguments(registry: ResourceActionRegistry): Readonly<Record<string, ResourceToolArgument>> {
  const fields = new Map<string, ResourceToolArgument>(Object.entries(SELECTORS))
  for (const name of RESOURCE_ACTIONS) {
    for (const [key, field] of Object.entries(registry[name].tool.args)) {
      if (Object.hasOwn(SELECTORS, key)) throw new Error(`Reserved Resource argument: ${key}`)
      const previous = fields.get(key)
      if (previous !== undefined && previous.type !== field.type) throw new Error(`Conflicting Resource argument type: ${key}`)
      if (previous === undefined) fields.set(key, Object.freeze({ type: field.type, optional: true, ...(key === "id" ? { description: RESOURCE_ID_DESCRIPTION } : {}) }))
    }
  }
  return Object.freeze(Object.fromEntries(fields))
}

export type PreparedResourceCall =
  | { readonly kind: "help"; readonly text: string }
  | { readonly kind: "operation"; readonly action: ResourceAction; readonly args: ResourceArguments }

/** Pure routing and validation: usable before a host resolves Session/worktree context. */
export function prepareResourceCall(registry: ResourceActionRegistry, args: ResourceArguments): PreparedResourceCall {
  const action = Object.hasOwn(args, "action") ? args["action"] : undefined
  const hint = isResourceAction(action) || action === "help"
    ? JSON.stringify({ action: "help", topic: action }) : '{"action":"help"}'
  try {
    if (Object.keys(args).length === 0) return { kind: "help", text: renderResourceHelp(registry) }
    if (action === "help") {
      const { action: _action, ...helpArgs } = args
      return { kind: "help", text: renderResourceHelp(registry, validateHelpArguments(helpArgs)) }
    }
    if (!isResourceAction(action)) throw new TypeError(`Unknown or missing action. Valid actions: ${ACTION_NAMES}`)
    const { action: _action, ...operationArgs } = args
    validateResourceAction(registry[action], operationArgs)
    return { kind: "operation", action, args: Object.freeze(operationArgs) }
  } catch (error) {
    throw new TypeError(`INVALID_ARGUMENT: ${error instanceof Error ? error.message : String(error)}\nSee ${hint}`, { cause: error })
  }
}

/** Direct and Code definitions share pure routing before host context resolution. */
export function createDirectResourceTool(registry: ResourceActionRegistry): ResourceToolDefinition {
  function prepare(args: ResourceArguments): PreparedToolExecution {
    const call = prepareResourceCall(registry, args)
    if (call.kind === "help") return { kind: "result", text: call.text }
    return { kind: "execute", execute: (context) => registry[call.action].tool.execute(call.args, context) }
  }
  return Object.freeze({
    strictArguments: true,
    description: 'Store, retrieve, search, share and version session-scoped Resources. IDs use agent-resource:<semantic-id>. Call without arguments or use action="help" to discover operations and usage.',
    args: createFlatResourceArguments(registry),
    prepare,
    execute(args, context) {
      context.abort?.throwIfAborted()
      const call = prepare(args)
      return call.kind === "result" ? call.text : call.execute(context)
    },
  } satisfies ResourceToolDefinition)
}

export function createCodeResourceTools(registry: ResourceActionRegistry): ResourceToolRegistration {
  const operations = Object.fromEntries(RESOURCE_ACTIONS.map((action) => {
    const entry = registry[action]
    function prepare(args: ResourceArguments): PreparedToolExecution & { kind: "execute" } {
      validateResourceAction(entry, args)
      return { kind: "execute", execute: (context) => entry.tool.execute(args, context) }
    }
    return [action, Object.freeze({
      ...entry.tool,
      strictArguments: true,
      description: [entry.tool.description, ...(entry.rules ?? []).map((rule) => rule.description), ...(entry.catalogNotes ?? []), `Returns: ${entry.returns}`, `See resource.help with topic="${action}" for examples, or common topics: ${entry.relatedTopics.join(", ")}.`].join("\n"),
      prepare,
      execute(args, context) {
        context.abort?.throwIfAborted()
        return prepare(args).execute(context)
      },
    } satisfies ResourceToolDefinition)]
  }))
  function prepareHelp(args: ResourceArguments): PreparedToolExecution & { kind: "result" } {
    try {
      return { kind: "result", text: renderResourceHelp(registry, validateHelpArguments(args), "code") }
    } catch (error) {
      throw new TypeError(`${error instanceof Error ? error.message : String(error)}\nSee resource.help({})`, { cause: error })
    }
  }
  const help = Object.freeze({
    strictArguments: true,
    description: "Show Resource operation documentation, common concepts and examples. Omit topic for general Help; no Resource I/O.",
    args: HELP_ARGUMENTS,
    prepare: prepareHelp,
    execute(args, context) {
      context.abort?.throwIfAborted()
      return prepareHelp(args).text
    },
  } satisfies ResourceToolDefinition)
  return Object.freeze({ ...operations, help })
}

export function selectResourceExposureMode(generation: "v1" | "v2", codemode: unknown): "direct" | "code" {
  if (codemode !== undefined && typeof codemode !== "boolean") throw new TypeError("codemode must be boolean")
  if (codemode !== true) return "direct"
  if (generation !== "v2") throw new Error("Resource Code Mode requires OpenCode V2")
  return "code"
}

/** OVA forwards V1 server options and V2 setup options without a private config file. */
export function readResourceExposureMode(generation: "v1" | "v2", options: unknown): "direct" | "code" {
  if (options === undefined) return selectResourceExposureMode(generation, undefined)
  if (options === null || typeof options !== "object" || Array.isArray(options)) {
    throw new TypeError("Resource plugin options must be an object")
  }
  return selectResourceExposureMode(generation, Object.hasOwn(options, "codemode") ? Reflect.get(options, "codemode") : undefined)
}
