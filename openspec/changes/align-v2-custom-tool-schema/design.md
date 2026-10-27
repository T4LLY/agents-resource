# Design: verified V2 tool input contract

## Evidence and conclusions

| Source | Verified contract | Consequence for OVA |
| --- | --- | --- |
| OpenCode V1.18.30 `packages/plugin/src/tool.ts` | V1 tool definitions use Zod-shaped scalar `args` | Preserve existing V1 mapping. |
| OpenCode V2.0.3 `packages/schema/src/tool.ts` and `packages/core/src/tool/runtime.ts` | `Tool.ValueSchema` accepts Effect Schema, Standard Schema V1, and JSON Schema; Standard Schema is validated and converted for model exposure | Zod 4 is a valid Standard Schema **type**; actual runtime conversion still needs verification. |
| OpenCode V2.1.4 same paths | The three-way union and Standard Schema handling still exist | No source-backed V2.0.3-to-V2.1.4 JSON-Schema-only migration. |
| OVA `src/adapters/v2/capabilities/custom-tool-registration.ts` | Emits `z.object(args)` to `ToolEditor.add()`, then owns `dispose()` | Do not replace the input format without a reproduced incompatibility. |
| OVA `tests/v2/custom-tool-registration.test.ts` | Test double accepts a Zod schema and calls `safeParse()` | It cannot verify host model-facing schema conversion or actual loading. |

The pinned V2.0.3 source revision is
`d0a902815db91ffdbc1827acd80cc6a472984cdc`; comparisons to V2.1.4
are source-level, not an assertion that all intermediate versions or runtime
installations behave identically. The Phase 0 evidence is recorded in
`docs/opencode-api-contract-audit-2026-10-27.md`.

## Runtime risk and boundary

For Standard Schema tool inputs, the examined V2 runtimes first use
`~standard.jsonSchema` when available; otherwise a Zod-specific conversion
branch checks `instanceof $ZodType`. OVA's lockfile uses Zod 4.1.8; it must
not be assumed to supply `~standard.jsonSchema`. Distinct installed Zod
instances might also fail the host's `instanceof` check. This is a
**potential module-resolution failure**, not a demonstrated OVA defect.

Host tests therefore need to exercise all of registration, model-visible
schema generation, valid/invalid execution, and cleanup. A TypeScript match
or mocked `editor.add()` is insufficient. In particular, no release should
be declared compatible merely because its `ToolInfo.input` type accepts
`StandardSchemaV1`.

## Decisions

- Keep the generation-independent scalar `string` / `number` / `boolean`
  contract, optionality, descriptions, string bounds, numeric bounds and
  integer-only validation unchanged.
- Keep the V1 path, V2 transform/dispose lifecycle, execution context,
  cancellation forwarding, results and tool names unchanged.
- Do not add a host-version environment variable, automatic version guessing,
  raw-JSON-Schema switch or schema fallback without evidence and an approved
  follow-on design. V2's schema union does not itself require one.
- Unsupported or provably unsafe capability activation fails closed. A
  conversion failure discovered only during actual host operation must be
  surfaced as a failure and must not be misreported as successful support.
- Phase 2 changes runtime mapping **only if** real-host testing demonstrates
  a failure. If current mapping passes, retain it and close the compatibility
  task with test evidence instead.

## Verification gates (subsequent phases)

1. Test the installed host's real Zod resolution and model-visible input
   schema conversion for V2.0.3 and the explicitly targeted newer V2 host.
2. Verify that valid/invalid scalar inputs, required/optional fields,
   descriptions and bounds retain their semantics.
3. Verify transform registration, disposal and rollback, and exact
   `AbortSignal` forwarding on signal-providing hosts; do not synthesize one
   for V2.0.3.
4. Run V1.18.30 regression, then CI and strict OpenSpec validation. Record
   the versions actually tested; do not generalize to untested releases.

## Primary sources

- https://github.com/anomalyco/opencode/blob/v1.18.30/packages/plugin/src/tool.ts
- https://github.com/anomalyco/opencode/blob/d0a902815db91ffdbc1827acd80cc6a472984cdc/packages/schema/src/tool.ts
- https://github.com/anomalyco/opencode/blob/d0a902815db91ffdbc1827acd80cc6a472984cdc/packages/core/src/tool/runtime.ts
- https://github.com/anomalyco/opencode/blob/v2.1.4/packages/schema/src/tool.ts
- https://github.com/anomalyco/opencode/blob/v2.1.4/packages/core/src/tool/runtime.ts
