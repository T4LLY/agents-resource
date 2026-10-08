# Retrieval and Ranking Specification

## Purpose

Define single-Resource literal search, scoped ranked query, single-Resource section query, and scope-free similarity lookup for accessible Resources.

## Requirements

### Requirement: Keep search as single-Resource location discovery

`search` SHALL require a Resource `id` and non-empty literal query text. It MAY accept `version`; without it, search SHALL use the current version.

`search` SHALL remain distinct from ranked `query`: it identifies literal/structural locations inside one authorized Resource rather than discovering related Resources across a scope.

#### Scenario: Search one known Resource
- **WHEN** an Agent knows Resource R and searches R for `timeout`
- **THEN** only R is searched
- **AND** no other Resource in the Agent's scopes is considered

### Requirement: Search Markdown by case-insensitive literal substring

For Markdown, `search` SHALL use case-insensitive literal substring matching.

Each hit SHALL expose:

- zero-based Unicode character `offset`,
- one-based source `line`,
- zero-based section `index` when the matching location belongs to an extracted section.

Section paths SHALL NOT be used as the public section reference in search hits.

`search` SHALL return at most 10 hits. The v1 public Tool SHALL NOT expose a caller-selected result limit or search-hit pagination argument.

#### Scenario: Literal match occurs inside section 3
- **WHEN** Markdown search finds a literal match whose source range belongs to section index 3
- **THEN** the hit reports `section: 3`

### Requirement: Search JSON structurally

For JSON versions, `search` SHALL parse the exact stored JSON source and match JSON keys and scalar values case-insensitively by literal substring.

Each JSON hit SHALL identify the narrow containing JSON value by a stable jq-compatible structural `path`. Formatting-dependent line and character offsets SHALL NOT be the public identity of a JSON hit.

The path SHALL be accepted by JSON `get(path=...)` so an Agent can perform `search` followed by `get` without requiring a shell pipeline or jq process.

Each JSON hit SHALL also expose `tokens` for the JSON value addressed by the returned path, using the serialized JSON value as the token-count input rather than the original surrounding source formatting.

#### Scenario: JSON search finds a nested key
- **WHEN** a JSON search hit resolves to a nested value
- **THEN** the result returns a jq-compatible structural path
- **AND** a subsequent `get` can use that path directly

### Requirement: Require an explicit scope for cross-Resource query

Cross-Resource `query` SHALL require a non-empty query and exactly one scope selector: `self`, `parent`, or `child`.

For `child`, `child_id` SHALL be required and SHALL identify one direct child. There SHALL be no `all` query scope.

Only current Resource versions in the selected authorized scope SHALL be eligible.

Query hits SHALL NOT repeat scope or child identity because the input already determines the search space.

#### Scenario: Query one child edge
- **WHEN** Agent B queries scope `child` with direct child C
- **THEN** only current versions in edge B-C are eligible
- **AND** result hits do not repeat scope `child` or C's Session id

### Requirement: Rank cross-Resource query with lexical and semantic retrieval

For Markdown candidates, scoped cross-Resource `query` SHALL combine SQLite FTS5 lexical retrieval and sqlite-vec semantic retrieval using Reciprocal Rank Fusion. JSON candidates SHALL participate through lexical retrieval only in v1.

Internal Markdown search fragments MAY contribute to ranking but SHALL NOT be exposed as public identities.

The final scoped query result SHALL contain each Resource id at most once. If the winning candidate belongs to a Markdown section, the result SHALL expose that section by zero-based section index rather than heading path.

Each hit SHALL expose the Resource id, current version, and `tokens`. When a hit identifies a Markdown section, `tokens` SHALL describe that section; otherwise `tokens` SHALL describe the whole current Resource retrieval unit. Query hits SHALL NOT expose MIME; MIME belongs to `info`. Every ranked query hit SHALL expose its ranking score.

#### Scenario: Multiple fragments of one section rank highly
- **WHEN** several semantic fragments from one Markdown section match the query
- **THEN** they collapse into one section candidate for ranking
- **AND** the final output contains the Resource at most once

### Requirement: Allow query to rank sections of one Markdown Resource

`query` SHALL also support a single-Resource form in which `id` is supplied instead of `scope`.

