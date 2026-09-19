# Architecture Specification

## Purpose

Define the trust boundary, Agent topology, scope model, and dependency boundaries for the OpenCode parent/child private Resource system.

## Requirements

### Requirement: Use OpenCode Session identity and topology

The system SHALL use the current OpenCode `sessionID` as Agent identity and the OpenCode `parentID` relationship as the source of direct parent/child topology.

The system SHALL NOT introduce a second public Agent id namespace for normal Resource operations.

#### Scenario: Child Agent uses a Resource tool
- **WHEN** a child Session invokes a Resource tool
- **THEN** authorization derives the caller identity from that Session's `sessionID`
- **AND** does not require the Agent to supply its own sender identity

### Requirement: Limit Resource visibility to local scopes

The public scope model SHALL contain exactly these scope selectors:

- `self`: Resources private to the current Agent,
- `parent`: Resources on the direct edge between the current Agent and its parent,
- `child`: Resources on the direct edge between the current Agent and one explicitly selected direct child.

`child` SHALL require the selected child's Session id. There SHALL be no public `all` scope.

A scope SHALL identify one local Resource space. Sibling edges, grandparent edges, grandchild edges, and unrelated Sessions SHALL NOT be implicitly included.

#### Scenario: Agent queries its parent edge
- **WHEN** Agent B has parent A and queries scope `parent`
- **THEN** only Resources in the A-B edge space are eligible
- **AND** Resources on A-C or B-D are not included unless separately queried through an authorized scope

### Requirement: Keep Resource scope fixed after creation

A Resource's scope SHALL be fixed when the Resource is first stored.

The public API SHALL NOT provide an operation that moves, copies, or re-scopes an existing Resource into another `self`, `parent`, or `child` Resource space.

#### Scenario: Existing self Resource must be shared
- **WHEN** an Agent has an existing Resource in `self`
- **THEN** the system does not provide a scope-change or scope-copy operation for that Resource

### Requirement: Authorize before content access

The system SHALL validate that the caller can access the selected scope or Resource before returning Resource content, section content, search hits, query candidates, or similarity results.

A known Resource id SHALL NOT by itself bypass scope authorization.

#### Scenario: Sibling Resource id is known
- **WHEN** Agent B supplies the id of a Resource that exists only on sibling edge A-C
- **THEN** retrieval and search fail authorization
- **AND** the Resource content is not returned

### Requirement: Keep OpenCode-specific behavior behind opencode-version-adapter

Core Resource, version, parsing, retrieval, and ranking behavior SHALL NOT depend directly on generation-specific OpenCode APIs.

The OpenCode adapter layer SHALL use `@t4lly/opencode-version-adapter` as the compatibility boundary between this project and OpenCode. OpenCode version/generation differences SHALL be resolved in that adapter rather than by branching inside Resource core modules.

The adapter SHALL provide the normalized values needed by Resource operations, including the current Session identity and the direct parent/child topology required for authorization. If a required normalized semantic value is not yet exposed by `@t4lly/opencode-version-adapter`, the adapter contract SHALL be extended there rather than reaching through to generation-specific OpenCode internals from this project.

Project core modules SHALL depend on project-owned caller/topology types populated from `@t4lly/opencode-version-adapter`; they SHALL NOT import OpenCode generation-specific session implementations directly.

#### Scenario: Core retrieval is tested without OpenCode
- **WHEN** core Resource behavior is exercised with a test identity/topology adapter
- **THEN** Resource/version/parser/retrieval behavior can run without an OpenCode process

#### Scenario: OpenCode changes its Session API
- **WHEN** a supported OpenCode generation changes the concrete API used to read `parentID` or direct children
- **THEN** the compatibility change is handled by `@t4lly/opencode-version-adapter`
- **AND** Resource authorization and search modules do not add generation-specific branches

### Requirement: Implement v1 entirely in TypeScript

The v1 implementation SHALL be TypeScript-only and SHALL run inside the OpenCode plugin process.

The v1 architecture SHALL NOT require Rust crates, N-API bindings, a native helper executable, or an internal CLI/process boundary between OpenCode tools and the Resource core.

The adoption of an algorithm from Houbridge or ResourceBank SHALL NOT imply adoption of that project's implementation language.

#### Scenario: A Resource tool invokes core behavior
- **WHEN** an OpenCode Resource tool calls `store`, `query`, or `like`
- **THEN** the operation remains inside the TypeScript plugin process
- **AND** no native bridge or child helper process is required

### Requirement: Keep Tool handlers thin

Public Tool modules SHALL own Tool argument schemas, Tool-facing validation, retrieval of the current OpenCode invocation context, and formatting of the specified Tool result.

Tool modules SHALL delegate authorization, Resource/version behavior, parsing, persistence, lexical search, semantic search, ranking, and semantic-id generation to core TypeScript modules rather than implementing those responsibilities independently in each Tool.

#### Scenario: Query Tool is implemented
- **WHEN** the public `query` Tool receives a valid invocation
- **THEN** its Tool module resolves the invocation context and delegates to shared authorization/query modules
- **AND** does not contain its own SQLite, FTS, embedding, or RRF implementation

