import { expect, spyOn, test } from "bun:test"
import { existsSync, mkdtempSync } from "node:fs"
import { rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

import type { Database } from "bun:sqlite"

import { createResourceOpenCodePlugin } from "../src/index.js"
import type { Model2VecModel } from "../src/resource/semantic-id/model2vec.js"
import { PotionSemanticBaseGenerator } from "../src/resource/semantic-id/tags.js"
import { WorkspaceResourceDatabases } from "../src/storage/database.js"

const countTokens = (source: string): number => Array.from(source).length

function model(): Model2VecModel {
  const tokens = ["node", "graph", "python", "resource"] as const
  return {
    modelID: "lifecycle-test-model",
    embeddingFingerprint: "test-encoder-v1",
    dimensions: 256,
    tokens,
    encode() {
      const output = new Float64Array(256)
      output[0] = 1
      return output
    },
    effectiveVocabularyVector(tokenID, target) {
      target.fill(0)
      target[tokenID] = 1
    },
  }
}

function v1Host() {
  return {
    client: {
      session: {
        async get() {
          return { data: { id: "session-A" } }
        },
      },
    },
  }
}

type V1Hooks = {
  readonly tool: Readonly<Record<string, {
    execute(
      args: Readonly<Record<string, unknown>>,
      context: {
        readonly sessionID: string
        readonly directory: string
        readonly worktree: string
        readonly messageID: string
        readonly agent: string
        readonly abort: AbortSignal
        metadata(input: unknown): void
        ask(input: unknown): Promise<void>
      },
    ): Promise<string>
  }>>
  readonly dispose: () => Promise<void>
}

type V2StoreTool = {
  readonly name: string
  execute(
    args: Readonly<Record<string, unknown>>,
    context: {
      readonly sessionID: string
      readonly messageID: string
      readonly agent: string
    },
  ): Promise<{ readonly content?: string }>
}

async function storeInWorktree(
  hooks: V1Hooks,
  worktree: string,
  content: string,
): Promise<void> {
  await hooks.tool["resource"]!.execute(
    { action: "store", scope: "self", content },
    {
      sessionID: "session-A",
      directory: worktree,
      worktree,
      messageID: "message",
      agent: "worker",
      abort: new AbortController().signal,
      metadata() {},
      async ask() {},
    },
  )
}

async function setupV2Store(
  plugin: ReturnType<typeof createResourceOpenCodePlugin>,
  worktree: string,
  beforeSessionRead?: () => Promise<void>,
) {
  let storeTool: V2StoreTool | undefined
  const cleanup = await plugin.setup({
    options: { codemode: true },
    session: {
      async get({ sessionID }: { readonly sessionID: string }) {
        await beforeSessionRead?.()
        return {
          id: sessionID,
          location: { directory: worktree, workspaceID: `workspace-${worktree}` },
        }
      },
    },
    tool: {
      transform(callback: (editor: {
        namespace(namespace: { name: string; description: string }): void
        add(tool: V2StoreTool): void
      }) => void) {
        callback({
          namespace(namespace) { expect(namespace.name).toBe("resource") },
          add(tool) {
            if (tool.name === "store") storeTool = tool
          },
        })
        return { dispose() {} }
      },
    },
  })

  return {
    cleanup,
    async store(content: string) {
      if (storeTool === undefined) throw new Error("v2 store tool was not registered")
      return storeTool.execute(
        { scope: "self", content },
        { sessionID: "session-A", messageID: "message", agent: "worker" },
      )
    },
  }
}

test("OpenCode v1 disposal closes only its setup-scoped worktree databases", async () => {
  const root = mkdtempSync(join(tmpdir(), "agent-resource-lifecycle-"))
  const worktreeA = join(root, "worktree-a")
  const worktreeB = join(root, "worktree-b")
  const activeModel = model()
  const handles: Database[] = []
  const originalGet = WorkspaceResourceDatabases.prototype.get
  const getSpy = spyOn(WorkspaceResourceDatabases.prototype, "get").mockImplementation(
    function (this: WorkspaceResourceDatabases, worktree: string) {
      const database = originalGet.call(this, worktree)
      if (!handles.includes(database)) handles.push(database)
      return database
    },
  )
  const plugin = createResourceOpenCodePlugin({
    id: "resource-lifecycle-e2e",
    countTokens,
    semanticIDs: new PotionSemanticBaseGenerator(activeModel),
    model: activeModel,
    ranking: { rrfRankConstant: 60 },
  })
  let hooksA: V1Hooks | undefined
  let hooksB: V1Hooks | undefined
  let hooksUnused: V1Hooks | undefined

  try {
    hooksA = await plugin.server(v1Host()) as V1Hooks
    hooksB = await plugin.server(v1Host()) as V1Hooks
    hooksUnused = await plugin.server(v1Host()) as V1Hooks

    await storeInWorktree(hooksA, worktreeA, "# Alpha\ninstance A\n")
    await storeInWorktree(hooksB, worktreeB, "# Beta\ninstance B\n")
    expect(handles).toHaveLength(2)
    const [databaseA, databaseB] = handles
    expect(databaseA).toBeDefined()
    expect(databaseB).toBeDefined()

    await hooksA.dispose()
    expect(() => databaseA!.query("SELECT 1").get()).toThrow()
    expect(databaseB!.query("SELECT 1 AS open").get()).toEqual({ open: 1 })

    await storeInWorktree(hooksB, worktreeB, "# Gamma\ninstance B remains live\n")
    expect(handles).toHaveLength(2)
    expect(handles[1]).toBe(databaseB)

    await hooksUnused.dispose()
    expect(handles).toHaveLength(2)
    expect(databaseB!.query("SELECT 1 AS open").get()).toEqual({ open: 1 })

    await hooksB.dispose()
    expect(() => databaseB!.query("SELECT 1").get()).toThrow()
  } finally {
    await Promise.allSettled([
      ...(hooksA === undefined ? [] : [hooksA.dispose()]),
      ...(hooksB === undefined ? [] : [hooksB.dispose()]),
      ...(hooksUnused === undefined ? [] : [hooksUnused.dispose()]),
    ])
    getSpy.mockRestore()
    for (const database of handles) {
      try {
        database.close()
      } catch {
        // A lifecycle cleanup may already have closed this handle.
      }
    }
    Bun.gc(true)
    await rm(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 })
  }
})

