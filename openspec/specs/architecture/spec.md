# Architecture Specification

## Purpose

Define the trust boundary, Agent topology, scope model, and dependency boundaries for the OpenCode parent/child private Resource system.

## Requirements

### Requirement: Use OpenCode Session identity and topology

The system SHALL use the current OpenCode `sessionID` as Agent identity and the OpenCode `parentID` relationship as the source of direct parent/child topology.

Within one workspace-local Resource database, a `sessionID` SHALL identify one logical self Resource namespace. If OpenCode later reuses the same `sessionID` in that workspace, the new Session SHALL address the same self Resource namespace; the Resource system SHALL NOT add a Session-incarnation identity solely to prevent that reuse.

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

The adapter SHALL provide the normalized values needed by Resource operations, including the current Session identity and Session inspection sufficient to prove direct parent/child relationships. Resource authorization SHALL prefer point lookup of a known Session id and its `parentID`; it SHALL NOT require host-wide direct-child enumeration when the same edge can be proven by inspection. If a required normalized semantic value is not yet exposed by `@t4lly/opencode-version-adapter`, the adapter contract SHALL be extended there rather than reaching through to generation-specific OpenCode internals from this project.

Project core modules SHALL depend on project-owned caller/topology types populated from `@t4lly/opencode-version-adapter`; they SHALL NOT import OpenCode generation-specific session implementations directly.

#### Scenario: Core retrieval is tested without OpenCode
- **WHEN** core Resource behavior is exercised with a test identity/topology adapter
- **THEN** Resource/version/parser/retrieval behavior can run without an OpenCode process

#### Scenario: OpenCode changes its Session API
- **WHEN** a supported OpenCode generation changes the concrete API used to inspect Session identity or `parentID`
- **THEN** the compatibility change is handled by `@t4lly/opencode-version-adapter`
- **AND** Resource authorization and search modules do not add generation-specific branches

### Requirement: Delegate OpenCode host mechanics through opencode-version-adapter

The project SHALL use `@t4lly/opencode-version-adapter` not only as a version switch but as the normalized host integration boundary for OpenCode-owned mechanics.

The adapter contract SHALL provide or be extended to provide normalized capabilities for:

- current Tool invocation identity and context,
- Session inspection reads sufficient to prove direct parent/child edges,
- Tool registration and invocation context,
- plugin lifecycle integration,
- host cancellation through the invocation `AbortSignal` when the host supplies one, and
- host-provided directory/worktree context when an operation needs it.

The project SHALL prefer normalized `session-inspection` and `tool-registration` capabilities from `@t4lly/opencode-version-adapter` over importing generation-specific OpenCode APIs directly. Public Tool schemas remain owned by this project, while Tool registration and host execution mechanics are delegated through the adapter/OpenCode host.

Generic Tool-output safety such as host-level output truncation SHALL remain an OpenCode responsibility. The Resource project SHALL NOT add a second generic truncation framework merely to duplicate host behavior; Resource-specific `slice` and `lines` remain part of the public Resource contract.

Domain validation, scope authorization, Resource semantics, and output shapes remain project responsibilities even when OpenCode performs schema validation and Tool execution.

#### Scenario: Tool registration changes between OpenCode generations
- **WHEN** supported OpenCode generations expose different concrete Tool registration APIs
- **THEN** `@t4lly/opencode-version-adapter` normalizes that difference
- **AND** Resource Tool modules do not add generation-specific registration branches

#### Scenario: A Tool invocation is cancelled with a host signal
- **WHEN** OpenCode supplies an `AbortSignal` for an active Resource Tool invocation
- **THEN** the adapter exposes that same host cancellation signal to the Resource operation
- **AND** the Resource project can observe the signal at its cancellation checkpoints
- **AND** the Resource project does not create a competing cancellation identity

#### Scenario: An OpenCode host does not supply a Tool cancellation signal
- **WHEN** the host does not expose a Tool invocation cancellation signal (as in OpenCode v2.0.3)
- **THEN** the normalized `abort` field remains absent rather than being fabricated
- **AND** the Resource project does not guarantee signal-driven cancellation for that invocation

### Requirement: Delegate commodity mechanisms while retaining Resource semantics

