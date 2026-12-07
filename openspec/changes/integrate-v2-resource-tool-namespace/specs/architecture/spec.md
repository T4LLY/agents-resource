## MODIFIED Requirements

### Requirement: Keep OpenCode-specific behavior behind opencode-version-adapter

Core Resource, version, parsing, retrieval, and ranking behavior SHALL NOT depend directly on generation-specific OpenCode APIs.

The OpenCode adapter layer SHALL use `@t4lly/opencode-version-adapter` for shared setup and normalized Session inspection. OpenCode version/generation differences SHALL be confined to OVA and the project `adapter` modules rather than branching inside Resource core modules. Native V2 Tool registration SHALL use the official SDK through OVA Native Context.

The adapter SHALL provide the normalized values needed by Resource operations, including the current Session identity and Session inspection sufficient to prove direct parent/child relationships. Resource authorization SHALL prefer point lookup of a known Session id and its `parentID`; it SHALL NOT require host-wide direct-child enumeration when the same edge can be proven by inspection. Session inspection SHALL retain the existing normalized OVA contract during this migration. Native V2 Tool registration SHALL use the public SDK rather than private OpenCode internals.

Project core modules SHALL depend on project-owned caller/topology types populated by the project adapter using OVA or the native host invocation context; they SHALL NOT import OpenCode generation-specific session implementations directly.

#### Scenario: Core retrieval is tested without OpenCode
- **WHEN** core Resource behavior is exercised with a test identity/topology adapter
- **THEN** Resource/version/parser/retrieval behavior can run without an OpenCode process

#### Scenario: OpenCode changes its Session API
- **WHEN** a supported OpenCode generation changes the concrete API used to inspect Session identity or `parentID`
- **THEN** the compatibility change is handled by `@t4lly/opencode-version-adapter`
- **AND** Resource authorization and search modules do not add generation-specific branches

### Requirement: Delegate OpenCode host mechanics through opencode-version-adapter

The project SHALL use `@t4lly/opencode-version-adapter` for shared lifecycle and Session inspection, and for V1 Tool registration. V2 Tool registration SHALL use the original host Context via the public V2 SDK; OVA SHALL NOT translate V2 Tool schemas or results.

The project adapter layer SHALL provide normalized project-owned values for:

- current Tool invocation identity and context,
- Session inspection reads sufficient to prove direct parent/child edges,
- Tool registration and invocation context,
- plugin lifecycle integration,
- host cancellation through the invocation `AbortSignal` when the host supplies one, and
- host-provided directory/worktree context when an operation needs it.

The project SHALL keep the normalized OVA `session-inspection` capability and V1 Tool registration. V2 registration SHALL use the native Tool transform with official SDK types. Public Tool schemas remain owned by this project; host execution mechanics are delegated to OpenCode.

Generic Tool-output safety such as host-level output truncation SHALL remain an OpenCode responsibility. The Resource project SHALL NOT add a second generic truncation framework merely to duplicate host behavior; Resource-specific `slice` and `lines` remain part of the public Resource contract.

Domain validation, scope authorization, Resource semantics, and output shapes remain project responsibilities even when OpenCode performs schema validation and Tool execution.

#### Scenario: Tool registration changes between OpenCode generations
- **WHEN** supported OpenCode generations expose different concrete Tool registration APIs
- **THEN** the project adapter layer selects the V1 OVA registration or V2 native registration without changing domain semantics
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

### Requirement: Separate adapter, domain, search, model, and persistence responsibilities

The TypeScript implementation SHALL keep these responsibilities distinct:

- `adapter`: the single project-side OpenCode boundary, implemented using OVA for shared setup, Session inspection and V1 registration, and the official V2 SDK for native V2 Tool registration,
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
- **THEN** the primary project change is confined to `@t4lly/opencode-version-adapter` and the project `adapter` boundary
- **AND** authorization, Version, query, and persistence modules do not gain OpenCode-generation branches

### Requirement: Use the delegated TypeScript source layout

The initial implementation SHALL use the following compact responsibility-oriented layout, allowing a small helper file to be split out when a file approaches an independent responsibility:

```text
src/
├─ index.ts
├─ adapter/
│  ├─ opencode.ts
│  └─ opencode-v2-tools.ts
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

`adapter/opencode.ts` SHALL own the normalized OVA setup and Session boundary. `adapter/opencode-v2-tools.ts` SHALL own native V2 registration through the official SDK. Neither SHALL contain Resource authorization policy; native OpenCode API imports SHALL remain in the adapter layer.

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
