import { parsePublicResourceID } from "../resource/public-id.js"
import type {
  ResourceToolArgument,
  ResourceToolDefinition,
  ResourceToolRegistration,
} from "../adapter/opencode.js"
import { parseResourceScopeSelector } from "../auth/space.js"
import { assertUnifiedDiffHunks } from "../document/unified-diff.js"
import { parseJsonPath } from "../search/json.js"
import type { CommonHelpTopic } from "./help-topics.js"

export type ResourceArguments = Readonly<Record<string, unknown>>

type Rule = {
  readonly description: string
  check(args: ResourceArguments): void
}

type ActionDocumentation = {
  readonly rules?: readonly Rule[]
  readonly catalogNotes?: readonly string[]
  readonly notes: readonly string[]
  readonly returns: string
  readonly examples: readonly ResourceArguments[]
  readonly relatedTopics: readonly CommonHelpTopic[]
}

const present = (args: ResourceArguments, key: string) => args[key] !== undefined

function exactlyOne(first: string, second: string): Rule {
  const description = `Exactly one of ${first} or ${second} is required.`
  return {
    description,
    check(args) {
      if (present(args, first) === present(args, second)) throw new TypeError(description)
    },
  }
}

function exclusive(first: string, second: string): Rule {
  const description = `${first} and ${second} are mutually exclusive.`
  return {
    description,
    check(args) {
      if (present(args, first) && present(args, second)) throw new TypeError(description)
    },
  }
}

const scopeRule: Rule = {
  description: "scope is self, parent, or child; child_id is required for child and forbidden otherwise.",
  check(args) { parseResourceScopeSelector(args["scope"], args["child_id"]) },
}

const queryScopeRule: Rule = {
  description: `For a scoped query, ${scopeRule.description} For an id query, child_id is forbidden.`,
  check(args) {
    if (present(args, "scope")) scopeRule.check(args)
    else if (present(args, "child_id")) throw new TypeError("child_id is not valid for single-Resource query")
  },
}

const fileRule: Rule = {
  description: "file must be a non-blank UTF-8 file path; relative paths use the host directory. Windows drive-relative paths are forbidden on Windows.",
  check(args) {
    const file = args["file"]
    if (typeof file !== "string") return
    if (file.includes("\0")) throw new TypeError("file path must not contain NUL")
    if (file.trim() === "") throw new TypeError("file must be a non-empty path")
    if (process.platform === "win32" && /^[A-Za-z]:(?![\\/])/u.test(file)) {
      throw new TypeError("Drive-relative file paths are not supported")
    }
  },
}

// Scalar schemas and descriptions remain owned by the existing operation definitions.
// These entries add only constraints not expressible by that scalar schema and help metadata.
const jsonPathRule: Rule = {
  description: "path uses the canonical jq subset emitted by Resource search.",
  check(args) {
    if (typeof args["path"] === "string") {
      // Consume the lazy parser without loading or allocating a Resource body.
      for (const _segment of parseJsonPath(args["path"])) { /* syntax only */ }
    }
  },
}

const diffSyntaxRule: Rule = {
  description: "Inline diff must contain at least one unified diff hunk.",
  check(args) {
    if (typeof args["diff"] === "string") assertUnifiedDiffHunks(args["diff"])
  },
}

const contentSyntaxRule: Rule = {
  description: "Inline content must be valid UTF-8 text (no unpaired surrogates).",
  check(args) {
    if (typeof args["content"] === "string" && /[\uD800-\uDFFF]/u.test(args["content"])) {
      throw new TypeError("Resource body must be valid UTF-8 text")
    }
  },
}

