import { expect, test } from "bun:test"

import { createOpenCodeResourcePlugin } from "../src/adapter/opencode.ts"

test("OpenCode boundary exposes only normalized direct Session topology", async () => {
  const plugin = createOpenCodeResourcePlugin({
    id: "resource-test",
    createTools({ topology }) {
      return {
        probe: {
          description: "probe topology",
          args: {},
          async execute(_args, context) {
            const self = await topology.get(context.sessionID)
            const children = await topology.children(self.parentID ?? self.id)
            return JSON.stringify({
              id: self.id,
              parentID: self.parentID,
              children: children.map((child) => child.id),
              directory: context.directory,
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
        async children() {
          return {
            data: [
              { id: "session-child", parentID: "session-parent" },
              { id: "session-sibling", parentID: "session-parent" },
            ],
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
    children: ["session-child", "session-sibling"],
    directory: "/project",
  })
})
