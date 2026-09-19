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

A Resource SHALL have one stable Resource id and one or more immutable numbered versions.

The initial stored content SHALL be version `1`. Each successful `apply` SHALL append exactly one new version whose number is the previous current version plus one.

Existing version bodies and their derived metadata SHALL NOT be modified by later versions.

The concrete Resource id generation scheme is TBD.

#### Scenario: Apply succeeds twice
- **WHEN** Resource R is stored as version 1
- **AND** two subsequent applies succeed
- **THEN** R has immutable versions 1, 2, and 3
- **AND** version 3 is current

### Requirement: Record Resource and version creation times separately

A Resource SHALL record the time the Resource itself was first created as `created_at`.

Each version SHALL record its own creation time as `version_created_at`.

`info` for any selected version SHALL expose both timestamps. The exact timestamp serialization and timezone contract is TBD.

#### Scenario: A Resource receives a new version
- **WHEN** Resource R was first stored at T1
- **AND** version 2 is created at T2
- **THEN** info for version 2 reports `created_at` corresponding to T1
- **AND** `version_created_at` corresponding to T2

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

If parser behavior changes, explicit rebuild/reindex behavior MAY be added separately; its public contract is not yet specified.

#### Scenario: Old version is read after parser code changes
- **WHEN** a stored version already has persisted section metadata
- **THEN** normal retrieval uses that stored metadata
- **AND** does not silently replace it during the read

### Requirement: Keep search fragments separate from sections

Search fragments SHALL be internal indexing units and SHALL NOT be the same identity as Markdown sections.

One Markdown section MAY yield multiple search fragments. Markdown fragments SHALL NOT cross section boundaries.

JSON fragmenting and JSON semantic-query behavior remain TBD.

#### Scenario: One section exceeds the fragment target
- **WHEN** a Markdown section must be split for semantic indexing
- **THEN** multiple fragments may reference that section
- **AND** none crosses into the following section
