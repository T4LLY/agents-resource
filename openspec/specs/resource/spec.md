# Resource and Version Specification

## Purpose

Define Resource content classification, immutable versioning, Markdown sections, JSON preservation, timestamps, and internal search fragments.

## Requirements

### Requirement: Support Markdown and JSON Resource content only

Every stored Resource version SHALL contain valid UTF-8 text.

At creation of a version, the complete text SHALL first be parsed as JSON. If parsing succeeds and the top-level value is a JSON object or array, the version SHALL be classified as `application/json`.

All other valid UTF-8 text, including valid JSON scalar text such as a string, number, boolean, or null, SHALL be classified as Markdown using MIME `text/markdown`.

There SHALL be no public `format` argument.

#### Scenario: JSON object is stored
- **WHEN** the input is `{"status":"ok"}`
- **THEN** the version MIME is `application/json`

#### Scenario: JSON scalar is stored
- **WHEN** the input is `"hello"`
- **THEN** the version MIME is `text/markdown`

### Requirement: Preserve exact source text

The exact supplied UTF-8 text SHALL be the persisted version body.

JSON input SHALL NOT be normalized, pretty-printed, minified, key-sorted, or reserialized before persistence.

#### Scenario: Formatted JSON is stored
- **WHEN** a JSON object contains deliberate whitespace and newlines
- **THEN** `get` of that version returns the same source text

### Requirement: Keep Resource identity stable across immutable versions

A Resource SHALL have one stable internal semantic id and its corresponding public Resource id and one or more immutable numbered versions.

The initial stored content SHALL be version `1`. Each successful `apply` SHALL append exactly one new version whose number is the previous current version plus one.

Existing version bodies and their derived metadata SHALL NOT be modified by later versions. The internal semantic id SHALL be generated once from version `1` and SHALL NOT be regenerated when later versions are appended.

#### Scenario: Apply succeeds twice
- **WHEN** Resource `agent-resource:node-graph-python000` is stored as version 1
- **AND** two subsequent applies succeed
- **THEN** the same Resource id `agent-resource:node-graph-python000` has immutable versions 1, 2, and 3
- **AND** version 3 is current

### Requirement: Generate semantic Resource ids with the Houbridge semantic-id algorithm

Internal semantic Resource id generation SHALL reproduce the Houbridge semantic-id algorithm. New Resource creation SHALL derive one semantic prefix from the exact persisted version-1 text and append a prefix-local decimal ordinal.

Semantic-id generation SHALL use `minishlab/potion-code-16M-v2`, cosine alias threshold `0.35`, and exactly three distinct normal tags. Model loading, vocabulary handling, normalization, tag filtering, representative selection, semantic neighborhood suppression, and tag formatting SHALL follow the algorithm below.

For non-blank Markdown or JSON, semantic text SHALL be the exact persisted UTF-8 version-1 text. Blank content SHALL use the classified MIME string as semantic text.

The algorithm SHALL:

1. encode the semantic text with the Potion model using the full input rather than an application-imposed truncation,
2. derive effective vocabulary vectors from the model embedding, applying `token_mapping` and model weights when present,
3. L2-normalize effective vocabulary vectors,
4. L2-normalize the Resource embedding,
5. rank all usable vocabulary atoms with finite scores by cosine similarity to the Resource embedding,
6. choose the highest-ranked remaining atom as the representative, breaking ties by the original vocabulary index (lowest index first),
7. remove the representative and all remaining atoms with cosine similarity to it at least `0.35` from further consideration (non-finite similarities are not eligible),
8. normalize the representative to a public-id tag and retain it only if non-empty and not already selected; neighborhood suppression occurs even if its tag is rejected,
9. repeat steps 6–8 until three distinct tags have been selected, or fail if the remaining vocabulary is exhausted,
10. sort the selected tags in ascending ASCII lexical order and join them with `-` to form the semantic prefix, and
11. append the prefix-local ordinal directly to that prefix.

This selection policy applies only to newly generated prefixes. Existing internal semantic ids, allocation rows, and stored tags SHALL NOT be rewritten or reordered. The existing Resource creation and ordinal allocation contracts remain unchanged.

A non-finite Resource embedding SHALL fail semantic-id generation. A zero-length or zero-norm Resource embedding SHALL use fallback prefix `resource-unknown-content`. Other semantic-id failures SHALL NOT silently fall back.

