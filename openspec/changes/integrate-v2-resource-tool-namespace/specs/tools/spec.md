## ADDED Requirements

### Requirement: Select one Resource exposure mode at setup

The assembled plugin SHALL select its Tool exposure using the boolean setting
`codemode`. An omitted setting or `false` SHALL select Direct Mode. `true`
SHALL select Code Mode only on V2. Invalid non-boolean values and Code Mode
on V1 SHALL fail setup with a clear error. The selected mode SHALL remain fixed
for the lifetime of that setup; changing it requires plugin reload or host
restart. Neither mode SHALL expose compatibility aliases or the other mode's
Tool surface. Existing low-level adapter consumers SHALL retain their previous
behavior unless they explicitly select new registration options.

#### Scenario: Default and explicit Direct Mode
- **WHEN** V1 or V2 sets up the plugin with `codemode` absent or false
- **THEN** precisely one Resource Tool named `resource` is directly model-visible
- **AND** the legacy eleven direct Tools and Code Mode Resource methods are not registered

#### Scenario: Explicit V2 Code Mode
- **WHEN** V2 sets up the plugin with `codemode: true`
- **THEN** the native `resource` namespace contains `store`, `apply`, `diff`, `get`, `info`, `sections`, `slice`, `lines`, `search`, `query`, `like`, and `help`, with Code Mode enabled
- **AND** those methods are discoverable through the host Code Mode catalog rather than the direct model Tool list
- **AND** no direct `resource` Tool or unnamespaced Help Tool is registered

#### Scenario: Unsupported or invalid mode
- **WHEN** a configuration value is not boolean, V1 requests Code Mode, or the required host registration capability cannot be provided
- **THEN** setup fails explicitly without silently switching modes or publishing a partial Resource Tool surface

#### Scenario: Change mode without changing stored data
- **WHEN** an existing installation reloads with the other supported mode
- **THEN** its Resource ids, immutable versions, indexes, scopes and workspace database selection remain unchanged
- **AND** only the selected exposure is registered for the new setup

### Requirement: Use a flat Direct Mode operation contract

Direct Mode SHALL expose the scalar `action` selector with values `get`,
`info`, `like`, `lines`, `query`, `search`, `sections`, `slice`, `store`,
`apply`, `diff`, and `help`. Arguments SHALL be flat fields, using the existing
operation-specific names and types, not a nested `args` object or encoded JSON.
`topic` SHALL be reserved for Help. The union of the existing scalar argument
fields SHALL be optional in the shared public schema; operation-level validation
SHALL enforce required fields, types, ranges, scope restrictions, mutually
exclusive fields and conditional requirements. The host schema or dispatcher
SHALL reject unknown fields and fields not belonging to the selected operation;
unknown input SHALL NOT be silently stripped before validation. No implicit
conversion, default write action or ignored extraneous argument is permitted.
An omitted action SHALL select general Help only for an empty argument object.

#### Scenario: Direct Resource retrieval
- **WHEN** `resource` receives `{"action":"get","id":"agent-resource:example-markdown-notes000","section":2}`
- **THEN** it delegates to the existing get operation with those arguments
- **AND** returns the same raw content as that operation

#### Scenario: Invalid Direct Mode call
- **WHEN** an action is unknown, a required argument is absent, a value violates its operation contract, or an unrelated or unknown field is supplied
- **THEN** the call fails with an actionable argument error and a Help hint
- **AND** it performs no Resource mutation
- **AND** purely input-dependent validation occurs before workspace startup, model loading or operation execution

### Requirement: Provide progressive Help without Resource I/O

The direct Tool description SHALL briefly explain the Resource purpose and how
to discover actions using Help. `resource({})` and `resource({"action":"help"})`
SHALL return concise plain-text general Help listing every operation and a
short description, plus the common topic names and short summaries. `resource({"action":"help","topic":"get"})`, or another
valid action topic, SHALL return plain-text detailed Help for that action,
including required and optional arguments, conditional rules, return format
and multiple illustrative examples plus references to relevant common topics.
Both modes SHALL provide the common topics `scope`, `coordinates`, `retrieval`,
`json_path`, `versions`, and `errors` for shared concepts. The `help` topic SHALL
list all valid action and common topic names. Unknown topics SHALL return an
error with the valid topic list. Help SHALL be English plain text.
Only `action` and `topic` are permitted in an explicit Direct Mode Help request.
Omission of `action` with other fields SHALL be rejected. In Code Mode the
namespaced `resource.help` method SHALL accept only an optional string `topic`;
`{}` SHALL select general Help. Both modes SHALL share topic validation and
rendering. Code Mode examples and Help references SHALL use catalog method
names with operation-specific argument objects, not Direct Mode action selectors.
Help SHALL NOT inspect a Session, resolve workspace state, open SQLite, reclaim
roots, initialize the model, read Resource content, or invoke any domain
operation. Direct Mode argument errors and Code Mode Help validation errors
SHALL include a concise Help reference rather than the full manual. Code Mode
retains native error transport; invalid Help topics SHALL list the valid topics.