const DOCUMENTATION = {
  get: {
    rules: [exclusive("section", "path"), jsonPathRule],
    catalogNotes: ["version defaults to current; section is a zero-based Markdown section; path is a JSON search result path."],
    notes: ["Omit both section and path to read the full source. Use section only for Markdown and path only for JSON.", "Use info to estimate size, sections to discover section indexes, or lines/slice to read bounded excerpts.", "Copy a path returned by search; use the same version for both calls when consistency matters."],
    returns: "Raw selected content (JSON values serialized as text).",
    examples: [{ id: "agent-resource:example-markdown-notes000", section: 2 }, { id: "agent-resource:example-markdown-notes000" }, { id: "agent-resource:example-json-data000", path: '.["items"][0]["name"]', version: 1 }],
    relatedTopics: ["json_path", "coordinates", "versions", "scope"],
  },
  info: {
    catalogNotes: ["version defaults to current."],
    notes: ["Inspect metadata without reading the Resource body; useful before retrieving large content.", "Select a historical version explicitly if needed."],
    returns: "JSON object: id, version, mime, created_at, version_created_at, tokens, lines.",
    examples: [{ id: "agent-resource:example-markdown-notes000" }, { id: "agent-resource:example-markdown-notes000", version: 1 }],
    relatedTopics: ["versions", "scope"],
  },
  like: {
    catalogNotes: ["Current Markdown only. section selects a seed section; offset defaults to 0 and skips ranked Resources. Up to 10 hits."],
    notes: ["Search the caller's private space and accessible direct parent/child shared spaces.", "The seed Resource is excluded. Results are deduplicated by Resource; a section seed searches candidate sections.", "Results are ranked by semantic similarity, not certainty. For the next page use offset 10, then 20, etc."],
    returns: "JSON array: id, version, optional section, tokens, similarity.",
    examples: [{ id: "agent-resource:example-markdown-notes000" }, { id: "agent-resource:example-markdown-notes000", section: 2, offset: 10 }],
    relatedTopics: ["retrieval", "scope", "errors"],
  },
  lines: {
    catalogNotes: ["version defaults to current; offset and limit count logical lines, starting at offset 0."],
    notes: ["Use for complete logical lines; LF, CRLF and CR are preserved. Empty lines count; a trailing line ending does not add a line.", "Use search's one-based line minus 1 as offset. An offset at or past the end returns empty text."],
    returns: "Raw source text without synthetic line numbers.",
    examples: [{ id: "agent-resource:example-markdown-notes000", offset: 0, limit: 20 }, { id: "agent-resource:example-markdown-notes000", version: 1, offset: 20, limit: 20 }],
    relatedTopics: ["coordinates", "versions", "errors"],
  },
  query: {
    rules: [exactlyOne("id", "scope"), queryScopeRule],
    catalogNotes: ["An id query searches current Markdown sections; a scope query ranks current Resources using lexical and applicable semantic indexes."],
    notes: ["Use scope to discover Resources in one selected space, or id to find sections of a known Markdown Resource.", "Results are ranked by descending Reciprocal Rank Fusion (RRF) score, not a probability or match percentage.", "For scoped hits pass id, version and optional section to get. For id hits pass the queried id and returned section to get; id hits refer to the current version and do not carry a version."],
    returns: "JSON array: id, version, optional section, tokens, score (scope); section, tokens, score (id).",
    examples: [{ scope: "self", query: "SQLite transaction" }, { scope: "child", child_id: "child-session-id", query: "SQLite" }, { id: "agent-resource:example-markdown-notes000", query: "SQLite" }],
    relatedTopics: ["scope", "retrieval", "versions", "errors"],
  },
  search: {
    catalogNotes: ["version defaults to current. Literal Markdown or structural JSON search, up to 10 hits."],
    notes: ["Markdown uses case-insensitive literal substring matching, including overlapping matches. JSON matches keys and scalar values (strings, numbers, booleans and null) case-insensitively; a matching key can refer to an object or array.", "JSON does not search the serialized text of an entire object or array. Regular expressions and jq expressions are not evaluated.", "Use Markdown offsets with slice, line minus 1 with lines, or a returned JSON path with get. Search returns at most 10 hits, without pagination."],
    returns: "JSON array: offset, line, optional section (Markdown); path, tokens (JSON).",
    examples: [{ id: "agent-resource:example-markdown-notes000", query: "transaction" }, { id: "agent-resource:example-json-data000", query: "SQLite", version: 1 }],
    relatedTopics: ["retrieval", "coordinates", "json_path", "errors"],
  },
  sections: {
    catalogNotes: ["version defaults to current; JSON has no Markdown sections."],
    notes: ["List section metadata without reading the body. Pass a returned index as get.section, using the same version if needed.", "JSON returns section_count 0 and an empty sections array."],
    returns: "JSON object: section_count, sections (index, path, tokens, lines).",
    examples: [{ id: "agent-resource:example-markdown-notes000" }, { id: "agent-resource:example-markdown-notes000", version: 1 }],
    relatedTopics: ["coordinates", "versions"],
  },
  slice: {
    catalogNotes: ["version defaults to current; offset and limit count Unicode code points, starting at offset 0."],
    notes: ["Use when you need a character range, including the offset returned by Markdown search. This is not a byte, UTF-16 code unit or grapheme-cluster count.", "An offset at or past the end returns empty text."],
    returns: "Raw selected source text.",
    examples: [{ id: "agent-resource:example-markdown-notes000", offset: 0, limit: 100 }, { id: "agent-resource:example-markdown-notes000", version: 1, offset: 100, limit: 100 }],
    relatedTopics: ["coordinates", "versions", "errors"],
  },
  store: {
    rules: [scopeRule, exactlyOne("content", "file"), fileRule, contentSyntaxRule],
    catalogNotes: ["Format is detected automatically; an empty content string is permitted."],
    notes: ["Creates a new Resource, not a new version of an existing ID. Save the returned id for later access.", "Valid JSON objects and arrays are classified as JSON; other text, including JSON scalars, is classified as Markdown. Source text is preserved.", "Choose a private or shared space using scope. Use apply to update an existing Resource."],
    returns: "JSON object: id, version (1).",
    examples: [{ scope: "self", content: "# Notes" }, { scope: "parent", content: "Shared notes" }, { scope: "child", child_id: "child-session-id", content: '{"items":[{"name":"SQLite"}]}' }, { scope: "self", file: "notes.md" }],
    relatedTopics: ["scope", "versions", "errors"],
  },
  apply: {
    rules: [exactlyOne("diff", "file"), fileRule, diffSyntaxRule],
    catalogNotes: ["Targets only the current version; the unified diff must apply cleanly and change the source."],
    notes: ["Creates a new immutable version under the same id; previous versions remain readable. Invalid, conflicting or unchanged patches do not create a version.", "The inline example replaces a line 'old' with 'new' in a Resource containing old followed by a newline. A unified diff hunk can be supplied without file headers."],
    returns: "JSON object: id, version (new immutable version).",
    examples: [{ id: "agent-resource:example-markdown-notes000", diff: "@@ -1 +1 @@\n-old\n+new\n" }, { id: "agent-resource:example-markdown-notes000", file: "update.diff" }],
    relatedTopics: ["versions", "errors", "scope"],
  },
  diff: {
    catalogNotes: ["Both versions belong to the same Resource."],
    notes: ["Compare two explicit versions of one id. This is read-only; use apply to create a new version."],
    returns: "Raw unified diff text.",
    examples: [{ id: "agent-resource:example-markdown-notes000", from_version: 1, to_version: 2 }, { id: "agent-resource:example-markdown-notes000", from_version: 2, to_version: 1 }],
    relatedTopics: ["versions", "scope"],
  },
} satisfies Record<string, ActionDocumentation>