#### Scenario: Generate a normal semantic prefix
- **WHEN** the three selected normalized tags are `node`, `graph`, and `python`
- **THEN** the semantic prefix is `graph-node-python`

#### Scenario: Distinct semantic neighborhoods are selected
- **WHEN** the highest-ranked usable atom has aliases with cosine similarity at least `0.35`
- **THEN** those aliases are excluded before the next representative is selected
- **AND** if fewer than three distinct normalized tags can be selected, creation fails without allocating a Resource id

#### Scenario: Existing Resource ids use the former tag order
- **WHEN** a Resource was created under the former selection policy with internal id `node-graph-python000`
- **THEN** its internal id, persisted tags and allocation history remain unchanged
- **AND** newly generated `graph-node-python` prefixes use their own existing prefix-local allocation state

#### Scenario: Potion produces a zero-vector embedding
- **WHEN** the Resource embedding has zero usable norm
- **THEN** the semantic prefix is `resource-unknown-content`
- **AND** unrelated model or semantic-id failures are not hidden by that fallback

### Requirement: Apply Houbridge token filtering and tag normalization

Vocabulary atoms used for semantic Resource ids SHALL use the Houbridge filtering and normalization rules.

Before quality checks, token text SHALL be trimmed. Tokenizer prefixes `##`, `▁`, and `Ġ` SHALL be stripped repeatedly from the beginning of the token. A token that originally begins with `##` SHALL remain classified as a continuation and SHALL NOT be usable even after prefix stripping.

A vocabulary atom SHALL be unusable when any of the following applies:

- normalized text is empty,
- it is a tokenizer continuation,
- normalized length is less than 2 or greater than 96 characters,
- it is a numeric literal, including supported decimal, exponent, hexadecimal, binary, or octal forms,
- it contains non-ASCII or control characters,
- it contains no ASCII alphabetic character, or
- it is hexadecimal-like text containing at least one digit.

The model unknown token SHALL also be excluded when the model exposes an unknown-token id.

For public-id tag formatting, normalized token text SHALL be lowercased, internal whitespace runs SHALL become `_`, and only ASCII `a-z`, digits `0-9`, and `_` SHALL remain. Tag uniqueness SHALL be case-insensitive. If the candidate vocabulary is exhausted before three distinct usable representative tags have been selected, Resource creation SHALL fail.

#### Scenario: Duplicate normalized tags appear
- **WHEN** two ranked vocabulary atoms normalize to the same public-id tag
- **THEN** only the first ranked tag is retained
- **AND** each representative suppresses its own neighborhood even if its normalized tag is a duplicate
- **AND** selection continues until three distinct tags are selected or generation fails

### Requirement: Allocate Houbridge prefix-local ordinals atomically

The decimal ordinal SHALL be local to the exact semantic prefix. The first committed Resource for a prefix SHALL use ordinal `000`; the next SHALL use `001`, and so on. Ordinals SHALL have a minimum width of three digits and SHALL expand naturally beyond `999`.

Resource persistence SHALL retain semantic-id allocation state containing at least the internal semantic id, semantic prefix, ordinal, and selected semantic tags. A `(prefix, ordinal)` pair and an internal semantic id SHALL each be unique.

Allocation SHALL occur under a SQLite `BEGIN IMMEDIATE` write transaction. Within that transaction, the next ordinal SHALL be computed as `COALESCE(MAX(ordinal), -1) + 1` over retained semantic-id allocation rows for the exact prefix. The internal semantic id SHALL then be formatted exactly as `<prefix><ordinal>`, with no separator inserted between the semantic prefix and decimal ordinal.

The semantic-id allocation row, Resource row, and initial version SHALL be committed atomically. If Resource creation fails, none of those writes SHALL be committed. Concurrent stores using the same semantic prefix SHALL not receive the same ordinal.

Committed semantic-id allocation rows SHALL remain retained when root-Session cleanup deletes Resources, so a previously committed `(prefix, ordinal)` is not reused for a different Resource.

#### Scenario: First Resources share one prefix
- **WHEN** two new Resources both derive prefix `graph-node-python`
- **THEN** their public ids are `agent-resource:graph-node-python000` and `agent-resource:graph-node-python001`

#### Scenario: Prefix ordinal exceeds three digits
- **WHEN** the next ordinal for prefix `graph-node-python` is `1000`
- **THEN** the public Resource id is `agent-resource:graph-node-python1000`
- **AND** the ordinal does not wrap or change the prefix