### Requirement: Pass OpenCode topology through a narrow adapter boundary

The OpenCode adapter SHALL resolve the current `sessionID`, its direct parent when present, and the direct children required by an operation through normalized `@t4lly/opencode-version-adapter` capabilities. Core modules SHALL consume this resolved caller/topology context through project-owned TypeScript types rather than importing OpenCode APIs directly.

The adapter and core MAY execute in the same process; the adapter boundary is a dependency boundary, not a process boundary.

#### Scenario: Core authorization is unit-tested
- **WHEN** a test provides a synthetic caller/topology context to authorization
- **THEN** the authorization behavior can be tested without constructing an OpenCode Tool context
- **AND** core authorization does not need an OpenCode API import

### Requirement: Canonicalize public scopes into Resource spaces

Public relative scope selectors SHALL resolve to canonical internal Resource spaces before persistence or retrieval.

The internal space model SHALL distinguish:

- a self space identified by one Session id, and
- an edge space identified by the ordered direct parent Session id and direct child Session id.

`parent` as seen by a child and `child` as seen by its direct parent SHALL resolve to the same canonical edge space. The database SHALL NOT persist `parent` and `child` as two different identities for the same edge.

#### Scenario: Both sides address one edge
- **WHEN** parent A addresses scope `child` for B
- **AND** child B addresses scope `parent`
- **THEN** both operations resolve the same canonical A-B edge Resource space

### Requirement: Authorize the search space before retrieval work

Authorization SHALL determine the eligible Resource space or spaces before Resource bodies, FTS candidates, semantic vectors, or ranking candidates are retrieved for an operation.

The core SHALL NOT implement authorization by globally searching all Resources and filtering unauthorized hits afterward.

Search and ranking APIs SHALL receive an already-authorized search-space constraint.

#### Scenario: Scoped query runs
- **WHEN** an Agent queries one direct-child scope
- **THEN** authorization first resolves the one eligible edge space
- **AND** lexical and semantic retrieval are constrained to that edge space before candidate ranking

### Requirement: Keep one SQLite Resource database in v1

The v1 implementation SHALL use one SQLite Resource database for Resource spaces, Resources, immutable versions, persisted Markdown sections, lexical indexing metadata, semantic vectors, embedding cache state, and semantic-id allocation state.

Separate SQLite databases SHALL NOT be created per Agent or per parent/child edge. Privacy boundaries SHALL be represented by Resource-space identity and enforced by authorization before data access.

Using one database SHALL NOT create a public `all` scope or a globally searchable memory surface.

#### Scenario: Like spans authorized local spaces
- **WHEN** `like` considers the caller's self space, direct-parent edge, and direct-child edges
- **THEN** those spaces can be queried from one database under one authorization-derived eligible-space set
- **AND** inaccessible spaces remain ineligible

### Requirement: Use sqlite-vec for v1 semantic vector search

The v1 semantic vector index SHALL use the stable `sqlite-vec` extension and SHALL pin the project dependency to `sqlite-vec` version `0.1.9` until a deliberate dependency update changes that contract.

Semantic candidate retrieval SHALL use `vec0` virtual tables in the same SQLite Resource database as the rest of Resource persistence. The v1 implementation SHALL use sqlite-vec flat KNN search and SHALL NOT depend on pre-release ANN/DiskANN functionality.

SQLite FTS5 SHALL remain responsible for lexical candidate retrieval. `sqlite-vec` SHALL remain responsible for semantic nearest-neighbor candidate retrieval. TypeScript search code SHALL combine those candidate lists and perform RRF, Section collapse, Resource collapse, authorization-preserving result shaping, and public score calculation.

The implementation SHALL NOT load every persisted embedding into TypeScript merely to perform a full in-process cosine scan when the same candidate search can be executed by sqlite-vec.

#### Scenario: Scoped Markdown query runs
- **WHEN** a scoped `query` performs semantic retrieval over eligible Markdown fragments
- **THEN** semantic nearest-neighbor candidates are obtained through sqlite-vec
- **AND** lexical candidates are obtained through FTS5
- **AND** TypeScript combines the authorized candidate lists according to the Resource query contract

#### Scenario: Like searches current Markdown Resources
- **WHEN** `like` searches eligible current Markdown Resources or Sections
- **THEN** vector similarity candidate retrieval is performed by sqlite-vec
- **AND** JSON Resources remain outside the v1 `like` domain

### Requirement: Keep embedding cache separate from the vector index

Embedding reuse and vector search SHALL remain separate responsibilities.

The Resource database SHALL persist an embedding cache keyed by the deterministic content/index-unit identity and embedding profile. Reusable embeddings MAY be loaded from that cache instead of being recomputed. Searchable vector rows SHALL be inserted into sqlite-vec index tables from the resulting embedding values.

A cache hit SHALL NOT by itself make a Resource or Section searchable; searchable index membership SHALL still follow the current Version/index lifecycle and authorization-constrained query semantics.

