import { expect, test } from "bun:test"

import { createOpenCodeResourcePlugin } from "../src/adapter/opencode.ts"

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