export type ResourceAction = keyof typeof DOCUMENTATION
export const RESOURCE_ACTIONS = Object.freeze(Object.keys(DOCUMENTATION) as ResourceAction[])

export type ResourceActionDefinition = ActionDocumentation & {
  readonly tool: ResourceToolDefinition
}
export type ResourceActionRegistry = Readonly<Record<ResourceAction, ResourceActionDefinition>>

export function isResourceAction(value: unknown): value is ResourceAction {
  return typeof value === "string" && Object.hasOwn(DOCUMENTATION, value)
}

export function validateScalarArguments(
  schema: Readonly<Record<string, ResourceToolArgument>>,
  args: ResourceArguments,
): void {
  for (const key of Object.keys(args)) {
    if (!Object.hasOwn(schema, key)) throw new TypeError(`Unknown or unrelated argument: ${key}`)
  }
  for (const [key, field] of Object.entries(schema)) {
    const value = Object.hasOwn(args, key) ? args[key] : undefined
    if (value === undefined && field.optional === true && !Object.hasOwn(args, key)) continue
    if (value === undefined) throw new TypeError(`${key} is required and cannot be undefined`)
    switch (field.type) {
      case "string":
        if (typeof value !== "string") throw new TypeError(`${key} must be a string`)
        if (field.minLength !== undefined && value.length < field.minLength) throw new RangeError(`${key} is too short`)
        if (field.maxLength !== undefined && value.length > field.maxLength) throw new RangeError(`${key} is too long`)
        break
      case "number":
        if (typeof value !== "number" || !Number.isFinite(value) || (field.integer === true && !Number.isInteger(value))) {
          throw new TypeError(`${key} must be a finite ${field.integer === true ? "integer" : "number"}`)
        }
        if (field.minimum !== undefined && value < field.minimum) throw new RangeError(`${key} must be >= ${field.minimum}`)
        if (field.maximum !== undefined && value > field.maximum) throw new RangeError(`${key} must be <= ${field.maximum}`)
        break
      case "boolean":
        if (typeof value !== "boolean") throw new TypeError(`${key} must be a boolean`)
        break
    }
  }
}

export function validateResourceAction(entry: ResourceActionDefinition, args: ResourceArguments): void {
  validateScalarArguments(entry.tool.args, args)
  for (const rule of entry.rules ?? []) rule.check(args)
  if (args["id"] !== undefined) parsePublicResourceID(args["id"])
}

export function createResourceActionRegistry(tools: ResourceToolRegistration): ResourceActionRegistry {
  if (Object.keys(tools).length !== RESOURCE_ACTIONS.length || RESOURCE_ACTIONS.some((name) => !Object.hasOwn(tools, name))) {
    throw new Error("Resource action registry requires exactly the eleven domain operations")
  }
  const entries = RESOURCE_ACTIONS.map((name) => {
    const entry: ResourceActionDefinition = Object.freeze({ ...DOCUMENTATION[name], tool: tools[name]! })
    // Catch help-example drift at composition, without invoking a handler.
    for (const example of entry.examples) validateResourceAction(entry, example)
    return [name, entry] as const
  })
  return Object.freeze(Object.fromEntries(entries)) as ResourceActionRegistry
}