#### Scenario: Discover operations without an initialized workspace
- **WHEN** a caller requests general or detailed Help before any Resource access
- **THEN** it receives the requested documentation as plain text
- **AND** no Session inspection, database initialization, cleanup or model loading occurs

#### Scenario: Discover a common concept
- **WHEN** a caller requests `resource({"action":"help","topic":"scope"})` or another listed common topic
- **THEN** it receives the relevant explanation without Resource I/O
- **AND** operation Help references applicable common topics without duplicating the full manual

#### Scenario: Discover Help in Code Mode
- **WHEN** the caller invokes `resource.help` with `{}` or a valid `topic` through the host catalog
- **THEN** it receives the same general, action or common-topic information as Direct Mode, with Code Mode call examples
- **AND** Help requires no Session inspection, database initialization, cleanup, model loading or domain handler execution
- **AND** every domain method has a concise reference to its Help topic and relevant common topics

#### Scenario: Invalid Help request
- **WHEN** the topic is unknown or unrelated fields accompany a Help request
- **THEN** the caller receives an argument error and guidance without Resource I/O

### Requirement: Share operation definitions and preserve Resource semantics

Both modes SHALL derive operation argument metadata, descriptions, conditional
validation and handler delegation from one action registry. Help in both modes
SHALL use the same definitions, including operation return formats and examples;
its metadata SHALL NOT be an independently maintained copy of the schema.
Every operation Help example SHALL pass the shared input validator. Detailed
Help notes, common topics and examples SHALL NOT be included in the Code Mode
catalog or the initial Direct Mode schema. Code Mode SHALL retain concise
operation descriptions, validation rules and return formats.
Existing domain handlers SHALL retain their independent responsibilities.
Code Mode SHALL preserve the existing operation-specific input contracts and
use the host's native catalog for discovery. Each mode SHALL preserve the
existing raw text or JSON result contract, including the existing serialization
inside the Code Mode host result boundary, and SHALL NOT introduce an implicit
batch operation, alter ranking, or change the Resource persistence format.
Both modes SHALL retain current Session/edge authorization, cancellation and
setup-scoped cleanup. Direct Mode exposes one host permission target rather
than twelve Code Mode method targets (eleven domain methods and Help); this limitation SHALL be documented.
No new Resource permission system or implied authorization bypass is introduced.

#### Scenario: Equivalent operations through either exposure
- **WHEN** the same authorized caller invokes an equivalent operation with equivalent input in the two supported modes
- **THEN** Resource effects and operation results are equivalent
- **AND** unauthorized callers are rejected by the existing authorization boundary in either mode

#### Scenario: Disposed plugin
- **WHEN** either setup is disposed while Resource work is active
- **THEN** admitted operations and database cleanup follow the existing lifecycle contract
- **AND** stale registrations cannot start new Resource work

### Requirement: Preserve V2 Code Mode result strings through native registration

V2 Tool registration SHALL use the original host Context obtained through
OVA Native Context and the official V2 SDK contract. It SHALL NOT register
the same tools through OVA custom-tool registration. V1 Tool registration
and existing OVA Session inspection and setup/lifecycle SHALL remain in use.
The V2 Direct Mode content-only result contract SHALL remain unchanged.
Every V2 Code Mode method SHALL declare a string output schema and supply
its exact Resource result string as both machine output and model content,
including empty strings, whitespace, Unicode and serialized JSON. No implicit
JSON parsing or structured-object conversion SHALL be introduced.

#### Scenario: Empty retrieval through Code Mode
- **WHEN** an authorized Code Mode caller reads beyond the end with `lines` or `slice`
- **THEN** the native executor returns an empty string in its declared output and content
- **AND** the real host Code Mode variable receives an empty string rather than null

#### Scenario: Native registration failure or disposal
- **WHEN** native registration fails after shared setup, or the plugin is disposed
- **THEN** Resource cleanup is attempted once and available registration handles are disposed
- **AND** captured executors cannot admit new Resource work after disposal
