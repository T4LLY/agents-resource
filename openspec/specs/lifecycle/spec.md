# Resource Lifecycle Specification

## Purpose

Define Resource lifetime and root-Session-based reclamation without TTLs or continuous Session monitoring.

## Requirements

### Requirement: Bind Resource lifetime to its root OpenCode Session

A Resource SHALL live as long as its owning root OpenCode Session exists, irrespective of elapsed time. The system SHALL NOT apply a TTL, expiration timestamp, or time-based deletion policy to Resources.

When a Resource is created, the system SHALL resolve its root by following the owning Session's normalized `parentID` chain to the Session without a parent. For a `self` space, the owner is that self Session; for a direct parent/child edge space, both participants SHALL resolve to the same root. The system SHALL persist the resulting `root_session_id` on the Resource. This ownership SHALL remain unchanged across immutable versions and `apply` operations. If the root cannot be resolved, store SHALL fail without persisting a Resource.

Root ownership SHALL NOT widen the existing `self`, `parent`, or `child` authorization rules. A shared root does not grant sibling or unrelated Resource access.

#### Scenario: A child stores a Resource
- **WHEN** a child Session stores a Resource in `self` or in its direct parent edge
- **THEN** the Resource records the ultimate root Session id, not merely the child id
- **AND** later versions preserve that ownership
- **AND** no TTL or expiration timestamp is stored

#### Scenario: Root resolution fails on store
- **WHEN** the owning Session's root cannot be established through normalized Session inspection
- **THEN** no Resource or initial version is committed

### Requirement: Reclaim absent-root Resources once on first workspace database access

On the first opening of a workspace-local Resource database by a live plugin setup, the system SHALL run root-existence cleanup once for that database before any Resource Tool operation reads or writes it. Workspaces that are not accessed SHALL NOT be opened solely for cleanup. No subsequent Tool operation against that already-initialized database SHALL repeat the cleanup.

Cleanup SHALL read the distinct `root_session_id` values belonging to stored Resources and inspect each root at most once through the normalized OpenCode Session inspection boundary. Only confirmed Session-not-found for the exact root id SHALL authorize deletion of Resources owned by that root. Inspection failures that do not establish absence, including transport failures and timeouts, SHALL NOT authorize deletion.

When a root is confirmed absent, the cleanup SHALL atomically remove all Resources owned by that root, their historical versions, Sections, and Resource-specific FTS and semantic vector index entries. It SHALL preserve Resources belonging to other roots. Committed semantic-id allocation rows SHALL remain retained and SHALL NOT be reassigned to new Resources.

No Session deletion-event listener, periodic check, background polling, or per-Tool root-existence check SHALL be installed. A root deleted after cleanup completes SHALL be considered at the next workspace database initialization rather than deleted immediately.

The new database layout SHALL be implemented directly. Previous Resource database formats do not require migration, compatibility checks, or automatic replacement handling.

#### Scenario: Root Session was deleted before initial database use
- **WHEN** a workspace is first opened and one persisted root Session is confirmed missing
- **THEN** that root's Resources, versions, Sections, and search index entries are deleted
- **AND** other roots' Resource data and the semantic-id allocation history are preserved

#### Scenario: A root inspection has a transient failure
- **WHEN** the inspector cannot determine whether one root exists due to a non-not-found error
- **THEN** no Resource belonging to that root is deleted on the basis of that failure

#### Scenario: Root is deleted while plugin remains active
- **WHEN** the root Session is deleted after the workspace database has already completed its one-time cleanup
- **THEN** the system does not immediately delete the corresponding Resources
- **AND** it does not re-run cleanup on each Tool invocation
- **AND** it checks those Resources on the next database initialization

#### Scenario: More than one workspace is in use
- **WHEN** a plugin setup accesses separate workspace A and workspace B Resource databases
- **THEN** each database has its own initial cleanup exactly once
- **AND** the cleanup of A never deletes B's Resources
