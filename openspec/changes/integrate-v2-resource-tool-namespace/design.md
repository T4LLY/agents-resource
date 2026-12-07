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
The namespaced registration contains exactly twelve methods, including `resource.help`, using
an optional `topic` argument without an `action` field. Both surfaces share
validation, action metadata and common Help definitions. Render example call
syntax for the selected mode; use catalog method names in Code Mode rather
than assuming a host-specific JavaScript binding. The Help prepare path returns
text before context normalization. Catalog descriptions refer concisely to
operation and common Help topics without embedding their full contents.

## Compatibility evidence and open implementation gates

The host documentation and pinned V2.4.4 SDK define native Tool transforms,
namespace registration, strict inputs, explicit Code Mode exposure and output
schemas. OVA 0.5.6 supplied the original explicit registration contract but
did not express native output schemas. OVA 0.5.7 exposes the original Context.
Use that Context with the official `@opencode/plugin` 2.4.4 types (development
dependency only) in Resource's V2-specific registration module. Use Zod directly
for the same scalar input constraints and the Code Mode string output schema.
Keep V1 registration unchanged and retain OVA's Session inspection and lifecycle.
Do not register tools in the OVA bindings factory: finish shared setup first,
then register the selected native surface. Dispose native registration before
shared cleanup, reject stale executors, and attempt rollback on setup failure.

V2.4.4 `tool/runtime.ts` sets machine output to undefined without an output
schema, even when content is supplied. The native Code Mode result contract
therefore declares a string output and returns the unchanged domain string in
`output` and `content`. No JSON result conversion is introduced. V2 Direct
Mode retains content-only results. The actual Code Mode variable behavior
requires real-host verification beyond mock registration.

Registration and model-visible exposure are separate boundaries. The V2.4.4
host documentation (Tools / Execute and Permissions) specifies that denying
`execute` with resource `*` disables Code Mode and lists its tools directly.
Effective permissions can vary per agent. `codemode: true` therefore requests
namespaced registration, not exclusive catalog visibility. The host's native
direct exposure is accepted and is not a third plugin mode. Do not probe or
modify permissions, synthesize direct aliases or dynamically switch registration
in response. Help uses method argument examples and directs callers to the
host-advertised names when methods are exposed directly. Host filtering and
error/content transport remain host responsibilities; Resource authorization
and validation are unchanged. Use the standard plugin options; no private
config or precedence change is introduced. V1 outer schema filtering and
native validation diagnostics remain host-controlled.

## Acceptance and measurement

- Test default/explicit Direct Mode on V1 and V2, V2 Code Mode, invalid settings,
  unsupported hosts, exclusive registration, disposal and reload behavior.
- Test each action and Help path, unknown/extraneous fields, required and
  conditional arguments, unchanged output formats and authorization/cancellation.
  Test Help with Session inspection and model/database initialization made to
  throw, and verify that none is invoked.
- Exercise both modes on a real V2.4.4 host and Direct Mode on an explicitly
  supported V1 baseline; inspect model-visible schemas and Code Mode catalog,
  execute the operations, and verify package install and cleanup. On V2 test
  both plugin settings with host `execute` allowed and denied (including
  agent-specific effective permissions where possible). Observe the actual
  model-visible names, Help, arguments, allowed/denied operations, raw results,
  and parent/child authorization, including direct exposure of the namespaced
  methods. A registration mock cannot establish model-visible behavior.
- Compare serialized model-visible definitions of the legacy eleven direct
  Tools, flat Direct Mode and Code Mode catalog using the same host/model and
  tokenizer. Account separately for Help/search calls and execution snippets.
  Report actual measured counts and any calling failures; no savings target
  or performance claim is specified without measurements.

## References

- https://opencode.ai/docs/build/plugins/server/ (Options and Tools)
- https://github.com/anomalyco/opencode/blob/v2.4.4/packages/core/src/codemode/catalog.ts
- https://github.com/anomalyco/opencode/blob/v2.4.4/services/site/src/docs/content/tools.mdx
- https://github.com/anomalyco/opencode/blob/v2.4.4/services/site/src/docs/content/permissions.mdx
