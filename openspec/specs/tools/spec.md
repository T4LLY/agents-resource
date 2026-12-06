# OpenCode Tool Specification

## Purpose

Define the public OpenCode Resource tool surface for storing, versioning, retrieving, inspecting, slicing, searching, querying, and comparing Resources.

## Requirements

### Requirement: Use JSON for structured results and raw text for content results

Structured public Tool results SHALL be JSON. `store`, `apply`, `info`, `sections`, `search`, `query`, and `like` SHALL use JSON results.

Content-returning operations SHALL return their content directly without a JSON content wrapper. `get`, `slice`, and `lines` SHALL return raw Resource text, and `diff` SHALL return raw unified-diff text.

MIME SHALL be exposed by `info` only and SHALL NOT be repeated in `search`, `query`, or `like` results.

#### Scenario: Agent reads a Markdown section
- **WHEN** `get` reads one Markdown section
- **THEN** the Tool result is the exact section text
- **AND** the text is not JSON-escaped inside a `content` field

### Requirement: Namespace public Resource ids at the Tool boundary

All public Resource `id` arguments and tool-owned Resource identifiers in results SHALL use the exact lowercase `agent-resource:<semantic-id>` URI form, with no authority, slash, query, fragment or percent-encoding. The semantic id consists of three hyphen-separated normalized ASCII tags (including the fallback prefix) and an appended decimal ordinal of at least three digits, as defined in the Resource specification. Bare ids, other schemes and malformed ids SHALL be rejected before Resource I/O. Direct and Code Mode SHALL share this contract. `child_id` SHALL remain a host Session ID, not a Resource URI.

Only the Tool boundary SHALL add or remove the scheme; persisted Resource keys, ordinal allocation, index keys, authorization and version lifecycle SHALL remain unchanged. Existing Resources SHALL be accessible by adding the scheme to their existing semantic id, without database migration. Public `store`, `apply`, `info`, scoped `query`, and `like` result ids and the generated `diff` file label SHALL use the full URI. Section-only query results SHALL remain section-only. User content, JSON paths and diff hunks SHALL NOT be rewritten.

#### Scenario: Reuse a stored legacy Resource
- **WHEN** an existing Resource has internal semantic id `node-graph-python000`
- **THEN** an authorized caller can read it with `agent-resource:node-graph-python000`
- **AND** its database key and versions remain unchanged

#### Scenario: Reject an unqualified or foreign id
- **WHEN** an operation receives `node-graph-python000` or `houbridge:node-graph-python000` as its Resource id
- **THEN** the Tool rejects the argument before database or Session inspection

### Requirement: Store a new Resource from content or a file

`store` SHALL require one scope selector: `self`, `parent`, or `child`.

When scope is `child`, `child_id` SHALL be required and SHALL identify a direct child Session. `child_id` SHALL be rejected for `self` and `parent` scopes.

`store` SHALL accept exactly one of:

- `content`: direct UTF-8 text,
- `file`: a file path whose UTF-8 text content is read by the tool.

There SHALL be no explicit format argument; Resource classification SHALL follow the Resource specification.

A successful store SHALL create version `1` and return JSON containing the new Resource `id` and `version`.

#### Scenario: Agent stores a Markdown file for its parent edge
- **WHEN** `store` receives scope `parent` and one readable UTF-8 file
- **THEN** one new Resource is created in that parent edge
- **AND** its first immutable version is version 1

### Requirement: Apply a unified diff only to the current version

`apply` SHALL accept a Resource `id` and exactly one of:

- `diff`: direct unified-diff text,
- `file`: a file containing unified-diff text.

`apply` SHALL always target the Resource's current version. There SHALL be no public input for applying directly to an older version.

If the diff cannot be applied to the current source text, the operation SHALL fail without storing a new version.

After a successful patch, the complete resulting text SHALL be reclassified as JSON object/array or Markdown. If it is classified as JSON, it SHALL be valid JSON object/array. Markdown sections and search-index inputs SHALL be generated for the new version as applicable.

`apply` SHALL accept standard unified-diff hunks. `---` and `+++` file-header lines SHALL be optional. When present, their path strings SHALL NOT select or redirect the Resource target; the explicit Resource `id` remains authoritative. Every hunk SHALL apply cleanly to the current version or the entire operation SHALL fail. Partial application SHALL NOT be persisted.

