# Integrate configurable Resource tool exposure

## Why

The previous namespace integration registered eleven directly visible V2 Tools
and eleven unprefixed V1 Tools. Replace that exposure contract with a compact,
portable Direct Mode and an opt-in native V2 Code Mode. Both modes retain the
same eleven domain operations and their existing semantics.

## What changes

- Direct Mode is the default on V1 and V2: one `resource` Tool, flat scalar
  arguments, explicit action dispatch, and progressive Help.
- Code Mode is opt-in on V2: the eleven existing domain operations and `help` in the native
  `resource` namespace with `codemode: true`, using the host catalog or host-native
  direct exposure when Code Mode is disabled for the caller.
- A boolean `codemode` setting selects the exclusive registration surface at
  plugin setup. V1 rejects `true`; no plugin-managed fallback, permission changes
  or compatibility aliases. Model-visible exposure is owned by OpenCode.
- Reuse one action registry and the existing handlers; preserve authorization,
  storage, results, search, versioning and lifecycle behavior.
- Host permission configuration changes with the public Tool names. Direct
  Mode does not claim action-specific host permissions or add a new ACL.

## Dependency and status

The original adapter dependency was `@t4lly/opencode-version-adapter@0.5.4`.
Phase 2B uses the explicit exposure and strict input API in OVA 0.5.6.
The manifest pins that release; refresh the lockfile from the actual registry.
The registration implementation is in place. Real-host validation of the
registration/exposure matrix and authorization remains an acceptance gate
(see design.md).

Native integration migration: OVA 0.5.7 Native Context permits V2 registration
with the official SDK, preserving the existing strings via an explicit Code Mode
output schema. V1 registration and Session/lifecycle bindings remain unchanged.
