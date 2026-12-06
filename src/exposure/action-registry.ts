import type {
  ResourceToolArgument,
  ResourceToolDefinition,
  ResourceToolRegistration,
} from "../adapter/opencode.js"
import { parseResourceScopeSelector } from "../auth/space.js"
import { assertUnifiedDiffHunks } from "../document/unified-diff.js"
import { parseJsonPath } from "../search/json.js"

export type ResourceArguments = Readonly<Record<string, unknown>>

type Rule = {
  readonly description: string
  check(args: ResourceArguments): void
}

type ActionDocumentation = {
  readonly rules?: readonly Rule[]
  readonly notes?: readonly string[]
  readonly returns: string
  readonly example: ResourceArguments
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

const nonBlankID: Rule = {
  description: "id must not be whitespace only.",
  check(args) {
    if (typeof args["id"] === "string" && args["id"].trim() === "") {
      throw new TypeError("id must be non-empty")
    }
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
    notes: ["version defaults to current; section is a zero-based Markdown section; path is a JSON search result path."],
    returns: "Raw selected content (JSON values serialized as text).",
    example: { id: "example-000", section: 2 },
  },
  info: {
    notes: ["version defaults to current."],
    returns: "JSON object: id, version, mime, created_at, version_created_at, tokens, lines.",
    example: { id: "example-000" },
  },
  like: {
    rules: [nonBlankID],
    notes: ["Current Markdown only. section selects a seed section; offset defaults to 0 and skips ranked Resources. Up to 10 hits."],
    returns: "JSON array: id, version, optional section, tokens, similarity.",
    example: { id: "example-000" },
  },
  lines: {
    notes: ["version defaults to current; offset and limit count logical lines, starting at offset 0."],
    returns: "Raw source text without synthetic line numbers.",
    example: { id: "example-000", offset: 0, limit: 20 },
  },
  query: {
    rules: [exactlyOne("id", "scope"), queryScopeRule, nonBlankID],
    notes: ["An id query searches current Markdown sections; a scope query ranks current Resources using lexical and applicable semantic indexes."],
    returns: "JSON array: id, version, optional section, tokens, score (scope); section, tokens, score (id).",
    example: { scope: "self", query: "SQLite transaction" },
  },
  search: {
    notes: ["version defaults to current. Literal Markdown or structural JSON search, up to 10 hits."],
    returns: "JSON array: offset, line, optional section (Markdown); path, tokens (JSON).",
    example: { id: "example-000", query: "transaction" },
  },
  sections: {
    notes: ["version defaults to current; JSON has no Markdown sections."],
    returns: "JSON object: section_count, sections (index, path, tokens, lines).",
    example: { id: "example-000" },
  },
  slice: {
    notes: ["version defaults to current; offset and limit count Unicode characters, starting at offset 0."],
    returns: "Raw selected source text.",
    example: { id: "example-000", offset: 0, limit: 100 },
  },
  store: {
    rules: [scopeRule, exactlyOne("content", "file"), fileRule, contentSyntaxRule],
    notes: ["Format is detected automatically; an empty content string is permitted."],
    returns: "JSON object: id, version (1).",
    example: { scope: "self", content: "# Notes" },
  },
  apply: {
    rules: [exactlyOne("diff", "file"), fileRule, diffSyntaxRule],
    notes: ["Targets only the current version; the unified diff must apply cleanly and change the source."],
    returns: "JSON object: id, version (new immutable version).",
    example: { id: "example-000", diff: "@@ -1 +1 @@\n-old\n+new\n" },
  },
  diff: {
    notes: ["Both versions belong to the same Resource."],
    returns: "Raw unified diff text.",
    example: { id: "example-000", from_version: 1, to_version: 2 },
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
}

export function createResourceActionRegistry(tools: ResourceToolRegistration): ResourceActionRegistry {
  if (Object.keys(tools).length !== RESOURCE_ACTIONS.length || RESOURCE_ACTIONS.some((name) => !Object.hasOwn(tools, name))) {
    throw new Error("Resource action registry requires exactly the eleven domain operations")
  }
  const entries = RESOURCE_ACTIONS.map((name) => {
    const entry: ResourceActionDefinition = Object.freeze({ ...DOCUMENTATION[name], tool: tools[name]! })
    // Catch help-example drift at composition, without invoking a handler.
    validateResourceAction(entry, entry.example)
    return [name, entry] as const
  })
  return Object.freeze(Object.fromEntries(entries)) as ResourceActionRegistry
}
