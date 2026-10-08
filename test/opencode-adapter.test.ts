import { expect, test } from "bun:test"

import { createOpenCodeResourcePlugin } from "../src/adapter/opencode.ts"
import { ResourceSessionNotFoundError } from "../src/auth/authorize.js"
import type { SessionTopology } from "../src/auth/authorize.js"

test("OpenCode boundary keeps confirmed absence distinct from transient failures", async () => {
  let topology: SessionTopology | undefined
  const nativeFailure = new Error("transport unavailable")
  const plugin = createOpenCodeResourcePlugin({
    id: "resource-missing-session-test",
    createTools(host) {
      topology = host.topology
      return {}
    },
  })
  const cleanup = await plugin.setup({
    session: {
      async get({ sessionID }: { readonly sessionID: string }) {
        if (sessionID === "deleted") {
          throw { _tag: "Session.NotFoundError", sessionID }
        }
        if (sessionID === "offline") throw nativeFailure
        return { id: sessionID, location: { directory: "/work" } }
      },
    },
    tool: {
      transform(callback: (editor: { add(tool: unknown): void }) => void) {
        callback({ add() {} })
        return { dispose() {} }
      },
    },
  })
  try {
    expect(topology).toBeDefined()
    await expect(topology!.get("deleted")).rejects.toMatchObject({
      name: "ResourceSessionNotFoundError", sessionID: "deleted",
    })
    await expect(topology!.get("deleted")).rejects.toBeInstanceOf(ResourceSessionNotFoundError)
    await expect(topology!.get("offline")).rejects.toBe(nativeFailure)
  } finally {
    await cleanup?.()
  }
})

test("OpenCode boundary uses normalized Session inspection on v1", async () => {
  const plugin = createOpenCodeResourcePlugin({
    id: "resource-test",
    createTools({ topology }) {
      return {
        probe: {
          description: "probe topology",
          args: {},
          async execute(_args, context) {
            const self = await topology.get(context.sessionID)
            return JSON.stringify({
              id: self.id,
              parentID: self.parentID,
              directory: context.directory,
              worktree: context.worktree,
            })
          },
        },
      }
    },
  })

  const hooks = (await plugin.server({
    client: {
      session: {
        async get() {
          return {
            data: {
              id: "session-child",
              parentID: "session-parent",
              directory: "/host-only",
              workspaceID: "workspace-host-only",
            },
          }
        },
      },
    },
  })) as {
    readonly tool?: Readonly<
      Record<
        string,
        {
          execute(
            args: Readonly<Record<string, unknown>>,
            context: {
              sessionID: string
              messageID: string
              agent: string
              directory: string
              worktree: string
              abort: AbortSignal
              metadata(input: unknown): void
              ask(input: unknown): Promise<void>
            },
          ): Promise<string>
        }
      >
    >
  }

  const abort = new AbortController().signal
  const output = await hooks.tool?.["probe"]?.execute(
    {},
    {
      sessionID: "session-child",
      messageID: "message-1",
      agent: "worker",
      directory: "/project",
      worktree: "/project",
      abort,
      metadata() {},
      async ask() {},
    },
  )

  expect(JSON.parse(output ?? "null")).toEqual({
    id: "session-child",
    parentID: "session-parent",
    directory: "/project",
    worktree: "/project",
  })
})

