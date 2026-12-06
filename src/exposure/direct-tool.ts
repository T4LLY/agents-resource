import type { PreparedToolExecution, ResourceToolArgument, ResourceToolDefinition, ResourceToolRegistration } from "../adapter/opencode.js"
import {
  isResourceAction,
  RESOURCE_ACTIONS,
  validateResourceAction,
  validateScalarArguments,
  type ResourceAction,
  type ResourceActionRegistry,
  type ResourceArguments,
} from "./action-registry.js"

const ACTION_NAMES = [...RESOURCE_ACTIONS, "help"].join(", ")
const SELECTORS = Object.freeze({
  action: Object.freeze({ type: "string", optional: true, description: `Operation: ${ACTION_NAMES}. Omit only for general Help.` }),
  topic: Object.freeze({ type: "string", optional: true, description: "For help only: operation name or help." }),
} satisfies Record<string, ResourceToolArgument>)

/** A deliberately broad flat schema; the selected operation owns actual constraints. */
export function createFlatResourceArguments(registry: ResourceActionRegistry): Readonly<Record<string, ResourceToolArgument>> {
  const fields = new Map<string, ResourceToolArgument>(Object.entries(SELECTORS))
  for (const name of RESOURCE_ACTIONS) {
    for (const [key, field] of Object.entries(registry[name].tool.args)) {
      if (Object.hasOwn(SELECTORS, key)) throw new Error(`Reserved Resource argument: ${key}`)
      const previous = fields.get(key)
      if (previous !== undefined && previous.type !== field.type) throw new Error(`Conflicting Resource argument type: ${key}`)
      if (previous === undefined) fields.set(key, Object.freeze({ type: field.type, optional: true }))
    }
  }
  return Object.freeze(Object.fromEntries(fields))
}

function describeField(field: ResourceToolArgument): string {
  const details: string[] = []
  if (field.type === "string") {
    if (field.minLength !== undefined) details.push(`min length ${field.minLength}`)
    if (field.maxLength !== undefined) details.push(`max length ${field.maxLength}`)
  } else if (field.type === "number") {
    if (field.integer === true) details.push("integer")
    if (field.minimum !== undefined) details.push(`>= ${field.minimum}`)
    if (field.maximum !== undefined) details.push(`<= ${field.maximum}`)
  }
  return `${field.type}, ${field.optional === true ? "optional" : "required"}${details.length === 0 ? "" : `; ${details.join(", ")}`}${field.description === undefined ? "" : ` — ${field.description}`}`
}

export function renderResourceHelp(registry: ResourceActionRegistry, topic?: ResourceAction | "help"): string {
  if (topic === undefined) {
    return [
      "RESOURCE ACTIONS",
      ...RESOURCE_ACTIONS.map((name) => `${name.padEnd(9)} ${registry[name].tool.description}`),
      "help      Show operation documentation.",
      'Use {"action":"help","topic":"<action>"} for detailed usage.',
    ].join("\n")
  }
  if (topic === "help") {
    return 'ACTION: help\nShow documentation without Resource I/O.\nARGUMENTS\n  topic: string, optional; one of: ' + ACTION_NAMES + '\nRETURNS\n  Plain text.\nEXAMPLE\n  {"action":"help","topic":"get"}'
  }
  const entry = registry[topic]
  return [
    `ACTION: ${topic}`, entry.tool.description, "ARGUMENTS",
    ...Object.entries(entry.tool.args).map(([key, field]) => `  ${key}: ${describeField(field)}`),
    "RULES", ...[...(entry.rules ?? []).map((rule) => rule.description), ...(entry.notes ?? [])].map((note) => `  ${note}`),
    "RETURNS", `  ${entry.returns}`,
    "EXAMPLE", `  ${JSON.stringify({ action: topic, ...entry.example })}`,
  ].join("\n")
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
      validateScalarArguments(SELECTORS, args)
      const topic = args["topic"]
      if (topic !== undefined && topic !== "help" && !isResourceAction(topic)) throw new TypeError(`Unknown topic. Valid topics: ${ACTION_NAMES}`)
      return { kind: "help", text: renderResourceHelp(registry, topic) }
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
    description: 'Store, retrieve, search and version session-scoped Resources. Use action="help" for operations, or topic for detailed usage.',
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
  return Object.freeze(Object.fromEntries(RESOURCE_ACTIONS.map((action) => {
    const entry = registry[action]
    function prepare(args: ResourceArguments): PreparedToolExecution & { kind: "execute" } {
      validateResourceAction(entry, args)
      return { kind: "execute", execute: (context) => entry.tool.execute(args, context) }
    }
    return [action, Object.freeze({
      ...entry.tool,
      strictArguments: true,
      description: [entry.tool.description, ...(entry.rules ?? []).map((rule) => rule.description), ...(entry.notes ?? []), `Returns: ${entry.returns}`].join("\n"),
      prepare,
      execute(args, context) {
        context.abort?.throwIfAborted()
        return prepare(args).execute(context)
      },
    } satisfies ResourceToolDefinition)]
  })))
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
