# Integrate configurable Resource tool exposure

## Why

The previous namespace integration registered eleven directly visible V2 Tools
and eleven unprefixed V1 Tools. Replace that exposure contract with a compact,
portable Direct Mode and an opt-in native V2 Code Mode. Both modes retain the
same eleven domain operations and their existing semantics.

## What changes

- Direct Mode is the default on V1 and V2: one `resource` Tool, flat scalar
  arguments, explicit action dispatch, and progressive Help.
- Code Mode is opt-in on V2: the eleven existing operations in the native
  `resource` namespace with `codemode: true`, using the host catalog.
- A boolean `codemode` setting selects the exclusive mode at plugin setup.
  V1 rejects `true`; no silent fallback or compatibility aliases.
- Reuse one action registry and the existing handlers; preserve authorization,
  storage, results, search, versioning and lifecycle behavior.
- Host permission configuration changes with the public Tool names. Direct
  Mode does not claim action-specific host permissions or add a new ACL.

## Dependency and status

The existing adapter dependency is `@t4lly/opencode-version-adapter@0.5.4`.
Its exact support for configurable Code Mode, setup options, generation checks,
strict input and unnamespaced direct registration must be established before
runtime implementation; extend OVA if required rather than bypassing it.
This revision supersedes the previous direct-only namespace contract in this
same active change. It is a specification revision, not a claim of implementation.
