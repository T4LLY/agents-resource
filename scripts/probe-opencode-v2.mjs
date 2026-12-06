import { readFileSync } from "node:fs"
import { setTimeout as delay } from "node:timers/promises"
import { fileURLToPath } from "node:url"
import { inspectPlugin } from "./plugin-state.mjs"
import { invokeOpenCode, isOpenCodeV2, resolveOpenCode } from "./opencode-command.mjs"

const args = process.argv.slice(2)
if (args.length !== 0 && (args.length !== 2 || args[0] !== "--executable" || !args[1])) {
  throw new Error("Usage: node scripts/probe-opencode-v2.mjs [--executable PATH]")
}
const executable = resolveOpenCode(args[1])
const manifest = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"))
const packageRoot = fileURLToPath(new URL("../", import.meta.url))
const invoke = (args) => invokeOpenCode(executable, args)
const version = invoke(["--version"])
if (!isOpenCodeV2(version)) throw new Error(`Expected OpenCode V2, got ${version}`)
console.log(`OpenCode CLI ${version} (${executable}); workspace ${process.cwd()}`)
// Query the explicit current workspace on the existing service. Do not restart,
// modify the user's config, install plugins, or execute model-dependent tools.
const path = `/api/plugin?${new URLSearchParams({ "location[directory]": process.cwd() })}`
const deadline = Date.now() + 45_000
let last = "Plugin not found"
while (Date.now() < deadline) {
  const response = JSON.parse(invoke(["api", "get", path]))
  const result = inspectPlugin(response, manifest, packageRoot)
  if (result.status === "active") {
    const { id, source, state, features } = result.entry
    console.log(JSON.stringify({ id, source, state, features }, null, 2))
    console.log("PASS: server activation only (not Tool execution or local/Git-source freshness).")
    process.exit(0)
  }
  last = `Resource state: ${result.status}`
  // Startup is asynchronous; an initially empty list is not proof of failure.
  await delay(1000)
}
throw new Error(`${last}; check the configured source and OpenCode server log`)
