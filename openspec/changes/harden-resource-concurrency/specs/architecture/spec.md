## ADDED Requirements

### Requirement: Preserve authorization across asynchronous input and current-version selection

After asynchronous authorization, Resource body and metadata reads SHALL select the current Resource identity and requested version within one SQLite snapshot. The selected Resource SHALL still belong to the authorized space. Explicit historical version selection SHALL remain unchanged. Apply SHALL revalidate the authorized space after asynchronous diff input resolution and before preparing a write.

#### Scenario: Apply overlaps current-version authorization
- **WHEN** another apply commits while a Resource read waits for Session inspection
- **THEN** the read selects the version current in its post-authorization snapshot
- **AND** explicitly requested historical versions remain readable

#### Scenario: An edge is revoked during apply input resolution
- **WHEN** the caller's direct edge is no longer accessible after resolving the diff
- **THEN** apply fails without committing a new version
