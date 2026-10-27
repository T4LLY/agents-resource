# Align V2 custom-tool schema with verified host contracts

## Why

`agents-resource` uses OVA's `custom-tool-registration`. OVA 0.4.3 registers
`z.object(args)` as the V2 tool input. The previous Phase 1 proposal assumed
that the current V2 Promise Tool API requires raw JSON Schema; the Phase 0
source audit disproved that assumption for the pinned V2.0.3 and V2.1.4
releases. Both accept Effect Schema, Standard Schema V1, or JSON Schema as
tool input types.

Accepting a Zod object as a Standard Schema at the type/validation layer does
not establish end-to-end compatibility: the host also materializes the
model-facing JSON Schema, and this step can depend on the resolved Zod module.
The package's mocked registration tests do not exercise that conversion.

## What Changes

- Specify the V2 schema compatibility contract in terms of the host-verified
  `Tool.ValueSchema` union, not a JSON-Schema-only API.
- Distinguish host type acceptance, input validation, model-facing schema
  materialization, invocation, and registration disposal as separate evidence.
- Preserve shared scalar argument semantics and V1 mapping. Require safe
  failures rather than silent fallback where equivalence is not established.
- Make real-host verification the gate for claiming compatibility and for
  deciding whether a Phase 2 runtime fix is necessary at all.

## Capabilities

### Modified Capabilities

- `version-adaptation`: clarify the existing custom-tool registration
  capability's observable schema-compatibility guarantee.

## Impact

- Phase 1 changes OpenSpec only; runtime code, public types, tests,
  dependencies, exposed tool names, and package version remain unchanged.
- Namespace support and `agents-resource` Worktree policy are out of scope.
- This change supersedes the earlier, unapplied Phase 1 patch
  `docs-Specify-V2-custom-tool-schema-compatibility.patch`.
