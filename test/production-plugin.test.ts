import { expect, test } from "bun:test"
import { mkdtempSync } from "node:fs"
import { rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

import plugin from "agents-resource"
import serverPlugin from "agents-resource/server"
import { COMMON_HELP_TOPICS } from "../src/exposure/help-topics.js"
import { createResourceOpenCodePlugin } from "../src/index.js"
import type { LoadedPotionCodeModel } from "../src/resource/semantic-id/model2vec.js"
import { createProductionRuntime } from "../src/runtime/production.js"

function model(): LoadedPotionCodeModel {
  return {
    modelID: "test", embeddingFingerprint: "test", dimensions: 256,
    tokens: ["node", "graph", "python"],
    countTokens: (text) => text.length,
    encode() { const output = new Float64Array(256); output[0] = 1; return output },
    effectiveVocabularyVector(id, target) { target.fill(0); target[id] = 1 },
  }
}

function host() {
  return { client: { session: { async get() { return { data: { id: "A" } } } } } }
}

test("package root and server export the same loadable dual-generation plugin", async () => {
  expect(plugin).toBe(serverPlugin)
  expect(plugin.id).toBe("agents-resource")
  expect(typeof plugin.setup).toBe("function")
  const hooks = await plugin.server(host()) as {
    tool: Readonly<Record<string, unknown>>; dispose(): Promise<void>
  }
  try {
    expect(Object.keys(hooks.tool)).toEqual(["resource"])
  } finally { await hooks.dispose() }
})

test("production initialization is lazy, single-flight and retryable", async () => {
  let calls = 0
  const runtime = createProductionRuntime(async () => {
    calls += 1
    if (calls === 1) throw new Error("offline")
    return model()
  })
  const instance = createResourceOpenCodePlugin(runtime)
  const hooks = await instance.server(host()) as { dispose(): Promise<void> }
  try {
    expect(calls).toBe(0)
    await runtime.prepareTool!("get")
    expect(calls).toBe(0)
    const failed = await Promise.allSettled([runtime.prepareTool!("store"), runtime.prepareTool!("query")])
    expect(failed.map((result) => result.status)).toEqual(["rejected", "rejected"])
    expect(calls).toBe(1)
    await Promise.all([runtime.prepareTool!("store"), runtime.prepareTool!("query")])
    expect(calls).toBe(2)
    expect(runtime.countTokens("abc")).toBe(3)
    expect(runtime.model.embeddingFingerprint).toBe("test")
    await runtime.prepareTool!("like")
    expect(calls).toBe(2)
  } finally { await hooks.dispose() }
})

test("registered V1 store prepares runtime before execution and get reuses the data", async () => {
  const root = mkdtempSync(join(tmpdir(), "resource-production-"))
  let calls = 0
  const instance = createResourceOpenCodePlugin(createProductionRuntime(async () => {
    calls += 1
    return model()
  }))
  type Tool = { execute(args: Record<string, unknown>, context: Record<string, unknown>): Promise<string> }
  try {
    const hooks = await instance.server(host()) as { tool: Record<string, Tool>; dispose(): Promise<void> }
    try {
      const context = { sessionID: "A", messageID: "m", agent: "worker", directory: root, worktree: root,
        abort: new AbortController().signal, metadata() {}, async ask() {} }
      const stored = JSON.parse(await hooks.tool["resource"]!.execute({ action: "store", scope: "self", content: "node graph python" }, context)) as { id: string }
      expect(calls).toBe(1)
      expect(stored.id).toMatch(/^agent-resource:/u)
      expect(await hooks.tool["resource"]!.execute({ action: "get", id: stored.id }, context)).toBe("node graph python")
      expect(calls).toBe(1)
    } finally { await hooks.dispose() }
  } finally {
    Bun.gc(true)
    await rm(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 })
  }
})