The implementation SHALL delegate mature commodity mechanisms to focused packages or runtime APIs where that delegation does not change the Resource contract.

The initial delegation plan SHALL be:

- unified-diff creation, parsing, and clean application through the `diff` package,
- Markdown syntax parsing through `mdast-util-from-markdown`, with heading text extraction through `mdast-util-to-string`,
- JSON syntax parsing through the runtime `JSON` implementation,
- SHA-256 and equivalent standard hashing through the runtime crypto API,
- local-time formatting through the runtime `Date`/`Intl` facilities,
- SQLite connection/transaction execution through the host runtime SQLite driver,
- lexical candidate retrieval through SQLite FTS5, and
- semantic nearest-neighbor candidate retrieval through `sqlite-vec`.

The project SHALL NOT introduce an ORM solely to wrap the Resource database in v1. Raw SQL MAY be used where FTS5, `vec0`, `BEGIN IMMEDIATE`, or other SQLite-specific behavior is part of the design.

Delegating unified diff SHALL NOT delegate Resource targeting or Version creation: the explicit Resource `id` remains authoritative, patch header paths are non-semantic, and a successful patch becomes a new immutable Version only through the Resource transaction.

Delegating Markdown parsing SHALL NOT delegate Section semantics: the project still defines Section indexes, heading paths, non-overlapping ranges, token/line metadata, and the rule that a parent Section does not duplicate nested child content.

#### Scenario: A unified diff is applied
- **WHEN** `apply` receives a valid unified diff
- **THEN** the `diff` package may parse and apply the hunks
- **AND** project code still determines the target Resource and commits the resulting immutable Version atomically

#### Scenario: Markdown headings are parsed
- **WHEN** a Markdown Version is created
- **THEN** mdast utilities may recognize Markdown headings and heading text
- **AND** project code derives the persisted Section identities and non-overlapping ranges

### Requirement: Keep project-specific semantics in project code

External packages and OpenCode SHALL NOT own the semantics that define this Resource system. Project code SHALL remain authoritative for at least:

- canonical `self` and parent/child edge Resource spaces,
- authorization and eligible-space construction,
- stable Resource identity and immutable Version lifecycle,
- Section public identity and non-overlap behavior,
- JSON structural-path behavior used by `search` and `get`,
- public `search`, `query`, and `like` result shapes,
- RRF and candidate ranking policy,
- Fragment-to-Section and Section-to-Resource collapse,
- `like` search-space construction,
- Houbridge-compatible semantic tag selection and prefix-local ordinal allocation, and
- creation-time parser metadata immutability.

Small algorithms such as RRF combination or semantic-id vector/tag selection SHALL remain local when wrapping a package would obscure these project-specific semantics without removing meaningful implementation complexity.

Tokenizer/model helpers MAY use a maintained Hugging Face-compatible implementation only when golden tests demonstrate parity with the Houbridge semantic-id behavior required by this specification. A tokenizer substitution SHALL NOT be accepted merely because it is API-compatible if it changes generated Resource ids.

#### Scenario: A dependency changes ranking behavior
- **WHEN** an external search or parsing dependency would change public Section identity, Resource id generation, authorization, or ranking semantics
- **THEN** the project preserves its specified semantics rather than adopting the dependency behavior implicitly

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

### Requirement: Pass OpenCode Session relationships through a narrow adapter boundary

The OpenCode adapter SHALL resolve the current `sessionID` and Session relationship proofs through normalized `@t4lly/opencode-version-adapter` session inspection. A direct child edge SHALL be proven by inspecting the selected child's `parentID`; host-wide child enumeration SHALL NOT be required. Core modules SHALL consume this resolved caller/topology context through project-owned TypeScript types rather than importing OpenCode APIs directly.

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

An existing edge space MAY be reused when the same ordered parent and child Session ids appear again, but access to a persisted edge Resource SHALL revalidate that the same direct parent/child relationship exists in current OpenCode topology. Reusing only the child Session id under a different parent SHALL NOT make the previous edge accessible.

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

### Requirement: Keep one workspace-local SQLite Resource database in v1

The v1 implementation SHALL use one SQLite Resource database per OpenCode worktree for Resource spaces, Resources, immutable versions, persisted Markdown sections, lexical indexing metadata, semantic vectors, embedding cache state, and semantic-id allocation state.