`id` and `scope` SHALL be mutually exclusive. In this form, the current version of that authorized Markdown Resource SHALL be the complete search space, and ranked retrieval SHALL return matching section candidates rather than Resource candidates.

Each hit SHALL use the zero-based section index as its public reference and SHALL expose that section's `tokens`. Because JSON versions have no sections, single-Resource section query on JSON SHALL fail rather than inventing sections. A Markdown version with no extracted heading-derived sections SHALL remain a valid single-Resource query target and SHALL return an empty hit array rather than inventing a whole-document section. Query hits SHALL NOT expose MIME.

#### Scenario: Query headingless Markdown
- **WHEN** `query` is given a Markdown Resource whose current version has no extracted heading-derived sections
- **THEN** the result contains an empty hit array
- **AND** no synthetic whole-document section is created

#### Scenario: Query one large Markdown Resource
- **WHEN** `query` is given Markdown Resource R and asks for `authorization design`
- **THEN** the result contains ranked section indexes from R
- **AND** another Resource is not searched

### Requirement: Find semantically similar accessible Resources without a scope argument

`like` SHALL require a Markdown seed Resource `id` and MAY accept a Markdown seed `section` index.

`like` SHALL NOT expose a scope argument. It SHALL automatically search current Markdown versions across all Resource spaces that the calling Agent is authorized to access: its `self` space, its direct parent edge when present, and each direct child edge.

Authorization SHALL still apply; inaccessible sibling, ancestor-beyond-parent, descendant-beyond-child, or unrelated Resources SHALL not become eligible merely because `like` has no scope argument. For direct-child coverage, the implementation MAY enumerate only persisted child-edge identities from the local workspace database, but SHALL revalidate every candidate child Session's current `parentID` through normalized Session inspection before any Resource body, lexical candidate, or semantic vector from that edge becomes eligible.

When normalized Session inspection confirms that a persisted child Session no longer exists, `like` SHALL exclude only that child edge and SHALL continue searching other eligible spaces. It SHALL NOT treat transient inspection failures or other unconfirmed lookup errors as absence. A missing or inaccessible caller SHALL NOT be silently ignored.

With `section`, only that Markdown section SHALL be the semantic seed. JSON SHALL NOT be accepted as a `like` seed and JSON Resources SHALL NOT be returned as `like` candidates in v1.

The seed Resource itself SHALL be excluded from returned Resource candidates. Result section references SHALL use zero-based section indexes, not heading paths. Semantic candidate retrieval SHALL use sqlite-vec over the authorized current Markdown search space. Every hit SHALL expose a similarity score. Result hits SHALL NOT expose MIME or the scope in which a match was found.

`like` SHALL return at most 10 hits per call. It MAY accept a non-negative zero-based `offset`, defaulting to 0, which SHALL be applied after authorization filtering, seed exclusion, per-Resource deduplication, and global similarity ordering. The public Tool SHALL NOT expose a caller-selected result limit.

#### Scenario: Similar Resource exists on an authorized child edge
- **WHEN** Agent B calls `like` for one of its self Resources
- **AND** a semantically similar Resource exists on direct child edge B-C
- **THEN** that Resource may be returned
- **AND** the hit does not include scope metadata

#### Scenario: A persisted child Session has been deleted
- **WHEN** one persisted child-edge identity has a confirmed missing Session and other spaces remain accessible
- **THEN** `like` excludes the missing child edge and continues searching eligible spaces
- **AND** an unrelated Session inspection error still fails the search

#### Scenario: Similar Resource exists only on a sibling edge
- **WHEN** Agent B calls `like`
- **AND** a similar Resource exists only on sibling edge A-C
- **THEN** that sibling Resource is not eligible


#### Scenario: JSON is used as a like seed
- **WHEN** `like` is called with a Resource whose current version is JSON
- **THEN** the operation fails because JSON is outside the v1 semantic `like` domain

#### Scenario: Similarity result is returned
- **WHEN** `like` returns an eligible Markdown Resource
- **THEN** the hit includes its semantic similarity score
- **AND** does not include MIME or scope metadata

#### Scenario: Page through similar Resources
- **WHEN** more than 10 eligible Resource candidates exist
- **THEN** `like` returns at most 10 hits beginning at `offset`
- **AND** omitted `offset` behaves as `offset=0`
- **AND** no caller-selected result limit is exposed