#### Scenario: Concurrent stores share one prefix
- **WHEN** multiple authorized stores concurrently create Resources whose semantic prefix is identical
- **THEN** each committed Resource receives a distinct prefix-local ordinal
- **AND** no committed ordinal is reused

### Requirement: Record Resource and version creation times separately

A Resource SHALL record the time the Resource itself was first created as `created_at`.

Each version SHALL record its own creation time as `version_created_at`.

Persisted timestamps SHALL represent UTC instants internally. Public Tool output SHALL convert those instants to the runtime's local timezone and serialize them at second precision using exactly `YYYY-MM-DDTHH:MM:SS`.

Public timestamp strings SHALL omit a UTC marker and numeric timezone offset. They SHALL therefore be interpreted as local-time display values. Fractional seconds SHALL NOT be emitted.

`info` for any selected version SHALL expose both timestamps.

#### Scenario: A Resource receives a new version
- **WHEN** Resource R was first stored at UTC instant T1
- **AND** version 2 is created at UTC instant T2
- **THEN** both instants remain represented internally in UTC
- **AND** info for version 2 reports `created_at` as T1 converted to runtime-local time
- **AND** `version_created_at` as T2 converted to runtime-local time
- **AND** both public values use `YYYY-MM-DDTHH:MM:SS` without an offset

### Requirement: Extract and persist sections only for Markdown

Markdown versions SHALL be parsed for heading-derived sections when headings are structurally recognizable.

Each extracted section SHALL persist at least:

- zero-based `index`,
- hierarchical heading `path`,
- `start_byte`,
- `end_byte`,
- logical `lines`,
- `tokens`.

Section source ranges SHALL be non-overlapping. A parent section's own range SHALL stop before its first nested child section, so child text is not duplicated into the parent section.

JSON versions SHALL have no sections.

Section bodies SHALL NOT be duplicated into section storage; ranges SHALL refer to the immutable version body.

#### Scenario: Markdown has nested headings
- **WHEN** `# Usage` contains body text followed by `## Options`
- **THEN** the `Usage` section covers its heading and own body only
- **AND** the `Options` text belongs to a separate section

#### Scenario: JSON is stored
- **WHEN** a version is classified as `application/json`
- **THEN** no Markdown sections are created

### Requirement: Use section index as the public section reference

The zero-based section `index` SHALL be the canonical public reference used by tools.

Section `path` SHALL remain descriptive metadata for human/model understanding and SHALL NOT be required to address a section.

The meaning of an index SHALL be local to one Resource version. The same numeric index in two versions does not imply the same logical section.

#### Scenario: Query identifies a section
- **WHEN** ranked retrieval identifies section index 4 of Resource R version 3
- **THEN** a subsequent section retrieval addresses it as section `4`
- **AND** does not need to resupply the heading path

### Requirement: Persist sections at version creation time

Markdown section extraction SHALL run when a version is created and the resulting section metadata SHALL be persisted.

Normal `get`, `sections`, `slice`, `lines`, `search`, and `query` operations SHALL NOT reparse the version solely to reconstruct section metadata.

Parser behavior is creation-time behavior for a version. If parser code changes later, existing versions SHALL NOT be reparsed or rebuilt to adopt the new parser behavior. New versions SHALL use the parser behavior current when that version is created.

The initial public contract SHALL NOT provide a parser rebuild or reparse operation for existing versions.

#### Scenario: Old version is read after parser code changes
- **WHEN** a stored version already has persisted section metadata
- **AND** the parser implementation has changed since that version was created
- **THEN** retrieval continues to use the stored metadata
- **AND** the old version is not reparsed or rebuilt

### Requirement: Keep search fragments separate from sections

Search fragments SHALL be internal indexing units and SHALL NOT be the same identity as Markdown sections.

One Markdown section MAY yield multiple search fragments. Markdown fragments SHALL NOT cross section boundaries.

JSON versions SHALL NOT be split into semantic fragments in v1. JSON MAY participate in scoped `query` through lexical retrieval only; semantic ranking for JSON SHALL NOT be introduced implicitly by serializing or normalizing JSON into an embedding representation.

#### Scenario: JSON participates in scoped query
- **WHEN** a current JSON Resource is eligible for a scoped `query`
- **THEN** it may be discovered through lexical retrieval
- **AND** no JSON semantic fragment is created for that query

#### Scenario: One section exceeds the fragment target
- **WHEN** a Markdown section must be split for semantic indexing
- **THEN** multiple fragments may reference that section
- **AND** none crosses into the following section
