## MODIFIED Requirements

### Requirement: Custom-tool registration is generation adapted without consumer policy

The adapter MAY expose generation-independent custom-tool registration when the host generation provides equivalent registration and execution-context semantics. The shared contract MUST contain only tool description, a generation-independent argument schema, normalized execution context, permission/metadata channels, and result shape. Consumer authorization, workspace orchestration, command semantics, and backend policy MUST remain outside the adapter.

The initial schema contract covers scalar `string`, `number`, and `boolean` arguments, optionality, descriptions, and scalar validation bounds that map directly to the verified host schema system. Richer structural schemas remain outside the contract until their cross-generation mapping is specified.

A V2 host-facing tool input MUST use a schema representation accepted by the
specific supported host for input validation **and** model-facing schema
materialization. The verified OpenCode V2.0.3 and V2.1.4 `Tool.ValueSchema`
contracts admit Effect Schema, Standard Schema V1 and JSON Schema; they MUST
NOT be treated as requiring raw JSON Schema solely because of Promise Tool
examples. The adapter MUST preserve shared scalar types, descriptions,
required/optional fields, string and numeric bounds, and integer constraints.
A structural typing match or acceptance by a mocked editor MUST NOT count as
proof of end-to-end host compatibility. Tool names and consumer policy MUST
remain unchanged by schema adaptation.

#### Scenario: OpenCode v1 custom tool is registered

- **WHEN** `custom-tool-registration` is required on OpenCode v1.18.30
- **THEN** each shared scalar argument is mapped to the native Zod tool schema
- **AND** execution receives normalized Session/message/agent/path/abort context plus host permission and metadata channels
- **AND** consumer tool policy remains consumer-owned

#### Scenario: OpenCode v2 custom tool is registered

- **WHEN** `custom-tool-registration` is required on OpenCode v2.0.3
- **THEN** each shared scalar argument is mapped into the v2 Tool input schema used by `tool.transform()`
- **AND** the transform registers each tool through `ToolEditor.add()` and returns its native disposable registration to adapter lifecycle ownership
- **AND** execution receives normalized Session/message/agent identity
- **AND** v1-only permission, path, and synchronous metadata-mutation channels remain absent rather than being fabricated
- **AND** the host provides no cancellation signal at this pinned version, so the adapter does not fabricate `abort`
- **AND** string/text, metadata, and file attachment result content are mapped to the v2 Tool result shape

#### Scenario: OpenCode v2 custom Tool supplies a cancellation signal

- **WHEN** a v2 Promise Tool invocation supplies `context.signal` (introduced in the v2.0.12 bridge)
- **THEN** the adapter forwards that exact host `AbortSignal` as the normalized `abort` field
- **AND** the consumer can observe its subsequent aborted state during an in-flight invocation
- **AND** the adapter does not create a synthetic signal or claim to forcibly terminate arbitrary consumer promises
- **AND** when the host omits the signal (including v2.0.3), the normalized `abort` field remains absent

#### Scenario: Custom-tool registration is unsupported

- **WHEN** `custom-tool-registration` is required on a generation whose tool registration and execution-context mapping have not both been verified
- **THEN** capability preflight fails closed before binding construction

#### Scenario: V2 Standard Schema input is supported by the host

- **WHEN** the adapter provides a Standard Schema V1 object (including a Zod 4 object) as V2 `ToolInfo.input`
- **THEN** the supported host accepts the input representation for validation
- **AND** model-facing JSON Schema is successfully produced through that host's actual conversion path
- **AND** valid and invalid tool calls respect the shared required/optional, scalar type, description, length, numeric range and integer constraints
- **AND** a locally mocked `safeParse()` or a TypeScript type match alone is insufficient to claim this scenario passes

#### Scenario: V2 tool input schema is represented as JSON Schema

- **WHEN** a verified compatible V2 host/tool mapping uses JSON Schema instead of Standard Schema V1
- **THEN** all shared scalar type, description, required/optional, length, numeric range and integer constraints are retained
- **AND** that representation is not selected merely because the host is a newer V2 minor release
- **AND** registration, execution context, results and disposal retain their previously specified semantics

#### Scenario: V2 schema conversion is incompatible or not established

- **WHEN** required custom-tool registration is known not to preserve its shared input contract on the selected host
- **THEN** the adapter MUST fail closed without silently substituting a different format or omitting constraints
- **AND** it MUST NOT claim successful host compatibility on the basis of editor registration alone
- **AND** any failure that can be discovered only at host schema materialization or invocation MUST remain visible rather than being reported as success
- **AND** the consumer MUST NOT be required to choose an OpenCode-specific schema representation
