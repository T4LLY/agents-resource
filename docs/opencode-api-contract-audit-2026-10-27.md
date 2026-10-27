# OpenCode API contract audit (Phase 0, 2026-10-27)

Scope: `@t4lly/opencode-version-adapter` 0.4.3, against OpenCode v1.18.30,
OpenCode v2.0.3 (source commit `d0a902815db91ffdbc1827acd80cc6a472984cdc`),
OpenCode v2.0.11, v2.0.12 and v2.1.4.

This is a **source-level API audit**, not an assertion that these hosts were run with
OVA. No implementation, public contract or OpenSpec requirement is changed here.

## Source-backed compatibility matrix

| Contract | v1.18.30 | v2.0.3 | v2.0.11 | v2.0.12 / v2.1.4 | OVA 0.4.3 status |
| --- | --- | --- | --- | --- | --- |
| Tool registration | `tool()` with Zod-shaped `args` | `tool.transform()` / `editor.add()` | Promise transform | Promise transform | Generation-specific adapters exist |
| Tool `input` | Zod scalar args | Effect Schema / Standard Schema V1 / JSON Schema | Check runtime against same contract before claiming compatibility | v2.1.4 retains the three-way union | Zod 4 `z.object(args)` is a valid Standard Schema **type**, but runtime conversion still needs an integration check |
| Tool input validation | V1's native tool contract | Standard Schema `~standard.validate()` supported | As above | v2.1.4 likewise validates Standard Schema | Mock `safeParse` tests alone do not prove real host execution |
| Model-facing schema | Native V1 handling | Standard Schema is converted to JSON Schema | Check deployed host | v2.1.4 likewise converts | **Unverified cross-package Zod identity** (see risk below) |
| Tool execution cancellation | V1 `abort` | No Promise `signal` in ToolContext | No Promise `signal` | `signal: AbortSignal` | OVA passes the same signal to normalized `abort` when present; omits otherwise |
| Tool registration cleanup | V1 tool lifecycle | `Registration.dispose()` | Promise registration | Promise registration | V2 dispose handle forwarded |
| Tool namespace | Not a V1 shared contract | `ToolEditor.namespace` supported | Supported | Supported | V2 supports it but OVA does not expose it; feature gap, not required for Phase 2 |
| Session identity | Session API | `id`, optional `parentID` | Session API | Session API | V2 normalizes `id`/`parentID` |
| Session directory | V1 exposes separate `directory`, `worktree` in ToolContext | `location.directory` in Session Info | Session location | Session location | V2 maps location directory; this is **not** evidence of a Worktree root |

The v2.0.3 snapshot is verified by `packages/plugin/package.json` reporting `2.0.3` at the pinned commit.
The v2.1.4 source is a **comparison target**, not a claim about every v2 release.

## Important finding: JSON Schema is not a required v2 input representation

`packages/schema/src/tool.ts` defines the v2 `Tool.ValueSchema` union as:

```ts
Schema.Codec<A, any> | StandardSchemaV1<any, A> | JsonSchema.JsonSchema
```

The union exists both in the pinned v2.0.3 source and in v2.1.4.
The runtime's `validateInput()` checks for Standard Schema first and invokes
`schema["~standard"].validate(value)`. Accordingly, OVA's Zod 4 object is *not*
incompatible merely because it is not a raw JSON Schema object. The earlier
claim that every current v2 Promise `ToolInfo.input` must be raw JSON Schema
is false. A conversion to raw JSON Schema must not be made solely on that basis.

## Unresolved runtime risk: Standard Schema to JSON Schema conversion

The v2 tool runtime separately requires model-facing JSON Schema. For Standard
Schema inputs, both examined v2 runtimes use this branch order:

1. If `schema["~standard"].jsonSchema` is supplied, use it.
2. Otherwise, if `schema instanceof $ZodType`, use Zod's `toJSONSchema()`.
3. Otherwise, throw an error because the schema vendor cannot be converted.

OVA's `package-lock.json` pins Zod `4.1.8`, which supports Standard Schema V1,
but predates Zod 4.2's Standard JSON Schema support. Thus branch (1) cannot be
assumed for OVA's pinned Zod instance. Branch (2) relies on JavaScript class
identity across the Zod imported by the host and the Zod imported by OVA.
Two independently installed/module-loaded Zod copies may fail `instanceof`
even when they have compatible APIs. **This is a risk, not a confirmed failure.**

