# Integrate V2 Resource tool namespace

## Why

OpenCode V2 can register directly exposed tools under a native namespace. The
Resource tool names `get`, `store`, and `search` may otherwise collide with
other plugins. OVA 0.4.4 exposes the V2-only namespace option.

## What changes

- The assembled Resource plugin registers its eleven tools with the native
  OpenCode V2 `resource` namespace and `codemode: false`.
- OpenCode V1 continues using the same eleven unprefixed tool names.
- Tool arguments, results, authorization, Session inspection, storage and
  cleanup semantics remain unchanged.
- The low-level Resource adapter keeps namespace opt-in; only the assembled
  Resource plugin selects `resource`.

## Dependency

Requires `@t4lly/opencode-version-adapter@0.4.4` to be built and available.