The canonical database location SHALL be `<worktree>/.agentresource/resources.db`. On OpenCode v1, the normalized Tool `worktree` SHALL define that workspace root. On OpenCode v2, where custom Tool execution does not expose a worktree field, the inspected Session `location.directory` SHALL define the equivalent workspace root. The implementation SHALL NOT derive this path from the process current working directory or from an unrelated nested invocation directory. If neither normalized source provides a non-empty workspace root, workspace-local Resource storage SHALL fail closed rather than silently selecting another database.

After plugin lifecycle cleanup, the closed setup-scoped workspace database manager SHALL reject further database acquisition and SHALL NOT reopen the database. This restriction SHALL NOT affect a different live plugin setup.

Separate SQLite databases SHALL NOT be created per Agent or per parent/child edge inside one worktree. Different worktrees SHALL use different `.agentresource/resources.db` files, so Session-id equality does not merge Resource namespaces across worktrees. Privacy boundaries inside one workspace database SHALL be represented by Resource-space identity and enforced by authorization before data access.

Using one database per worktree SHALL NOT create a public `all` scope or a globally searchable memory surface.

#### Scenario: Like spans authorized local spaces
- **WHEN** `like` considers the caller's self space, direct-parent edge, and direct-child edges
- **THEN** persisted child-edge identities may be enumerated from the workspace database before content search
- **AND** each candidate child edge is revalidated through current Session inspection before becoming eligible
- **AND** those authorized spaces can then be queried from one workspace database
- **AND** inaccessible or stale edges remain ineligible

#### Scenario: Same Session id is used in another worktree
- **WHEN** two OpenCode worktrees contain Sessions with the same Session id
- **THEN** each Session addresses only its own worktree's `.agentresource/resources.db`
- **AND** Resource namespaces are not merged across those worktrees

#### Scenario: A Tool resumes after plugin cleanup
- **WHEN** cleanup closes the workspace database manager belonging to one plugin setup
- **THEN** that manager cannot open or reopen a workspace database for any pending Tool invocation
- **AND** other active plugin setups continue using their independent managers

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

The embedding profile SHALL include a stable fingerprint of the exact model artifacts and encoding behavior in addition to the model identity and dimensions. The production loader SHALL fingerprint tokenizer, configuration, and tensor contents and include an encoder revision that changes with encoding behavior or tokenizer dependency updates. Injected models SHALL supply their own stable embedding fingerprint.

Searchable semantic index units SHALL record their embedding profile. Before comparing vectors, `query` and `like` SHALL refresh incompatible or unversioned current vectors only within the already-authorized retrieval scope. Profile validation and retrieval SHALL use a consistent database snapshot. Refresh SHALL be atomic within that scope and SHALL preserve Resource identities, immutable Versions, persisted Sections, index-unit membership and lexical rows. Legacy cache entries SHALL NOT be reused under a new profile. When an existing Fragment cannot be reconstructed with its original content identity, the refresh SHALL fail without committing partial changes rather than silently changing the index.

#### Scenario: Embedding artifacts or encoder change
- **WHEN** the active embedding fingerprint changes or a current vector has no recorded profile
- **THEN** the authorized semantic retrieval scope is refreshed before ranking
- **AND** incompatible vectors are not compared with the active embedding
- **AND** unrelated scopes and immutable Resource data remain unchanged

#### Scenario: Unchanged content is indexed again
- **WHEN** an unchanged Markdown Section or Fragment has a reusable embedding for the active embedding profile
- **THEN** embedding generation may reuse the cached vector
- **AND** the appropriate current searchable index row is maintained separately in sqlite-vec

### Requirement: Separate adapter, domain, search, model, and persistence responsibilities

The TypeScript implementation SHALL keep these responsibilities distinct:

- `adapter`: the single project-side OpenCode boundary, implemented through `@t4lly/opencode-version-adapter`,
- `tools`: public Resource Tool schemas and thin delegation into project operations,
- `auth`: canonical Resource-space resolution and authorization,
- `resource`: Resource/Version models, classification, immutable lifecycle, and Houbridge-compatible semantic-id behavior,
- `document`: Markdown-to-Section derivation on top of delegated Markdown parsing,
- `search`: literal/structural search, Fragment generation, FTS5/sqlite-vec candidate retrieval, `query`, `like`, RRF, and candidate collapse,
- `storage`: SQLite connection/schema, transactions, repositories, FTS5 access, sqlite-vec access, and embedding-cache persistence.