test("OpenCode v2 cleanup closes only its setup-scoped worktree databases", async () => {
  const root = mkdtempSync(join(tmpdir(), "agent-resource-lifecycle-v2-"))
  const worktreeA = join(root, "worktree-a")
  const worktreeB = join(root, "worktree-b")
  const activeModel = model()
  const handles: Database[] = []
  const originalGet = WorkspaceResourceDatabases.prototype.get
  const getSpy = spyOn(WorkspaceResourceDatabases.prototype, "get").mockImplementation(
    function (this: WorkspaceResourceDatabases, worktree: string) {
      const database = originalGet.call(this, worktree)
      if (!handles.includes(database)) handles.push(database)
      return database
    },
  )
  const plugin = createResourceOpenCodePlugin({
    id: "resource-lifecycle-v2-e2e",
    countTokens,
    semanticIDs: new PotionSemanticBaseGenerator(activeModel),
    model: activeModel,
    ranking: { rrfRankConstant: 60 },
  })
  let setupA: Awaited<ReturnType<typeof setupV2Store>> | undefined
  let setupB: Awaited<ReturnType<typeof setupV2Store>> | undefined

  try {
    setupA = await setupV2Store(plugin, worktreeA)
    setupB = await setupV2Store(plugin, worktreeB)
    await setupA.store("# Alpha\nv2 instance A\n")
    await setupB.store("# Beta\nv2 instance B\n")
    expect(handles).toHaveLength(2)
    const [databaseA, databaseB] = handles
    expect(databaseA).toBeDefined()
    expect(databaseB).toBeDefined()

    await setupA.cleanup?.()
    expect(() => databaseA!.query("SELECT 1").get()).toThrow()
    expect(databaseB!.query("SELECT 1 AS open").get()).toEqual({ open: 1 })

    await setupB.store("# Gamma\nv2 instance B remains live\n")
    expect(handles).toHaveLength(2)
    expect(handles[1]).toBe(databaseB)

    await setupB.cleanup?.()
    expect(() => databaseB!.query("SELECT 1").get()).toThrow()
  } finally {
    await Promise.allSettled([
      ...(setupA === undefined ? [] : [Promise.resolve(setupA.cleanup?.())]),
      ...(setupB === undefined ? [] : [Promise.resolve(setupB.cleanup?.())]),
    ])
    getSpy.mockRestore()
    for (const database of handles) {
      try {
        database.close()
      } catch {
        // A lifecycle cleanup may already have closed this handle.
      }
    }
    Bun.gc(true)
    await rm(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 })
  }
})

