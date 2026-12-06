## ADDED Requirements

### Requirement: Compare semantic candidates using unit-length retrieval vectors

The semantic retrieval boundary SHALL L2-normalize finite nonzero model embeddings before conversion to Float32 for both index storage and query vectors. Zero embeddings SHALL remain zero and SHALL NOT contribute semantic ranks. Non-finite model output SHALL fail. The embedding profile SHALL identify this retrieval representation independently of the model encoder fingerprint; incompatible persisted vectors SHALL be refreshed using the existing authorized atomic refresh contract. This representation SHALL NOT change semantic Resource id generation.

#### Scenario: Embedding magnitude differs between related Resources
- **WHEN** two nonzero embeddings point in the same direction but have different magnitudes
- **THEN** their similarity is approximately one within Float32 precision
- **AND** ranking is not biased by their original magnitudes

#### Scenario: A legacy embedding representation exists
- **WHEN** a query uses the unit-length representation with current index units using an older profile
- **THEN** those units refresh before ranking in the authorized scope
- **AND** their Resource identities, Sections and lexical membership remain unchanged

### Requirement: Avoid semantic ID vocabulary initialization for retrieval-only operations

Production model-dependent operations SHALL NOT materialize the normalized semantic-ID vocabulary until actual semantic ID generation requires it. The loaded encoder MAY be shared between retrieval and semantic ID generation without changing the semantic ID algorithm.

#### Scenario: A fresh process performs a query before creating a Resource
- **WHEN** the process loads the production model for ranked retrieval
- **THEN** it does not allocate the normalized semantic-ID vocabulary
- **AND** a later semantic ID generation initializes the vocabulary on demand
