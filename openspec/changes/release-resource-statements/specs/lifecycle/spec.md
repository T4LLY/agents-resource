## ADDED Requirements

### Requirement: Release Resource SQL statements deterministically

Resource-owned prepared SQL statements SHALL be finalized on success and failure before leaving their synchronous execution scope. Statement disposal SHALL NOT depend on garbage collection or an unbounded query cache. A Resource database SHALL be releasable after all Resource operations have completed.

#### Scenario: More distinct SQL statements than the Bun cache can retain
- **WHEN** a file-backed Resource database executes more than 20 distinct SQL statements and all operations finish
- **THEN** strict database close succeeds and the database directory can be removed without retry or forced garbage collection

#### Scenario: SQL execution throws
- **WHEN** a scoped prepared statement throws during execution
- **THEN** its statement is still finalized before control leaves the scope
