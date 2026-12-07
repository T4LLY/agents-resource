import type { ResourceToolArgument } from "../adapter/opencode.js"
import { isResourceAction, RESOURCE_ACTIONS, validateScalarArguments, type ResourceAction, type ResourceActionRegistry, type ResourceArguments } from "./action-registry.js"
import { COMMON_HELP, COMMON_HELP_TOPICS, isCommonHelpTopic, type CommonHelpTopic, type CommonHelpLine } from "./help-topics.js"

export type HelpTopic = ResourceAction | CommonHelpTopic | "help"
export const HELP_TOPIC_NAMES = Object.freeze([...RESOURCE_ACTIONS, "help" as const, ...COMMON_HELP_TOPICS])

export function isHelpTopic(value: unknown): value is HelpTopic {
  return value === "help" || isResourceAction(value) || isCommonHelpTopic(value)
}

export type HelpMode = "direct" | "code"
export const HELP_ARGUMENTS = Object.freeze({
  topic: Object.freeze({ type: "string", optional: true, description: "Help only: operation or common topic name; omit for general Help." }),
} satisfies Record<string, ResourceToolArgument>)

export function validateHelpArguments(args: ResourceArguments): HelpTopic | undefined {
  validateScalarArguments(HELP_ARGUMENTS, args)
  const topic = args["topic"]
  if (topic !== undefined && !isHelpTopic(topic)) {
    throw new TypeError(`Unknown topic. Valid topics: ${HELP_TOPIC_NAMES.join(", ")}`)
  }
  return topic
}

function formatCall(mode: HelpMode, action: ResourceAction | "help", args: ResourceArguments): string {
  return mode === "direct" ? JSON.stringify({ action, ...args }) : `resource.${action}(${JSON.stringify(args)})`
}

function formatCommonLine(mode: HelpMode, line: CommonHelpLine): string {
  return typeof line === "string" ? line : line.prefix + formatCall(mode, line.action, line.args)
}

const EXAMPLE_NOTE = "Examples use illustrative Resource and Session IDs; substitute IDs and versions from your own accessible Resources."
const CODE_NOTE = "Method names in examples are catalog names. If the host exposes them as direct tools instead, use the host-advertised tool name with the same argument object (no action field). Otherwise use the host's Code Mode invocation syntax."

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

export function renderResourceHelp(registry: ResourceActionRegistry, topic?: HelpTopic, mode: HelpMode = "direct"): string {
  const call = (action: ResourceAction | "help", args: ResourceArguments) => formatCall(mode, action, args)
  const exampleNotes = mode === "code" ? [EXAMPLE_NOTE, CODE_NOTE] : [EXAMPLE_NOTE]
  if (topic === undefined) {
    return [
      "RESOURCE ACTIONS",
      ...RESOURCE_ACTIONS.map((name) => `${name.padEnd(9)} ${registry[name].tool.description}`),
      "help      Show operation documentation or common concepts.",
      "Resource IDs begin with agent-resource:; copy the complete returned id.",
      "COMMON TOPICS",
      ...COMMON_HELP_TOPICS.map((name) => `${name}: ${COMMON_HELP[name].summary}`),
      `Use ${call("help", { topic: "get" })} or substitute any listed action or common topic for detailed usage.`,
      ...exampleNotes,
    ].join("\n")
  }
  if (topic === "help") {
    return ["ACTION: help", "Show documentation without Resource I/O.", "ARGUMENTS", `  topic: string, optional; one of: ${HELP_TOPIC_NAMES.join(", ")}`, "RETURNS", "  Plain text.", "EXAMPLES", `  ${call("help", { topic: "get" })}`, `  ${call("help", { topic: "scope" })}`, ...exampleNotes].join("\n")
  }
  if (isCommonHelpTopic(topic)) {
    return [`TOPIC: ${topic}`, COMMON_HELP[topic].summary, ...COMMON_HELP[topic].lines.map((line) => formatCommonLine(mode, line)), ...exampleNotes].join("\n")
  }
  const entry = registry[topic]
  return [
    `ACTION: ${topic}`, entry.tool.description, "ARGUMENTS",
    ...Object.entries(entry.tool.args).map(([key, field]) => `  ${key}: ${describeField(field)}`),
    "RULES", ...[...(entry.rules ?? []).map((rule) => rule.description), ...(entry.catalogNotes ?? [])].map((note) => `  ${note}`),
    "NOTES", ...entry.notes.map((note) => `  ${note}`),
    "RETURNS", `  ${entry.returns}`,
    "EXAMPLES", ...entry.examples.map((example) => `  ${call(topic, example)}`),
    "RELATED TOPICS", ...entry.relatedTopics.map((name) => `  ${call("help", { topic: name })}`),
    ...exampleNotes,
  ].join("\n")
}
