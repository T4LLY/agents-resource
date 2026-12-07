# Production plugin verification

The npm package and plugin ID are `agents-resource` (plural), despite the
`agent-resource` repository name. The server entrypoint is exported both at
`.` and `./server`. Do not register `src/index.ts` (the factory module).

## Local setup

For OpenCode V2, merge the following entry into the existing `plugins` array
in the server's `opencode.json(c)`, using the real package directory (not an
individual file). Do not replace other config values or add a duplicate entry.
Install the package dependencies with `bun install`. Commit the refreshed `bun.lock`
after upgrading OVA to 0.5.7 and installing the native SDK development types; subsequent installations may use
`bun install --frozen-lockfile`.

```json
{
  "plugins": ["file:///E:/Git/agent-resource"]
}
```

For a published npm package, use `agents-resource@0.1.24` only after that version
has actually been published. A locally active plugin is not evidence of an
npm publication. Local source changes can require a host reload; do not restart
a shared service with active sessions solely for this check.

V1 uses the legacy `plugin` config key; use the installed package target or the
V1 loader's supported file entrypoint. V1 and V2 default to one flat `resource` Tool. `resource({})` or
`{"action":"help","topic":"get"}` returns documentation without Session or
workspace I/O. General Help lists the eleven domain operations, Help and common topics
`scope`, `coordinates`, `retrieval`, `json_path`, `versions`, and `errors`.
For example, `{"action":"help","topic":"scope"}` explains the private and
shared spaces. Operation Help contains multiple examples and links (Help calls)
to relevant topics. The Code Mode catalog retains concise operation descriptions;
`resource.help` provides the same detailed Help on demand. Call it with `{}`
for general Help or `{"topic":"scope"}` for a common topic, using the host's
catalog invocation syntax. Code Mode examples use catalog method names and
omit the Direct Mode `action` selector. To request V2 native Code Mode, replace the existing entry
(rather than add a second entry):

```json
{
  "plugins": [
    {
      "package": "file:///E:/Git/agent-resource",
      "options": { "codemode": true }
    }
  ]
}
```

`false` or omission selects Direct Mode. V1 rejects `true`. Reload is needed
after changing options. No private configuration file is used. Existing
permission rules targeting the eleven legacy names do not cover the new
Direct Mode `resource` target; review those rules before enabling the plugin.
Internal Session authorization is unchanged.

Known host limitation: native registration passes the Code Mode request, but cannot
prevent OpenCode 2.4.4 from exposing those methods directly if the host disables
Code Mode. Do not treat this as verified exclusive visibility or use Code Mode
where the host does not enable it. Host-level fail-closed enforcement is an
outstanding acceptance gate. V1 controls only inputs received from the host;
provider/outer host schema filtering and native validation diagnostics also
require real-host verification.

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

## Native V2 output verification

V2 Tool registration uses the original host Context through OVA 0.5.7.
Code Mode declares a string output for all twelve methods; JSON results remain
serialized strings. Direct Mode continues to return content. V1 retains its
existing OVA Tool registration.

In a disposable workspace with Code Mode enabled, run the following inside
the actual Code Mode execution tool (adapt only the host invocation syntax if
needed). The test creates a small Resource; there is no public delete operation.
Do not use a shared production Resource.

```javascript
const stored = await tools.resource.store({ scope: "self", content: "# Probe\nabc\n" });
const id = JSON.parse(stored).id;
const lines = await tools.resource.lines({ id, offset: 99999, limit: 1 });
const slice = await tools.resource.slice({ id, offset: 99999, limit: 1 });
return { storedType: typeof stored, linesType: typeof lines, sliceType: typeof slice,
  linesEmpty: lines === "", sliceEmpty: slice === "",
  linesSerialized: JSON.stringify(lines), sliceSerialized: JSON.stringify(slice) };
```

Expected: all three types are `string`, both empty checks are true and both
serialized empty strings are `"\"\""`. A mock executor result alone is not
evidence of actual host transport correctness.

## Remaining live acceptance

Run a fresh test session in a disposable workspace on the actual V2 host;
confirm a single directly visible `resource` and its flat schema, then reload
with Code Mode enabled and confirm twelve methods (eleven domain methods and Help) in the native catalog and no
direct Resource Tool. Invoke `resource.help` before any Resource access with an empty
argument object and with common/action topics; confirm no workspace/model I/O. Confirm rejected unknown fields at the host boundary. Run store with a short Markdown body, get the returned ID,
query and like it, then exercise apply/diff and an invalid input. Confirm
that the pinned Potion model is loaded on first model-dependent use and
that closing the host releases the database. Repeat the corresponding
flat Direct Mode operations on an explicitly selected V1 host if claiming V1
support. These checks, including independent numerical parity of the real
Potion model, are not implied by the two probes above.

## References

- https://opencode.ai/docs/plugins/
- https://opencode.ai/docs/build/plugins/
- https://opencode.ai/docs/openapi.json (`plugin.list`, `Plugin.Info`, `Plugin.State`)
- https://github.com/anomalyco/opencode/blob/v2.4.4/packages/cli/src/commands/handlers/plugin/list.ts