#### Scenario: Unchanged content is indexed again
- **WHEN** an unchanged Markdown Section or Fragment has a reusable embedding for the active embedding profile
- **THEN** embedding generation may reuse the cached vector
- **AND** the appropriate current searchable index row is maintained separately in sqlite-vec

### Requirement: Separate Resource, document, search, embedding, and persistence responsibilities

The TypeScript core SHALL keep these responsibilities in separate module families:

- `auth`: scope resolution and authorization,
- `resource`: classification, immutable Version lifecycle, apply/diff behavior, and semantic Resource id generation,
- `document`: Markdown Section extraction,
- `retrieval`: direct `get`, `slice`, and `lines` behavior,
- `search`: literal/structural search, lexical indexing, semantic fragments, ranked `query`, `like`, and RRF/candidate collapse,
- `embedding`: Potion/model access, vector operations, and embedding cache support,
- `storage`: SQLite schema, transactions, and persistence repositories,
- `opencode`: context/topology adaptation through `@t4lly/opencode-version-adapter`,
- `tools`: public OpenCode Tool definitions.

Dependencies SHALL NOT be inverted so that storage imports public Tool modules or embedding imports OpenCode APIs.

#### Scenario: Embedding implementation is changed
- **WHEN** the embedding adapter is replaced without changing the public Resource contract
- **THEN** OpenCode Tool schemas and SQLite Resource/version ownership do not need to be reimplemented

### Requirement: Use the initial TypeScript source layout

The initial implementation SHALL use the following responsibility-oriented source layout, allowing small colocated helper files when implementation details require them:

```text
src/
├─ index.ts
├─ tools/
│  ├─ store.ts
│  ├─ apply.ts
│  ├─ diff.ts
│  ├─ get.ts
│  ├─ info.ts
│  ├─ sections.ts
│  ├─ slice.ts
│  ├─ lines.ts
│  ├─ search.ts
│  ├─ query.ts
│  ├─ like.ts
│  └─ shared.ts
├─ opencode/
│  ├─ context.ts
│  └─ topology.ts
├─ auth/
│  ├─ scope.ts
│  └─ authorize.ts
├─ resource/
│  ├─ model.ts
│  ├─ classify.ts
│  ├─ version.ts
│  ├─ apply.ts
│  ├─ diff.ts
│  └─ semantic-id/
│     ├─ index.ts
│     ├─ model.ts
│     ├─ tokens.ts
│     └─ ordinal.ts
├─ document/
│  ├─ markdown.ts
│  └─ sections.ts
├─ retrieval/
│  ├─ get.ts
│  ├─ slice.ts
│  └─ lines.ts
├─ search/
│  ├─ literal.ts
│  ├─ json.ts
│  ├─ lexical.ts
│  ├─ semantic.ts
│  ├─ fragments.ts
│  ├─ query.ts
│  ├─ like.ts
│  └─ rrf.ts
├─ embedding/
│  ├─ potion.ts
│  ├─ cache.ts
│  └─ cosine.ts
└─ storage/
   ├─ database.ts
   ├─ schema.ts
   ├─ resource.ts
   ├─ version.ts
   ├─ sections.ts
   ├─ search.ts
   └─ semantic-id.ts
```

The layout SHALL NOT contain a Rust crate or native-bridge subtree in v1. Code under `src/opencode/` SHALL use `@t4lly/opencode-version-adapter` as its OpenCode compatibility dependency rather than importing generation-specific OpenCode internals.

#### Scenario: A contributor locates SQLite code
- **WHEN** a contributor needs to change SQLite schema or Resource persistence
- **THEN** the primary implementation is under `src/storage/`
- **AND** public Tool files do not serve as the persistence layer

## Implementation planning guidance

The expected v1 production implementation size for this TypeScript-only architecture is approximately **4,000-6,000 LOC**, excluding tests, OpenSpec, generated files, dependencies, and vendored model assets.

Typical implementation files should remain roughly **100-350 LOC**. Files approaching **600 LOC** should trigger a responsibility-split review rather than being treated as a hard runtime or compatibility requirement.

The LOC figures are planning estimates only and SHALL NOT be used as behavioral acceptance criteria.

### Requirement: Do not require encryption in v1

The initial implementation SHALL use authorization boundaries for Agent-level privacy and SHALL NOT require encrypted Resource payloads, Agent keypairs, or certificates.

Encryption MAY be reconsidered if a future isolated Agent runtime creates a trust boundary in which OpenCode or the plugin host must not read Agent content.

#### Scenario: v1 persists a Resource
- **WHEN** a Resource version is stored in the initial implementation
- **THEN** encryption metadata or Agent cryptographic identity is not required for that operation

### Requirement: Keep lineage and provenance out of v1

The initial public Resource model SHALL NOT require `derived_from`, source Resource lists, forwarding policy, lineage graphs, or provenance chains.

#### Scenario: Apply creates a new version
- **WHEN** `apply` creates version 4 from current version 3
- **THEN** version 4 does not require a public lineage/provenance field linking it to version 3
