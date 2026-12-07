## ADDED Requirements

### Requirement: Provide a production OpenCode server plugin entrypoint

The package SHALL expose a dual-generation default server plugin using OVA for shared setup and Session inspection and native V2 Tool registration at the package root and `./server` with the Resource Tool surface selected by the configurable exposure contract. Package import and registration SHALL NOT download model data or open a workspace database. Model-dependent Tools SHALL initialize the production model on demand. Concurrent initialization in one process SHALL share a pending load, and failed initialization SHALL permit a subsequent attempt. Model-independent retrieval SHALL remain available without model initialization.

#### Scenario: OpenCode registers an uncached plugin
- **WHEN** OpenCode loads the package without cached Potion artifacts
- **THEN** the plugin exposes only the selected Resource Tool registration without downloading the model
- **AND** workspace-local databases remain unopened until a Resource operation requires access; Help in either mode does not open them

#### Scenario: Concurrent model-dependent invocations
- **WHEN** concurrent Tools require the production model for the first time
- **THEN** they share one in-process initialization attempt
- **AND** a failed attempt does not prevent a later retry

### Requirement: Compose production retrieval and model defaults

The production runtime SHALL use the pinned Potion model snapshot with full-input tokenization and a user-local shared cache. Incomplete downloads SHALL NOT be published as complete cache entries. Production token counts SHALL count the Potion tokenizer's IDs without added special tokens or padding. Production RRF SHALL use rank constant 60. Embedding behavior changes SHALL be reflected in the existing embedding profile fingerprint.

#### Scenario: Store and query a Resource using the production runtime
- **WHEN** the first model-dependent Resource Tool runs
- **THEN** the runtime loads a cached pinned model or obtains its artifacts before execution
- **AND** Resource token counts and RRF use the production defaults
