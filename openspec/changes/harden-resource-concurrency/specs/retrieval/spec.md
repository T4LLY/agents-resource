## ADDED Requirements

### Requirement: Select the single-Resource query version within its retrieval snapshot

Single-Resource query SHALL select the current version and validate its authorized space within the same SQLite transaction that validates the semantic profile and retrieves candidates, including after escalation to a write transaction.

#### Scenario: Another connection commits a new version before retrieval begins
- **WHEN** a Resource changes after authorization but before the retrieval snapshot begins
- **THEN** the selected version and searchable candidates refer to the same snapshot