test("package default registers one V2 Direct Tool and Help needs no Session or model I/O", async () => {
  for (const options of [undefined, { codemode: false }]) {
    const tools: { name: string; options?: unknown; input: { safeParse(args: unknown): { success: boolean } }; execute(args: Record<string, unknown>, ctx: Record<string, unknown>): Promise<{ content: string }> }[] = []
    const cleanup = await plugin.setup({
      options,
      session: { async get() { throw new Error("Unexpected Session inspection") } },
      tool: { transform(callback: (editor: { add(tool: typeof tools[number]): void }) => void) {
        callback({ add(tool) { tools.push(tool) } })
        return { dispose() {} }
      } },
    })
    try {
      expect(tools.map((tool) => tool.name)).toEqual(["resource"])
      const tool = tools[0]!
      expect(tool.options).toEqual({ codemode: false })
      expect(tool.input.safeParse({ action: "info", id: "x", extra: true }).success).toBe(false)
      const ctx = { sessionID: "A", messageID: "m", agent: "worker" }
      expect((await tool.execute({}, ctx)).content).toContain("RESOURCE ACTIONS")
      expect((await tool.execute({ action: "help", topic: "store" }, ctx)).content).toContain("ACTION: store")
      for (const topic of COMMON_HELP_TOPICS) {
        expect((await tool.execute({ action: "help", topic }, ctx)).content).toContain(`TOPIC: ${topic}`)
      }
      await expect(tool.execute({ action: "help", topic: "scope", id: "x" }, ctx)).rejects.toThrow("INVALID_ARGUMENT")
      await expect(tool.execute({ action: "store", scope: "self" }, ctx)).rejects.toThrow("INVALID_ARGUMENT")
      await expect(tool.execute({ action: "info", id: "x", extra: true }, ctx)).rejects.toThrow()
      await expect(tool.execute({ action: "info", id: "x", content: "wrong" }, ctx)).rejects.toThrow("INVALID_ARGUMENT")
      const signal = AbortSignal.abort(new Error("cancelled"))
      await expect(tool.execute({}, { ...ctx, signal })).rejects.toThrow("cancelled")
    } finally { await cleanup?.() }
  }
})

test("V2 Code Help requires no Session, model or database initialization", async () => {
  let modelLoads = 0
  let sessionReads = 0
  const instance = createResourceOpenCodePlugin(createProductionRuntime(async () => {
    modelLoads++
    throw new Error("Unexpected model initialization")
  }))
  type Tool = { name: string; options?: unknown; input: { safeParse(args: unknown): { success: boolean } }; execute(args: Record<string, unknown>, ctx: Record<string, unknown>): Promise<{ content: string }> }
  const tools: Tool[] = []
  const cleanup = await instance.setup({
    options: { codemode: true },
    session: { async get() { sessionReads++; throw new Error("Unexpected Session inspection") } },
    tool: { transform(callback: (editor: { namespace(value: { name: string }): void; add(tool: Tool): void }) => void) {
      callback({ namespace(value) { expect(value.name).toBe("resource") }, add(tool) { tools.push(tool) } })
      return { dispose() {} }
    } },
  })
  try {
    expect(tools).toHaveLength(12)
    const help = tools.find((tool) => tool.name === "help")!
    expect(help.options).toEqual({ namespace: "resource", codemode: true })
    expect(help.input.safeParse({}).success).toBe(true)
    expect(help.input.safeParse({ topic: "scope" }).success).toBe(true)
    expect(help.input.safeParse({ action: "help" }).success).toBe(false)
    const ctx = { sessionID: "A", messageID: "m", agent: "worker" }
    expect((await help.execute({}, ctx)).content).toContain("RESOURCE ACTIONS")
    expect((await help.execute({ topic: "get" }, ctx)).content).toContain("resource.get(")
    for (const topic of COMMON_HELP_TOPICS) expect((await help.execute({ topic }, ctx)).content).toContain(`TOPIC: ${topic}`)
    await expect(help.execute({ topic: "unknown" }, ctx)).rejects.toThrow("Valid topics")
    await expect(help.execute({ topic: "scope", id: "x" }, ctx)).rejects.toThrow()
    await expect(help.execute({}, { ...ctx, signal: AbortSignal.abort(new Error("cancelled")) })).rejects.toThrow("cancelled")
    expect(sessionReads).toBe(0)
    expect(modelLoads).toBe(0)
  } finally { await cleanup?.() }
})

test("invalid exposure options and V1 Code Mode fail before tool registration", async () => {
  await expect(plugin.server(host(), { codemode: true })).rejects.toThrow("requires OpenCode V2")
  await expect(plugin.server(host(), { codemode: "true" })).rejects.toThrow("boolean")
  await expect(plugin.setup({
    options: { codemode: 1 },
    session: { async get() { throw new Error("Unexpected inspection") } },
    tool: { transform() { throw new Error("Unexpected registration") } },
  })).rejects.toThrow("boolean")
})

test("query and search never allocate the semantic-ID vocabulary before a store", async () => {
  let reads = 0
  const original = model()
  const runtime = createProductionRuntime(async () => ({
    ...original,
    effectiveVocabularyVector(id, target) {
      reads += 1
      original.effectiveVocabularyVector(id, target)
    },
  }))
  await runtime.prepareTool!("query")
  await runtime.prepareTool!("search")
  await runtime.prepareTool!("apply")
  expect(runtime.countTokens("abc")).toBe(3)
  expect(runtime.model.encode("abc")[0]).toBe(1)
  expect(reads).toBe(0)
  await runtime.prepareTool!("store")
  expect(reads).toBe(0)
  const base = runtime.semanticIDs.generate("node graph python", "fallback")
  expect(base.prefix).toBe("graph-node-python")
  expect(reads).toBe(original.tokens.length)
  expect(runtime.semanticIDs.generate("node graph python", "fallback")).toEqual(base)
  expect(reads).toBe(original.tokens.length)
})
