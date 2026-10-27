## ADDED Requirements

### Requirement: Use a native namespace for the assembled V2 Resource Tool surface

The assembled Resource plugin SHALL register its eleven public Tools with the
OpenCode V2 native namespace `resource`, exposing effective names
`resource_store`, `resource_apply`, `resource_diff`, `resource_get`,
`resource_info`, `resource_sections`, `resource_slice`, `resource_lines`,
`resource_search`, `resource_query`, and `resource_like`. The V2 tools SHALL
remain directly model-visible (`codemode: false`).

On OpenCode V1 the assembled Resource plugin SHALL preserve the eleven existing
unprefixed Tool names. Namespace selection SHALL NOT change Tool schemas,
results, Session-based authorization, workspace-local database selection, or
setup-scoped cleanup. A V2 host that cannot register the requested native
namespace SHALL fail closed rather than silently registering unprefixed tools.

The low-level Resource OpenCode adapter SHALL keep namespace configuration
optional so existing consumers that omit it retain their former registration
names on both generations.

#### Scenario: One assembled Resource plugin runs on V1 and V2
- **WHEN** the assembled Resource plugin is loaded on OpenCode V1
- **THEN** its Tools are registered as `store`, `get`, `search`, and the other original unprefixed names
- **AND** their Tool arguments and results remain unchanged
- **WHEN** the same plugin is loaded on OpenCode V2 with namespace support
- **THEN** its Tools are registered as `resource_store`, `resource_get`, `resource_search`, and the other `resource_`-prefixed names
- **AND** the Tools are directly callable without Code Mode

#### Scenario: V2 cannot provide the native namespace
- **WHEN** an assembled Resource plugin initializes on a V2 host without native namespace support
- **THEN** setup fails rather than exposing the Tool surface under unexpected names
