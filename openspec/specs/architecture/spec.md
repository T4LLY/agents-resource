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

### Requirement: Keep OpenCode-specific behavior behind an adapter

Core Resource, version, parsing, retrieval, and ranking behavior SHALL NOT depend directly on OpenCode APIs.

An OpenCode adapter SHALL provide current Session identity, direct parent/child topology, lifecycle integration, and tool bindings to the core.

#### Scenario: Core retrieval is tested without OpenCode
- **WHEN** core Resource behavior is exercised with a test identity/topology adapter
- **THEN** Resource/version/parser/retrieval behavior can run without an OpenCode process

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
