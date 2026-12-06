import type { ResourceToolArgument } from "../adapter/opencode.js"
import { isResourceAction, RESOURCE_ACTIONS, type ResourceAction, type ResourceActionRegistry } from "./action-registry.js"
import { COMMON_HELP, COMMON_HELP_TOPICS, isCommonHelpTopic, type CommonHelpTopic } from "./help-topics.js"

export type HelpTopic = ResourceAction | CommonHelpTopic | "help"
export const HELP_TOPIC_NAMES = Object.freeze([...RESOURCE_ACTIONS, "help" as const, ...COMMON_HELP_TOPICS])

export function isHelpTopic(value: unknown): value is HelpTopic {
  return value === "help" || isResourceAction(value) || isCommonHelpTopic(value)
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

export function renderResourceHelp(registry: ResourceActionRegistry, topic?: HelpTopic): string {
  if (topic === undefined) {
    return [
      "RESOURCE ACTIONS",
      ...RESOURCE_ACTIONS.map((name) => `${name.padEnd(9)} ${registry[name].tool.description}`),
      "help      Show operation documentation or common concepts.",
      "Resource IDs begin with agent-resource:; copy the complete returned id.",
      "COMMON TOPICS",
      ...COMMON_HELP_TOPICS.map((name) => `${name}: ${COMMON_HELP[name].summary}`),
      'Use {"action":"help","topic":"get"} or substitute any listed action or common topic for detailed usage.',
    ].join("\n")
  }
  if (topic === "help") {
    return ["ACTION: help", "Show documentation without Resource I/O.", "ARGUMENTS", `  topic: string, optional; one of: ${HELP_TOPIC_NAMES.join(", ")}`, "RETURNS", "  Plain text.", "EXAMPLES", '  {"action":"help","topic":"get"}', '  {"action":"help","topic":"scope"}'].join("\n")
  }
  if (isCommonHelpTopic(topic)) {
    return [`TOPIC: ${topic}`, COMMON_HELP[topic].summary, ...COMMON_HELP[topic].lines].join("\n")
  }
  const entry = registry[topic]
  return [
    `ACTION: ${topic}`, entry.tool.description, "ARGUMENTS",
    ...Object.entries(entry.tool.args).map(([key, field]) => `  ${key}: ${describeField(field)}`),
    "RULES", ...[...(entry.rules ?? []).map((rule) => rule.description), ...(entry.catalogNotes ?? [])].map((note) => `  ${note}`),
    "NOTES", ...entry.notes.map((note) => `  ${note}`),
    "RETURNS", `  ${entry.returns}`,
    "EXAMPLES", ...entry.examples.map((example) => `  ${JSON.stringify({ action: topic, ...example })}`),
    "RELATED TOPICS", ...entry.relatedTopics.map((name) => `  ${JSON.stringify({ action: "help", topic: name })}`),
    "Examples use illustrative Resource and Session IDs; substitute IDs and versions from your own accessible Resources.",
  ].join("\n")
}