test("OpenCode v2 setup registers tools and resolves workspace root from Session inspection", async () => {
  const plugin = createOpenCodeResourcePlugin({
    id: "resource-v2-test",
    createTools({ topology }) {
      return {
        probe: {
          description: "probe v2 context",
          args: {},
          async execute(_args, context) {
            const self = await topology.get(context.sessionID)
            return JSON.stringify({
              id: self.id,
              parentID: self.parentID,
              directory: context.directory,
              worktree: context.worktree,
            })
          },
        },
      }
    },
  })

  let registered:
    | {
        execute(
          args: Readonly<Record<string, unknown>>,
          context: {
            sessionID: string
            messageID: string
            agent: string
            id: string
          },
        ): Promise<{ readonly content?: string }>
      }
    | undefined

  const cleanup = await plugin.setup({
    session: {
      async get({ sessionID }: { readonly sessionID: string }) {
        return {
          id: sessionID,
          parentID: "session-parent",
          location: { directory: "/v2-worktree", workspaceID: "workspace-v2" },
        }
      },
    },
    tool: {
      transform(callback: (editor: { add(tool: typeof registered): void }) => void) {
        callback({
          add(tool) {
            registered = tool
          },
        })
        return { dispose() {} }
      },
    },
  })

  expect(registered).toBeDefined()
  const result = await registered!.execute(
    {},
    {
      sessionID: "session-child",
      messageID: "message-v2",
      agent: "worker",
      id: "probe",
    },
  )

  expect(JSON.parse(result.content ?? "null")).toEqual({
    id: "session-child",
    parentID: "session-parent",
    directory: "/v2-worktree",
    worktree: "/v2-worktree",
  })

  await cleanup?.()
})

test("OpenCode v1 dispose awaits lifecycle cleanup with the frozen createTools host", async () => {
  let toolsHost: unknown
  let cleanupHost: unknown
  let cleanupCalls = 0
  let cleanupFinished = false
  let releaseCleanup!: () => void
  const cleanupGate = new Promise<void>((resolve) => {
    releaseCleanup = resolve
  })
  const plugin = createOpenCodeResourcePlugin({
    id: "resource-v1-lifecycle-test",
    createTools(host) {
      toolsHost = host
      return {}
    },
    async cleanup(host) {
      cleanupCalls += 1
      cleanupHost = host
      await cleanupGate
      cleanupFinished = true
    },
  })

  const hooks = await plugin.server({
    client: {
      session: {
        async get() {
          return { data: { id: "session-A" } }
        },
      },
    },
  }) as { readonly dispose?: () => Promise<void> }

  expect(toolsHost).toBeDefined()
  expect(Object.isFrozen(toolsHost)).toBe(true)
  expect(hooks.dispose).toBeFunction()
  let disposeFinished = false
  const disposing = hooks.dispose!().then(() => {
    disposeFinished = true
  })
  await Promise.resolve()
  expect(disposeFinished).toBe(false)
  releaseCleanup()
  await disposing
  expect(cleanupFinished).toBe(true)
  await hooks.dispose!()
  expect(cleanupHost).toBe(toolsHost)
  expect(cleanupCalls).toBe(1)
})

test("OpenCode v2 setup cleanup awaits lifecycle cleanup with the frozen createTools host", async () => {
  let toolsHost: unknown
  let cleanupHost: unknown
  let cleanupCalls = 0
  let cleanupFinished = false
  let releaseCleanup!: () => void
  const cleanupGate = new Promise<void>((resolve) => {
    releaseCleanup = resolve
  })
  const plugin = createOpenCodeResourcePlugin({
    id: "resource-v2-lifecycle-test",
    createTools(host) {
      toolsHost = host
      return {}
    },
    async cleanup(host) {
      cleanupCalls += 1
      cleanupHost = host
      await cleanupGate
      cleanupFinished = true
    },
  })

  const cleanup = await plugin.setup({
    session: {
      async get({ sessionID }: { readonly sessionID: string }) {
        return {
          id: sessionID,
          location: { directory: "/v2-worktree", workspaceID: "workspace-v2" },
        }
      },
    },
    tool: {
      transform(callback: (editor: { add(tool: unknown): void }) => void) {
        callback({ add() {} })
        return { dispose() {} }
      },
    },
  })

  expect(toolsHost).toBeDefined()
  expect(Object.isFrozen(toolsHost)).toBe(true)
  expect(cleanup).toBeFunction()
  let cleanupCallFinished = false
  const cleaning = Promise.resolve(cleanup!()).then(() => {
    cleanupCallFinished = true
  })
  await Promise.resolve()
  expect(cleanupCallFinished).toBe(false)
  releaseCleanup()
  await cleaning
  expect(cleanupFinished).toBe(true)
  expect(cleanupHost).toBe(toolsHost)
  expect(cleanupCalls).toBe(1)
})