Model2Vec/Potion loading and embedding support MAY be colocated under `resource/semantic-id` and `search` unless implementation size justifies a separate model module. A separate abstraction SHALL NOT be created merely to mirror a dependency's package structure.

Dependencies SHALL flow inward from `tools`/`adapter` to Resource domain operations and persistence helpers. `storage` SHALL NOT import public Tool modules, and Resource/search code SHALL NOT import generation-specific OpenCode implementations.

#### Scenario: OpenCode integration changes
- **WHEN** OpenCode changes a host API while Resource semantics remain unchanged
- **THEN** the primary project change is confined to `@t4lly/opencode-version-adapter` and the thin `adapter/opencode.ts` boundary
- **AND** authorization, Version, query, and persistence modules do not gain OpenCode-generation branches

### Requirement: Use the delegated TypeScript source layout

The initial implementation SHALL use the following compact responsibility-oriented layout, allowing a small helper file to be split out when a file approaches an independent responsibility:

```text
src/
├─ index.ts
├─ adapter/
│  └─ opencode.ts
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
│  └─ like.ts
├─ auth/
│  ├─ space.ts
│  └─ authorize.ts
├─ resource/
│  ├─ model.ts
│  ├─ classify.ts
│  ├─ version.ts
│  └─ semantic-id/
│     ├─ model2vec.ts
│     ├─ tags.ts
│     └─ ordinal.ts
├─ document/
│  └─ markdown.ts
├─ search/
│  ├─ literal.ts
│  ├─ json.ts
│  ├─ fragment.ts
│  ├─ lexical.ts
│  ├─ semantic.ts
│  ├─ query.ts
│  ├─ like.ts
│  └─ rank.ts
└─ storage/
   ├─ database.ts
   ├─ schema.ts
   ├─ repository.ts
   └─ vector.ts
```

`adapter/opencode.ts` SHALL be the only project module intended to know the normalized OpenCode adapter surface. It SHALL NOT contain Resource authorization policy.

`resource/version.ts` MAY coordinate direct Version reads and new-Version creation so that separate `apply.ts`, `diff.ts`, or `retrieval/` implementations are not created unless their project-owned logic becomes large enough to justify a split. The actual unified-diff algorithm remains delegated to `diff`.

`document/markdown.ts` SHALL adapt mdast output into project Section metadata rather than reimplementing a Markdown parser.

`storage/vector.ts` SHALL wrap sqlite-vec insertion/removal/KNN operations; TypeScript SHALL NOT become the primary full-scan vector database.

The layout SHALL NOT contain Rust crates, N-API bindings, a native helper subtree, a duplicate OpenCode topology registry, or a private copy of generation-specific OpenCode session code.

#### Scenario: A contributor locates OpenCode-specific code
- **WHEN** a contributor needs to adapt normalized OpenCode host context into project caller/topology types
- **THEN** the project-side code is located in `src/adapter/opencode.ts`
- **AND** core Resource/search modules remain independent of OpenCode generation details

#### Scenario: A contributor locates vector search code
- **WHEN** a contributor changes sqlite-vec KNN persistence/query behavior
- **THEN** the database-facing implementation is under `src/storage/vector.ts`
- **AND** public `query` and `like` semantics remain under `src/search/`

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

## Implementation planning guidance

With the agreed delegation boundaries, the expected v1 production implementation size is approximately **3,000-4,500 LOC**, excluding tests, OpenSpec, generated files, dependencies, and vendored model assets.

Typical project-owned implementation files should remain roughly **100-350 LOC**. Files approaching **600 LOC** should trigger a responsibility-split review rather than being treated as a hard runtime or compatibility requirement.

The LOC estimate assumes Markdown syntax handling, unified-diff mechanics, FTS5, sqlite-vec vector search, standard JSON/hash/time behavior, and OpenCode compatibility mechanics are not reimplemented locally.

The LOC figures are planning estimates only and SHALL NOT be used as behavioral acceptance criteria.