test("OpenCode v2 pending worktree inspection cannot open a database after cleanup", async () => {
  const root = mkdtempSync(join(tmpdir(), "agent-resource-lifecycle-pending-v2-"))
  const worktree = join(root, "worktree-a")
  const activeModel = model()
  const plugin = createResourceOpenCodePlugin({
    id: "resource-lifecycle-pending-v2",
    countTokens,
    semanticIDs: new PotionSemanticBaseGenerator(activeModel),
    model: activeModel,
    ranking: { rrfRankConstant: 60 },
  })
  let releaseInspection!: () => void
  let inspectionStarted!: () => void
  const inspectionGate = new Promise<void>((resolve) => { releaseInspection = resolve })
  const started = new Promise<void>((resolve) => { inspectionStarted = resolve })
  const setup = await setupV2Store(plugin, worktree, async () => {
    inspectionStarted()
    await inspectionGate
  })

  try {
    const pending = setup.store("# Too late\nThis must not persist\n")
    await started
    await setup.cleanup?.()
    releaseInspection()
    await expect(pending).rejects.toThrow("Resource plugin setup is disposed")
    expect(existsSync(join(worktree, ".agentresource", "resources.db"))).toBe(false)
  } finally {
    releaseInspection()
    await setup.cleanup?.()
    Bun.gc(true)
    await rm(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 })
  }
})


test("disposal waits for a Tool already inside store before closing its database", async () => {
  const root = mkdtempSync(join(tmpdir(), "agent-resource-lifecycle-active-"))
  const worktree = join(root, "worktree")
  const activeModel = model()
  let entered!: () => void
  let release!: () => void
  const started = new Promise<void>((resolve) => { entered = resolve })
  const gate = new Promise<void>((resolve) => { release = resolve })
  const plugin = createResourceOpenCodePlugin({
    id: "resource-lifecycle-active",
    countTokens,
    semanticIDs: new PotionSemanticBaseGenerator(activeModel),
    model: activeModel,
    ranking: { rrfRankConstant: 60 },
  })
  const hooks = await plugin.server({
    client: { session: { async get() {
      entered()
      await gate
      return { data: { id: "session-A" } }
    } } },
  }) as V1Hooks
  let closing: Promise<void> | undefined
  const pending = storeInWorktree(hooks, worktree, "# In flight\n")
  // Attach an outcome handler immediately, including when the old implementation fails.
  const outcome = pending.then(() => "success", (error: unknown) => error)
  try {
    await started
    let finished = false
    closing = Promise.resolve(hooks.dispose()).then(() => { finished = true })
    await Promise.resolve()
    expect(finished).toBe(false)
    // Release the already-admitted Tool; it must complete before disposal.
    release()
    expect(await outcome).toBe("success")
    await closing
    await expect(storeInWorktree(hooks, worktree, "# Too late\n")).rejects.toThrow()
  } finally {
    release()
    await outcome
    await (closing ?? hooks.dispose())
    Bun.gc(true)
    await rm(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 })
  }
})
