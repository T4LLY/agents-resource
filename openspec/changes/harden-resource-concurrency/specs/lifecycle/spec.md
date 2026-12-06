## ADDED Requirements

### Requirement: Bound startup reclamation to observed Resource identities

Initial cleanup SHALL capture the Resource identities to inspect before awaiting Session inspection. Confirmed absence SHALL authorize deletion of the captured Resources still owned by that root. A Resource allocated after the capture SHALL NOT be deleted by that cleanup solely on the basis of the earlier root observation. Such Resources remain subject to normal cleanup at the next initialization.

#### Scenario: A root Session id is reused during startup reclamation
- **WHEN** another live setup allocates a Resource after the initial cleanup snapshot under a reused Session id
- **THEN** that new Resource and its indexes are preserved
- **AND** confirmed absent captured Resources are reclaimed atomically