A host-level registration, model-schema listing and valid/invalid invocation
smoke test is needed under actual host dependency resolution before saying OVA
0.4.3 works end-to-end on any target v2 runtime. The mock editor currently used
in `tests/v2/custom-tool-registration.test.ts` is insufficient for this issue.

## OVA mapping observations

- `src/adapters/v1/capabilities/custom-tool-registration.ts` maps common scalar
  arguments to V1 Zod tool arguments without changing the V1 host contract.
- `src/adapters/v2/capabilities/custom-tool-registration.ts` builds a Zod object,
  passes it to `editor.add`, and takes ownership of the `dispose` handle.
- The same V2 adapter maps `context.signal` to `abort` without wrapping it.
- `src/adapters/v2/capabilities/session-inspection.ts` reads Session
  `location.directory` and `location.workspaceID`; it does not claim either is a
  Worktree root.
- OVA's `V2ToolInfo` is a local structural type, not a compile-time test against
  the installed host's `@opencode/plugin` types.
- Namespace forwarding remains a separately proposed feature, not a prerequisite
  for establishing the input-schema contract.

## Phase 1 correction / Phase 2 gates

**Hold the existing `docs-Specify-V2-custom-tool-schema-compatibility.patch`**
until its premise is corrected. In particular, replace the assertion of a
JSON-Schema-only current v2 host with the verified `Tool.ValueSchema` union.
Do not prescribe Zod-to-JSON-Schema conversion or automatic host-version
switching without observing the actual deployment failure mode.

Before Phase 2:

1. Record the actual Zod installation/resolution of the target OpenCode 2 host.
2. Test V2 tool registration, model-facing schema materialization, successful
   invocation, invalid-input rejection and registration disposal *in the host*.
3. Verify v1.18.30 registration and execution regression; check v2.0.3 no-signal
   behavior and v2.0.12+ same-signal forwarding.
4. If the schema conversion problem is reproduced, determine the smallest
   compatible fix; preserve descriptions, numeric/length constraints and
   required/optional fields, with no invented compatibility fallback.
5. Update and validate Phase 1 OpenSpec against this verified contract before
   changing runtime code. Runtime smoke checks remain a release gate.

## Primary sources

- V1 tool helper: https://github.com/anomalyco/opencode/blob/v1.18.30/packages/plugin/src/tool.ts
- V2.0.3 version: https://github.com/anomalyco/opencode/blob/d0a902815db91ffdbc1827acd80cc6a472984cdc/packages/plugin/package.json
- V2.0.3 tool schema: https://github.com/anomalyco/opencode/blob/d0a902815db91ffdbc1827acd80cc6a472984cdc/packages/schema/src/tool.ts
- V2.0.3 Promise Tool: https://github.com/anomalyco/opencode/blob/d0a902815db91ffdbc1827acd80cc6a472984cdc/packages/plugin/src/promise/tool.ts
- V2.0.3 Tool runtime: https://github.com/anomalyco/opencode/blob/d0a902815db91ffdbc1827acd80cc6a472984cdc/packages/core/src/tool/runtime.ts
- V2.0.3 Session: https://github.com/anomalyco/opencode/blob/d0a902815db91ffdbc1827acd80cc6a472984cdc/packages/schema/src/session.ts
- V2.0.11 Promise Tool: https://github.com/anomalyco/opencode/blob/v2.0.11/packages/plugin/src/promise/tool.ts
- V2.0.12 Promise Tool: https://github.com/anomalyco/opencode/blob/v2.0.12/packages/plugin/src/promise/tool.ts
- V2.1.4 schema: https://github.com/anomalyco/opencode/blob/v2.1.4/packages/schema/src/tool.ts
- V2.1.4 Tool runtime: https://github.com/anomalyco/opencode/blob/v2.1.4/packages/core/src/tool/runtime.ts
- V2.1.4 Promise Tool: https://github.com/anomalyco/opencode/blob/v2.1.4/packages/plugin/src/promise/tool.ts
- Standard JSON Schema implementers: https://standardschema.dev/json-schema
