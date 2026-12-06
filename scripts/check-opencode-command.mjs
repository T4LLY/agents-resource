import assert from "node:assert/strict"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { buildInvocation, invokeOpenCode, isOpenCodeV2, resolveOpenCode } from "./opencode-command.mjs"

for (const version of ["2.4.4", "v2.4.4", "opencode 2.4.4", "opencode v2.4.4", "opencode v2.4.4\r\n", "opencode v2.4.4-beta.1+build.3"]) {
  assert.equal(isOpenCodeV2(version), true, version)
}
for (const version of ["", "opencode v1.4.4", "opencode v12.4.4", "opencode v3.0.0", "opencode v2.4", "opencode v2.4.4.1", "other 2.4.4", "error: opencode v2.4.4"]) {
  assert.equal(isOpenCodeV2(version), false, version)
}
assert.equal(isOpenCodeV2(invokeOpenCode(process.execPath, ["-e", "console.log('opencode v2.4.4')"])), true)

const platform = "win32"
const env = { Path: '"C:\\First Folder";C:\\Second', SystemRoot: "C:\\Windows" }
const first = "C:\\First Folder\\opencode.cmd"
const second = "C:\\Second\\opencode.exe"
const config = { platform, env, exists: (path) => [first, second].includes(path) }
assert.equal(resolveOpenCode(undefined, config), first)
assert.equal(resolveOpenCode(second, config), second)
assert.throws(() => resolveOpenCode("C:\\missing.exe", config), /not found/)
assert.throws(() => resolveOpenCode(undefined, { ...config, exists: () => false }), /Get-Command/)
assert.equal(resolveOpenCode(undefined, { platform: "linux" }), "opencode")

const args = ["api", "get", "/api/plugin?location%5Bdirectory%5D=E%3A%5Cwork%26space&other=x!", "with spaces"]
const native = buildInvocation(second, args, config)
assert.equal(native.executable, second)
assert.deepEqual(native.args, args)
assert.equal(native.options.shell, undefined)
const batch = buildInvocation(first, args, config)
assert.equal(batch.executable, "C:\\Windows\\System32\\cmd.exe")
assert.deepEqual(batch.args.slice(0, 4), ["/d", "/s", "/v:off", "/c"])
assert.equal(batch.args[4], '""%AGENT_RESOURCE_PROBE_ARG_0%" "%AGENT_RESOURCE_PROBE_ARG_1%" "%AGENT_RESOURCE_PROBE_ARG_2%" "%AGENT_RESOURCE_PROBE_ARG_3%" "%AGENT_RESOURCE_PROBE_ARG_4%""')
assert.deepEqual([first, ...args], [0, 1, 2, 3, 4].map((i) => batch.options.env[`AGENT_RESOURCE_PROBE_ARG_${i}`]))
assert.equal(batch.options.windowsVerbatimArguments, true)
assert.throws(() => buildInvocation(first, ['bad"argument'], config), /Unsafe argument/)
const ps = buildInvocation("C:\\First Folder\\opencode.ps1", args, config)
assert.equal(ps.args.at(-2), "-EncodedCommand")
assert.deepEqual(JSON.parse(ps.options.env.AGENT_RESOURCE_PROBE_ARGS), args)
assert.equal(ps.options.env.AGENT_RESOURCE_PROBE_EXE, "C:\\First Folder\\opencode.ps1")
assert.throws(() => buildInvocation("C:\\bad.txt", args, config), /Unsupported/)
assert.equal(invokeOpenCode(process.execPath, ["-e", "console.log('native launch')"]), "native launch")

// Exercise real cmd argument transport on the actual Windows CI host, including
// URL percent escapes, spaces, ampersands and disabled delayed expansion.
if (process.platform === "win32") {
  const root = mkdtempSync(join(tmpdir(), "resource probe & "))
  const previous = process.env.AGENT_RESOURCE_TEST_NODE
  try {
    process.env.AGENT_RESOURCE_TEST_NODE = process.execPath
    const wrapper = join(root, "opencode.cmd")
    writeFileSync(join(root, "echo.cjs"), "console.log(JSON.stringify(process.argv.slice(2)))\n")
    writeFileSync(wrapper, '@echo off\r\n"%AGENT_RESOURCE_TEST_NODE%" "%~dp0echo.cjs" %*\r\nexit /b %errorlevel%\r\n')
    assert.deepEqual(JSON.parse(invokeOpenCode(wrapper, args)), args)
    writeFileSync(wrapper, "@exit /b 19\r\n")
    assert.throws(() => invokeOpenCode(wrapper, ["--version"]), /exited 19/)
  } finally {
    if (previous === undefined) delete process.env.AGENT_RESOURCE_TEST_NODE
    else process.env.AGENT_RESOURCE_TEST_NODE = previous
    rmSync(root, { recursive: true, force: true })
  }
}
console.log("PASS: OpenCode command resolution, argument transport, and native launch")
