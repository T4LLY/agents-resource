import assert from "node:assert/strict"
import { existsSync } from "node:fs"
import { join } from "node:path"

// Guard the real packed entrypoint against accidental model I/O on import/setup.
const originalFetch = globalThis.fetch
let fetches = 0
globalThis.fetch = async () => { fetches++; throw new Error("Unexpected model I/O during registration") }
try {
  const { default: plugin } = await import("agents-resource")
  const { default: server } = await import("agents-resource/server")
  assert.equal(plugin, server)
  assert.equal(plugin.id, "agents-resource")
  const names = ["store", "apply", "diff", "get", "info", "sections", "slice", "lines", "search", "query", "like"]
  const v1 = await plugin.server({ client: { session: { async get() { return { data: { id: "A" } } } } } })
  try { assert.deepEqual(Object.keys(v1.tool).sort(), [...names].sort()) }
  finally { await v1.dispose() }
  let namespace = ""
  const registered = []
  const cleanup = await plugin.setup({
    session: { async get({ sessionID }) { return { id: sessionID, location: { directory: process.cwd(), workspaceID: "test" } } } },
    tool: { transform(callback) {
      callback({ namespace(value) { namespace = value.name }, add(tool) { registered.push(`${namespace}_${tool.name}`) } })
      return { dispose() {} }
    } },
  })
  try { assert.deepEqual(registered.sort(), names.map((name) => `resource_${name}`).sort()) }
  finally { await cleanup?.() }
  assert.equal(fetches, 0)
  assert.equal(existsSync(join(process.cwd(), ".agentresource")), false)
  // Also resolve the native optional sqlite-vec binary from the installed tree.
  const { openResourceDatabase } = await import("./node_modules/agents-resource/src/storage/database.ts")
  const db = openResourceDatabase(join(process.cwd(), "probe.db"))
  db.close(true)
  console.log("PASS: installed root/server exports, V1/V2 mock registration (11 each), no model or workspace I/O, sqlite-vec database")
} finally { globalThis.fetch = originalFetch }
