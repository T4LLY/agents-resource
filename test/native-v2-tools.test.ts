import { expect, test } from "bun:test"
import { createOpenCodeResourcePlugin, type ResourceToolDefinition } from "../src/adapter/opencode.js"

type NativeTool = {
  name: string
  output?: { parse(value: unknown): string; safeParse(value: unknown): { success: boolean } }
  execute(args: Record<string, unknown>, context: Record<string, unknown>): Promise<{ output?: string; content: string }>
}
const context = { sessionID: "A", messageID: "m", agent: "worker" }
const session = { async get({ sessionID }: { sessionID: string }) {
  return { id: sessionID, location: { directory: "/test" } }
} }
const echo: ResourceToolDefinition = {
  strictArguments: true,
  description: "Echo exact Resource result text",
  args: { text: { type: "string" } },
  execute(args) { return String(args["text"]) },
}

test("native V2 Code Mode declares a string output and preserves exact values", async () => {
  let registered: NativeTool | undefined
  let cleanupCount = 0
  let disposedCount = 0
  const plugin = createOpenCodeResourcePlugin({
    id: "native-output-test",
    selectExposure: () => ({ codemode: true, namespace: { name: "resource", description: "Resources" } }),
    createTools: () => ({ echo }),
    cleanup() { cleanupCount++ },
  })
  const cleanup = await plugin.setup({ session, tool: { transform(callback: (editor: unknown) => void) {
    callback({ namespace() {}, add(tool: NativeTool) { registered = tool } })
    return { dispose() { disposedCount++ } }
  } } })
  try {
    const tool = registered!
    expect(tool.output).toBeDefined()
    expect(tool.output!.safeParse(null).success).toBe(false)
    for (const text of ["", " ", "\n", "null", "false", "0", "{}", "[]", '{"id":"agent-resource:example000"}', "日本語😀"]) {
      const result = await tool.execute({ text }, context)
      expect(result).toEqual({ output: text, content: text })
      expect(tool.output!.parse(result.output)).toBe(text)
    }
    await expect(tool.execute({ text: "", extra: true }, context)).rejects.toThrow()
    await expect(tool.execute({ text: "" }, { ...context, signal: AbortSignal.abort(new Error("cancelled")) })).rejects.toThrow("cancelled")
  } finally { await cleanup?.() }
  await cleanup?.()
  expect(disposedCount).toBe(1)
  expect(cleanupCount).toBe(1)
  await expect(registered!.execute({ text: "" }, context)).rejects.toThrow("disposed")
})

test("native V2 registration failure rolls back Resource setup and rejects captured executors", async () => {
  let registered: NativeTool | undefined
  let cleaned = 0
  const failure = new Error("host registration failed")
  const plugin = createOpenCodeResourcePlugin({
    id: "native-rollback-test",
    createTools: () => ({ echo }),
    cleanup() { cleaned++ },
  })
  await expect(plugin.setup({ session, tool: { transform(callback: (editor: unknown) => void) {
    callback({ add(tool: NativeTool) { registered = tool } })
    throw failure
  } } })).rejects.toBe(failure)
  expect(cleaned).toBe(1)
  await expect(registered!.execute({ text: "" }, context)).rejects.toThrow("disposed")
})

test("native V2 cleanup drains the Resource owner even when unregistering fails", async () => {
  let cleaned = 0
  const plugin = createOpenCodeResourcePlugin({
    id: "native-dispose-test",
    createTools: () => ({ echo }),
    cleanup() { cleaned++ },
  })
  const cleanup = await plugin.setup({ session, tool: { transform(callback: (editor: unknown) => void) {
    callback({ add() {} })
    return { dispose() { throw new Error("host dispose failed") } }
  } } })
  await expect(Promise.resolve(cleanup?.())).rejects.toThrow("Resource V2 cleanup failed")
  expect(cleaned).toBe(1)
})