A successful apply SHALL return JSON containing the Resource `id` and newly created `version`.

#### Scenario: Current version changed before a stale diff is applied
- **WHEN** a diff was prepared against content that no longer matches the current version
- **THEN** `apply` fails if the unified diff cannot apply cleanly
- **AND** no partial or new version is persisted

### Requirement: Compare versions of one Resource

`diff` SHALL compare two explicitly selected versions of the same Resource and return a unified diff.

The initial public contract SHALL NOT compare two unrelated Resource ids.

#### Scenario: Compare versions 2 and 5
- **WHEN** `diff` is given Resource R with `from_version=2` and `to_version=5`
- **THEN** it returns the unified textual difference from R version 2 to R version 5

### Requirement: Get current or historical version content

`get` SHALL require a Resource `id` and MAY accept `version`.

Without `version`, `get` SHALL read the current version. With `version`, it SHALL read exactly that immutable historical version.

For Markdown, `section` MAY select a zero-based section index. For JSON, `path` MAY select the structural path returned by JSON `search`. `section` and `path` SHALL be mutually exclusive.

A successful `get` SHALL return the selected content directly as raw text rather than wrapping it with Resource metadata. Callers that need version or MIME metadata SHALL use `info`.

#### Scenario: Read a historical Markdown section
- **WHEN** `get` receives Resource R, `version=2`, and `section=4`
- **THEN** the exact persisted source range for section 4 of version 2 is returned
- **AND** section 4 of the current version is not substituted

### Requirement: Inspect current or historical version metadata

`info` SHALL require a Resource `id` and MAY accept `version`.

Without `version`, metadata SHALL describe the current version. With `version`, metadata SHALL describe that immutable version.

The result SHALL expose at least:

- selected `version`,
- `created_at`,
- `version_created_at`,
- MIME,
- stored `tokens`,
- logical `lines`.

`info` SHALL NOT expose section listing or `section_count`; Section metadata belongs to `sections`.

#### Scenario: Inspect current version
- **WHEN** `info` is called without `version`
- **THEN** it reports metadata for the Resource's current version

### Requirement: List Markdown sections by stable index

`sections` SHALL require a Resource `id` and MAY accept `version`.

Without `version`, it SHALL list sections of the current version. The JSON result SHALL expose `section_count` and the section list. Each Markdown section result SHALL include at least `index`, descriptive `path`, `tokens`, and `lines` in source order.

For JSON versions, `sections` SHALL report `section_count: 0` and an empty section list rather than inventing structural sections.

#### Scenario: List Markdown sections
- **WHEN** a Markdown version contains three extracted sections
- **THEN** `sections` returns indexes 0, 1, and 2 in source order

### Requirement: Slice by Unicode character offset

`slice` SHALL require Resource `id`, non-negative zero-based Unicode character `offset`, and positive character `limit`, and MAY accept `version`.

Without `version`, it SHALL read the current version. Returned raw content SHALL not split a UTF-8 character. No JSON response envelope is required to report EOF.

#### Scenario: Slice multibyte text
- **WHEN** the source contains multibyte Unicode characters
- **AND** `slice` selects characters by offset and limit
- **THEN** returned content begins and ends on Unicode character boundaries

### Requirement: Read logical lines separately from character slices

`lines` SHALL require Resource `id`, non-negative zero-based logical-line `offset`, and positive line `limit`, and MAY accept `version`.

Without `version`, it SHALL read the current version. Returned content SHALL preserve the selected source text rather than prefixing synthetic line numbers.

#### Scenario: Read from logical line offset 20
- **WHEN** `lines` is called with `offset=20`
- **THEN** reading begins from the twenty-first logical line


### Requirement: Omit public deletion in v1

The v1 public Tool surface SHALL NOT expose deletion of a Resource or deletion of an individual Resource version. Immutable historical versions SHALL remain addressable while the Resource exists. Internal deletion of absent-root Resources during workspace database initialization SHALL NOT introduce a public delete Tool.

#### Scenario: Caller looks for a delete operation
- **WHEN** the v1 Tool surface is enumerated
- **THEN** no Resource or version `delete` operation is exposed
