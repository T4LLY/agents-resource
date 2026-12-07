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
  const names = ["store", "apply", "diff", "get", "info", "sections", "slice", "lines", "search", "query", "like", "help"]
  const v1 = await plugin.server({ client: { session: { async get() { throw new Error("Unexpected Session inspection") } } } })
  try {
    assert.deepEqual(Object.keys(v1.tool), ["resource"])
    assert.match(await v1.tool.resource.execute({}, { sessionID: "A" }), /RESOURCE ACTIONS/u)
  } finally { await v1.dispose() }
  for (const codemode of [false, true]) {
    let namespace
    const registered = []
    const cleanup = await plugin.setup({
      options: { codemode },
      session: { async get() { throw new Error("Unexpected Session inspection") } },
      tool: { transform(callback) {
        callback({ namespace(value) { namespace = value.name }, add(tool) { registered.push(tool) } })
        return { dispose() {} }
      } },
    })
    try {
      assert.equal(namespace, codemode ? "resource" : undefined)
      assert.deepEqual(registered.map((tool) => tool.name).sort(), codemode ? names.sort() : ["resource"])
      for (const tool of registered) {
        assert.deepEqual(tool.options, codemode ? { namespace: "resource", codemode: true } : { codemode: false })
        assert.equal(tool.input.safeParse({ unexpected: true }).success, false)
        if (codemode) {
          assert.equal(tool.output.parse(""), "")
          assert.equal(tool.output.safeParse(null).success, false)
        } else assert.equal(tool.output, undefined)
      }
      const help = codemode ? registered.find((tool) => tool.name === "help") : registered[0]
      const result = await help.execute({}, { sessionID: "A" })
      assert.match(result.content, /RESOURCE ACTIONS/u)
      if (codemode) assert.equal(result.output, result.content)
      else assert.equal(result.output, undefined)
      const args = codemode ? { topic: "scope" } : { action: "help", topic: "scope" }
      assert.match((await help.execute(args, { sessionID: "A" })).content, /TOPIC: scope/u)
      if (codemode) assert.equal(help.input.safeParse({ action: "help" }).success, false)
    } finally { await cleanup?.() }
  }
  assert.equal(fetches, 0)
  assert.equal(existsSync(join(process.cwd(), ".agentresource")), false)
  // Also resolve the native optional sqlite-vec binary from the installed tree.
  const { openResourceDatabase } = await import("./node_modules/agents-resource/src/storage/database.ts")
  const db = openResourceDatabase(join(process.cwd(), "probe.db"))
  db.close(true)
  console.log("PASS: installed root/server exports, V1/V2 Direct and V2 Code mock registration, no model or workspace I/O, sqlite-vec database")
} finally { globalThis.fetch = originalFetch }
