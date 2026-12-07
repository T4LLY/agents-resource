# Design: one operation registry, two exposure modes

## Existing implementation and boundary

At v0.1.17, `src/index.ts` composes eleven independent handlers and wraps them
with workspace startup, model preparation and disposal. `src/adapter/opencode.ts`
normalizes tool context before invocation; when paths are absent it inspects a
Session. It also forwards the V2 namespace descriptor to OVA. These are the
integration points, not the Resource persistence or retrieval modules.

- Keep the existing operation modules. Extract reusable operation definitions
  and input-only constraints where needed; do not put all behavior into one
  dispatcher or duplicate schemas in Help.
- Direct Mode exposes a merged flat scalar schema. Validate the selected action
  and its exact field set, then dispatch the validated operation arguments
  without `action` or `topic`. Generate concise Help from operation metadata.
  Where same-named fields have different constraints (e.g. `offset` is required
  for `lines` and `slice`, optional for `like`), the merged public schema must
  not apply a stricter action's requiredness to unrelated calls; the operation
  validator is authoritative.
- Route Help and input-only validation before the adapter's Session/path
  normalization and before workspace/model initialization. Do not weaken
  authorization, abort forwarding, lifecycle admission or write atomicity for
  real operations. Shared lifecycle handling must still reject stale work.
- Code Mode publishes the same eleven domain operation definitions plus Help with the native
  namespace and explicit Code Mode registration. Do not emulate the host's
  catalog or execute engine inside Resource. The host owns discovery and
  result transport. Preserve the existing Resource result strings.

## Progressive Help detail

Keep action-specific schemas, validation rules and Help metadata in the action
registry. Separate concise catalog notes from detailed Help notes, examples
and topic references. A pure Help renderer resolves action and common topics;
the common topic registry contains only shared concepts and illustrative
workflows, not a duplicate argument schema. Validate every action example at
registry construction without calling a handler; exercise examples against
real handlers with fixture Resource/Session IDs and files in regression tests.
The initial schema and Code Mode catalog must not contain the expanded manual.
Code Mode exposes exactly twelve methods, including `resource.help`, using
an optional `topic` argument without an `action` field. Both surfaces share
validation, action metadata and common Help definitions. Render example call
syntax for the selected mode; use catalog method names in Code Mode rather
than assuming a host-specific JavaScript binding. The Help prepare path returns
text before context normalization. Catalog descriptions refer concisely to
operation and common Help topics without embedding their full contents.

## Compatibility evidence and open implementation gates

The OpenCode server plugin documentation describes native namespace registration,
`options.codemode`, and V2 plugin options passed through `ctx.options` at setup.
The pinned V2.4.4 Code Mode catalog is a separate host component. Resource's
current OVA use only supplies `v2ToolNamespace` with name and description;
`test/opencode-namespace.test.ts` expects `codemode: false` on all V2 tools.
This is not evidence that OVA 0.5.4 accepts a configurable mode. The exact
published 0.5.4 sources could not be retrieved during this specification phase.

Before implementation, verify the pinned OVA registration and setup contracts,
including the ability to reject unsupported generations, expose the exact
unnamespaced `resource` name, select Code Mode and reject unknown fields rather
than strip them. If OVA cannot do this, specify and implement the required OVA
change in its own repository and pin the tested release. Do not import native
OpenCode generation-specific APIs directly into Resource. Verify cancellation,
permission/result mapping and actual Code Mode invocation syntax with the host;
mocked registration is not sufficient. In particular, a raw JSON string result
is not automatically a structured JavaScript object; no new output schema is
approved by this change.

OVA 0.5.6 forwards V1 server options and V2 `ctx.options` and provides
`customToolExposure` and opt-in `strictArguments`. Use these existing plugin
options for `codemode`; no private configuration file or new precedence rule
is introduced. The native V2 configuration uses a plugin object with `package`
and `options`. OVA validates the input it receives; the V1 outer schema and
native error diagnostics remain host-controlled.

Open host limitation: OVA does not expose a capability that establishes
exclusive model visibility when the host disables Code Mode. Its native
`codemode: true` request may then be exposed directly by the host. Resource
registers only one selected surface, but cannot currently enforce the
approved fail-closed visibility requirement. Do not mark that acceptance
criterion complete or silently relax the normative spec. Resolve the host
capability or obtain approval for an explicit contract amendment.

## Acceptance and measurement

- Test default/explicit Direct Mode on V1 and V2, V2 Code Mode, invalid settings,
  unsupported hosts, exclusive registration, disposal and reload behavior.
- Test each action and Help path, unknown/extraneous fields, required and
  conditional arguments, unchanged output formats and authorization/cancellation.
  Test Help with Session inspection and model/database initialization made to
  throw, and verify that none is invoked.
- Exercise both modes on a real V2.4.4 host and Direct Mode on an explicitly
  supported V1 baseline; inspect model-visible schemas and Code Mode catalog,
  execute the operations, and verify package install and cleanup.
- Compare serialized model-visible definitions of the legacy eleven direct
  Tools, flat Direct Mode and Code Mode catalog using the same host/model and
  tokenizer. Account separately for Help/search calls and execution snippets.
  Report actual measured counts and any calling failures; no savings target
  or performance claim is specified without measurements.

## References

- https://opencode.ai/docs/build/plugins/server/ (Options and Tools)
- https://github.com/anomalyco/opencode/blob/v2.4.4/packages/core/src/codemode/catalog.ts
