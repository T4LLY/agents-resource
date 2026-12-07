import { expect, test } from "bun:test"
import { mkdtempSync } from "node:fs"
import { rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { createResourceOpenCodePlugin } from "../src/index.js"
import type { Model2VecModel } from "../src/resource/semantic-id/model2vec.js"
import { PotionSemanticBaseGenerator } from "../src/resource/semantic-id/tags.js"

const names = [
  "store", "apply", "diff", "get", "info", "sections", "slice", "lines",
  "search", "query", "like", "help",
]

function plugin() {
  const model: Model2VecModel = {
    modelID: "namespace-test-model",
    embeddingFingerprint: "test-encoder-v1",
    dimensions: 256,
    tokens: ["node", "graph", "python", "resource"],
    encode() {
      const vector = new Float64Array(256)
      vector[0] = 1
      return vector
    },
    effectiveVocabularyVector(tokenID, target) {
      target.fill(0)
      target[tokenID] = 1
    },
  }
  return createResourceOpenCodePlugin({
    id: "resource-namespace-test",
    countTokens: (source) => Array.from(source).length,
    semanticIDs: new PotionSemanticBaseGenerator(model),
    model,
    ranking: { rrfRankConstant: 60 },
  })
}

interface V2Tool {
  readonly name: string
  readonly options?: { readonly namespace?: string; readonly codemode?: boolean }
  execute(
    args: Readonly<Record<string, unknown>>,
    context: { readonly sessionID: string; readonly messageID: string; readonly agent: string },
  ): Promise<{ readonly content?: string; readonly output?: string }>
}

test("Resource V1 defaults to one flat direct tool", async () => {
  const instance = plugin()
  const hooks = await instance.server({
    client: { session: { async get() { return { data: { id: "A" } } } } },
  }) as {
    readonly tool: Readonly<Record<string, unknown>>
    dispose(): Promise<void>
  }
  try {
    expect(Object.keys(hooks.tool)).toEqual(["resource"])
    expect(Object.keys(hooks.tool)).not.toContain("resource_store")
  } finally {
    await hooks.dispose()
  }
})

test("Resource V2 explicit Code Mode registers and executes twelve namespaced tools", async () => {
  const root = mkdtempSync(join(tmpdir(), "agent-resource-namespace-"))
  const instance = plugin()
  const tools = new Map<string, V2Tool>()
  let namespaceCalls = 0
  let disposed = false
  let namespace = ""
  try {
    const cleanup = await instance.setup({
      options: { codemode: true },
      session: {
        async get({ sessionID }: { readonly sessionID: string }) {
          return { id: sessionID, location: { directory: root, workspaceID: "namespace-test" } }
        },
      },
      tool: {
        transform(callback: (editor: {
          namespace(namespace: { name: string; description: string }): void
          add(tool: V2Tool): void
        }) => void) {
          callback({
            namespace(value) {
              namespaceCalls += 1
              namespace = value.name
              expect(value).toEqual({
                name: "resource", description: "Session-scoped Resource tools",
              })
            },
            add(tool) {
              expect(tool.options).toEqual({ namespace: "resource", codemode: true })
              const registeredName = `${namespace}_${tool.name}`
              expect(tools.has(registeredName)).toBe(false)
              tools.set(registeredName, tool)
            },
          })
          return {
            dispose() {
              disposed = true
              tools.clear()
            },
          }
        },
      },
    })
    try {
      expect(namespaceCalls).toBe(1)
      expect([...tools.keys()].sort()).toEqual(names.map((name) => `resource_${name}`).sort())
      const context = { sessionID: "A", messageID: "message-A", agent: "worker" }
      const help = await tools.get("resource_help")!.execute({ topic: "scope" }, context)
      expect(help.content).toContain("TOPIC: scope")
      expect(help.output).toBe(help.content)
      const stored = await tools.get("resource_store")!.execute(
        { scope: "self", content: "# Resource\nContents\n" }, context,
      )
      expect(stored.output).toBe(stored.content)
      const resource = JSON.parse(stored.output ?? "null") as { readonly id: string; readonly version: number }
      expect(resource.version).toBe(1)
      expect(resource.id).toMatch(/^agent-resource:/u)
      const result = await tools.get("resource_get")!.execute({ id: resource.id }, context)
      expect(result.content).toBe("# Resource\nContents\n")
      expect(result.output).toBe(result.content)
      // The same registered executor serves any host exposure of the method.
      // This checks the plugin boundary, not actual host permission filtering.
      await expect(tools.get("resource_get")!.execute({ id: resource.id }, { ...context, sessionID: "B" })).rejects.toThrow("not accessible")
      for (const name of ["lines", "slice"]) {
        const empty = await tools.get(`resource_${name}`)!.execute({ id: resource.id, offset: 99999, limit: 1 }, context)
        expect(empty).toEqual({ output: "", content: "" })
      }
    } finally {
      await cleanup?.()
    }
    expect(disposed).toBe(true)
    expect(tools.size).toBe(0)
  } finally {
    Bun.gc(true)
    await rm(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 })
  }
})

test("Resource V2 fails closed if native namespaces are absent", async () => {
  const instance = plugin()
  const namesWithoutNamespace: string[] = []
  let setupError: unknown
  try {
    await instance.setup({
      options: { codemode: true },
      session: {
        async get({ sessionID }: { readonly sessionID: string }) {
          return { id: sessionID, location: { directory: "/test", workspaceID: "test" } }
        },
      },
      tool: {
        transform(callback: (editor: { add(tool: V2Tool): void }) => void) {
          callback({ add(tool) { namesWithoutNamespace.push(tool.name) } })
          return { dispose() {} }
        },
      },
    })
  } catch (error) {
    setupError = error
  }
  expect(setupError).toBeInstanceOf(Error)
  expect((setupError as Error).message).toBe("OpenCode v2 ToolEditor.namespace is unavailable")
  expect(namesWithoutNamespace).toEqual([])
})
