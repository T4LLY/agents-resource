/** Common concepts are shared across both Help surfaces, not embedded in the catalog. */
export type CommonHelpLine = string | {
  readonly prefix: string
  readonly action: "store" | "search" | "get"
  readonly args: Readonly<Record<string, unknown>>
}
export const COMMON_HELP = {
  scope: {
    summary: "Private spaces, direct parent-child sharing and authorization.",
    lines: [
      "A Resource belongs to exactly one private or shared space in the current workspace.",
      "self: the current Session's private space.",
      "parent: the shared space between the current Session and its direct parent; not the parent's private space.",
      "child: the shared space between the current Session and one direct child; not the child's private space.",
      "For child, supply the direct child's Session ID as child_id. Obtain it from the host's Session or subagent management facilities, not from a Resource ID. Resource tools do not list child Sessions.",
      "Both endpoints can access shared Resources while that direct relationship remains valid. Siblings, indirect descendants and unrelated Sessions cannot access the space. Knowing an id does not grant access; invalid or unverifiable authorization is rejected.",
      "Use scope with store or scoped query. Other id-based operations resolve the stored space and enforce authorization automatically.",
      { prefix: "Example: ", action: "store", args: { scope: "child", child_id: "child-session-id", content: "Shared notes" } },
    ],
  },
  coordinates: {
    summary: "Logical lines, Unicode code points, offsets and section indexes.",
    lines: [
      "Use lines for complete logical lines and slice for a Unicode code point range. Both use zero-based offsets and a positive limit.",
      "LF, CRLF and CR are recognized as line endings and preserved. Empty lines count; a trailing line ending does not create an extra empty line. An offset at or past the end returns empty text.",
      "Each Unicode code point counts as one character for slice; combining marks and multi-code-point emoji may count as multiple characters. CRLF counts as two code points but one logical line ending.",
      "Markdown search returns a zero-based code point offset and a one-based line number. Subtract 1 from line to use it as a lines offset. Section indexes start at 0; versions start at 1.",
      'Example source (JSON string notation): "A\\nB😀\\nC"',
      'lines(offset=1, limit=1) returns "B😀\\n"; slice(offset=2, limit=2) returns "B😀".',
    ],
  },
  retrieval: {
    summary: "Choose search, query or like and interpret rankings.",
    lines: [
      "search: find literal text or JSON keys/scalar values inside one known Resource; a historical version can be selected.",
      "query with scope: discover relevant Resources in one selected private or shared space. query with id: discover relevant sections of one known Markdown Resource.",
      "like: use a current Markdown Resource or section as a semantic seed and find similar accessible Markdown Resources across spaces.",
      "Lexical retrieval uses SQLite FTS5; semantic retrieval uses Model2Vec embeddings. Markdown supports both; JSON supports lexical retrieval only.",
      "query combines lexical and applicable semantic rankings using Reciprocal Rank Fusion (RRF). Higher scores rank higher; scores are not probabilities, confidence levels or match percentages. like ranks by embedding similarity, not factual agreement.",
      "Retrieval may return irrelevant content or miss relevant content. query and like operate on current versions only. Use get or a bounded read to inspect the returned content.",
    ],
  },
  json_path: {
    summary: "Restricted jq-style paths and search-to-get retrieval.",
    lines: [
      'Supported forms: . (root), .["key"], .[0], .["items"][0]["name"].',
      "Property names use JSON string escaping. Array indexes are non-negative safe integers (at most 9007199254740991) and must exist in the addressed array.",
      "Shorthand properties, wildcards, filters, pipes, array slices and general jq expressions are not supported. Missing keys or indexes and incompatible containers are errors.",
      "Use search to discover paths and copy the returned path directly into get. Specify the same version in both calls when consistency matters.",
      { prefix: "Example: ", action: "search", args: { id: "agent-resource:example-json-data000", query: "SQLite", version: 1 } },
      'Example returned path: .["items"][0]["name"]',
      { prefix: "Then: ", action: "get", args: { id: "agent-resource:example-json-data000", path: '.["items"][0]["name"]', version: 1 } },
    ],
  },
  versions: {
    summary: "Immutable versions, updates and Session lifetime.",
    lines: [
      "Resource IDs use agent-resource:<semantic-id>. Copy the entire returned id; bare IDs and other schemes are rejected. Existing stored Resources use the same internal identity.",
      "A Resource has a stable id and immutable versions. store creates a new Resource with version 1; apply creates a new version of an existing Resource.",
      "apply targets only the current version. Invalid, conflicting or unchanged patches do not create a version. Previous versions remain unchanged while the Resource exists.",
      "Read operations with an optional version default to the current version. diff requires two explicit versions; query and like operate on current versions only.",
      "Resources are Session-scoped, not permanent memory. Cleanup reclaims Resources when the owning root Session is confirmed missing, not merely when a Session inspection fails.",
    ],
  },
  errors: {
    summary: "Invalid arguments, empty results, limits and pagination.",
    lines: [
      "Provide only arguments accepted by the selected action. Unknown fields, missing required arguments, invalid types and incompatible combinations are rejected.",
      "Direct Mode exposes one resource Tool with an action argument; Code Mode registration provides individual methods in the host resource namespace. The host may expose those methods directly when Code Mode is disabled. Host permissions and Resource authorization still apply.",
      "Direct Mode input validation reports INVALID_ARGUMENT with a Help hint. Host-level validation, authorization and execution errors can use other formats; Code Mode does not promise the Direct Mode error wrapper.",
      "An empty search result ([]) is not an error. search returns at most 10 matches and has no pagination. like returns up to 10 ranked Resources per page; use offset 0, 10, 20, etc. query has no public pagination or fixed result-count limit.",
      "lines and slice return up to limit units of available source; advance offset by limit for another range of the same version. An empty string can indicate the end of the source.",
      "Failed or unchanged apply calls do not create a version. Do not retry an unauthorized call by attempting to bypass its scope.",
    ],
  },
} as const satisfies Record<string, { readonly summary: string; readonly lines: readonly CommonHelpLine[] }>

export type CommonHelpTopic = keyof typeof COMMON_HELP
export const COMMON_HELP_TOPICS = Object.freeze(Object.keys(COMMON_HELP) as CommonHelpTopic[])

export function isCommonHelpTopic(value: unknown): value is CommonHelpTopic {
  return typeof value === "string" && Object.hasOwn(COMMON_HELP, value)
}
