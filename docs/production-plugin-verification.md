# Production plugin verification

The npm package and plugin ID are `agents-resource` (plural), despite the
`agent-resource` repository name. The server entrypoint is exported both at
`.` and `./server`. Do not register `src/index.ts` (the factory module).

## Local setup

For OpenCode V2, merge the following entry into the existing `plugins` array
in the server's `opencode.json(c)`, using the real package directory (not an
individual file). Do not replace other config values or add a duplicate entry.
Install the package dependencies in the directory with `bun install --frozen-lockfile`.

```json
{
  "plugins": ["file:///E:/Git/agent-resource"]
}
```

For a published npm package, use `agents-resource@0.1.17` only after that version
has actually been published. A locally active plugin is not evidence of an
npm publication. Local source changes can require a host reload; do not restart
a shared service with active sessions solely for this check.

V1 uses the legacy `plugin` config key; use the installed package target or the
V1 loader's supported file entrypoint. V1 names are unprefixed, V2 names are
`resource_*`. This document does not assert runtime compatibility with an
unexamined V1 release.

## Verification gates

From the repository root:

```powershell
bun run typecheck
bun test
openspec validate --all --strict
bun run test:probe
bun run probe:package
bun run probe:package --install
bun run probe:opencode-v2
```

`probe:package` uses npm and Node 22+ to make an actual archive and verify the
manifest and all source files. `--install` additionally installs the tarball
and its production dependencies in an independent temporary directory using
Bun (registry access may be needed), then imports both exports, runs V1/V2
mock registrations, verifies no model fetch or workspace database creation at
registration, and opens a database using the installed sqlite-vec binary.
It does not use a real OpenCode host or a real model.

`probe:opencode-v2` queries the existing host for the current working directory
using `opencode api get /api/plugin` (explicit `location[directory]`). It
polls a bounded interval for cold activation, checks the plugin ID, server
feature, and active state, rejects a stale npm package version, and prints the
source. It does not modify configuration or restart the service, although the
CLI may start its normal service and load configured plugins. Use
`--executable PATH` for a native executable or wrapper not on PATH. On Windows
the probe resolves external `.exe`, `.com`, `.cmd`, `.bat`, and `.ps1` commands
from PATH without invoking a shell for native binaries. PowerShell scripts
remain subject to the local execution policy. A session-only alias or function
is not visible to Node; inspect `Get-Command opencode | Format-List CommandType,Source,Definition`
and pass its underlying external file explicitly, e.g.
`bun run probe:opencode-v2 --executable "C:/path/to/opencode.exe"`. For a local or Git
source, manually verify that the reported source points to the intended
checkout/revision; activation alone cannot prove source freshness.

The CLI `plugin list` inventory is useful for finding configured plugins but
in v2.4.4 the formatter does not report the server activation state. An empty
cold inventory is also not a reliable failure signal. Use the API state and
server logs when diagnosing setup errors.

## Remaining live acceptance

Run a fresh test session in a disposable workspace on the actual V2 host;
confirm all eleven names and their argument schemas are directly visible
(not Code Mode). Run store with a short Markdown body, get the returned ID,
query and like it, then exercise apply/diff and an invalid input. Confirm
that the pinned Potion model is loaded on first model-dependent use and
that closing the host releases the database. Repeat the corresponding
unprefixed operations on an explicitly selected V1 host if claiming V1
support. These checks, including independent numerical parity of the real
Potion model, are not implied by the two probes above.

## References

- https://opencode.ai/docs/plugins/
- https://opencode.ai/docs/build/plugins/
- https://opencode.ai/docs/openapi.json (`plugin.list`, `Plugin.Info`, `Plugin.State`)
- https://github.com/anomalyco/opencode/blob/v2.4.4/packages/cli/src/commands/handlers/plugin/list.ts
