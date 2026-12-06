import { expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, rmSync, symlinkSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"

import { createResourceOpenCodePlugin } from "../src/index.js"
import type { Model2VecModel } from "../src/resource/semantic-id/model2vec.js"
import { PotionSemanticBaseGenerator } from "../src/resource/semantic-id/tags.js"
import {
  openResourceDatabase,
  workspaceResourceDatabasePath,
} from "../src/storage/database.js"

function plugin() {
  const model: Model2VecModel = {
    modelID: "root-startup-test",
    embeddingFingerprint: "test-encoder-v1",
    dimensions: 256,
    tokens: ["resource"],
    encode() {
      const result = new Float64Array(256)
      result[0] = 1
      return result
    },
    effectiveVocabularyVector(_id, target) {
      target.fill(0)
      target[0] = 1
    },
  }
  return createResourceOpenCodePlugin({
    id: "root-startup-test",
    countTokens: (value) => value.length,
    model,
    semanticIDs: new PotionSemanticBaseGenerator(model),
    ranking: { rrfRankConstant: 60 },
  })
}

function seed(worktree: string, id: string, owner: string, rootID: string) {
  const path = workspaceResourceDatabasePath(worktree)
  mkdirSync(dirname(path), { recursive: true })
  const db = openResourceDatabase(path)
  try {
    db.query(
      "INSERT INTO resource_id_allocations(resource_id, prefix, ordinal) VALUES (?, ?, 0)",
    ).run(id, id)
    db.query("INSERT INTO spaces(kind, self_session_id) VALUES ('self', ?)").run(owner)
    const space = db.query(
      "SELECT id FROM spaces WHERE kind = 'self' AND self_session_id = ?",
    ).get(owner) as { id: number }
    db.query(
      "INSERT INTO resources(id, space_id, root_session_id, created_at, current_version) VALUES (?, ?, ?, ?, 1)",
    ).run(id, space.id, rootID, "2026-10-08T00:00:00Z")
    db.query(
      "INSERT INTO resource_versions(resource_id, version, raw_body, mime, version_created_at, tokens, lines) VALUES (?, 1, ?, 'text/markdown', ?, 1, 1)",
    ).run(id, new TextEncoder().encode(`# ${id}`), "2026-10-08T00:00:00Z")
  } finally {
    db.close()
  }
}

function resourceIDs(worktree: string): string[] {
  const db = openResourceDatabase(workspaceResourceDatabasePath(worktree))
  try {
    return (db.query("SELECT id FROM resources ORDER BY id").all() as { id: string }[])
      .map((row) => row.id)
  } finally {
    db.close()
  }
}

type V2Tool = {
  readonly name: string
  execute(args: Readonly<Record<string, unknown>>, context: {
    readonly sessionID: string
    readonly messageID: string
    readonly agent: string
  }): Promise<unknown>
}

async function startV2(
  instance: ReturnType<typeof plugin>,
  worktree: string,
  inspect: (sessionID: string) => Promise<{ id: string }>,
) {
  const tools = new Map<string, V2Tool>()
  const cleanup = await instance.setup({
    options: { codemode: true },
    session: {
      async get({ sessionID }: { sessionID: string }) {
        const session = await inspect(sessionID)
        return { ...session, location: { directory: worktree, workspaceID: "test" } }
      },
    },
    tool: {
      transform(callback: (input: {
        namespace(namespace: { name: string; description: string }): void
        add(tool: V2Tool): void
      }) => void) {
        callback({
          namespace(namespace) { expect(namespace.name).toBe("resource") },
          add(tool) { tools.set(tool.name, tool) },
        })
        return { dispose() {} }
      },
    },
  })
  return {
    cleanup,
    info(id: string) {
      const info = tools.get("info")
      if (info === undefined) throw new Error("info Tool is missing")
      return info.execute({ id: `agent-resource:${id}` }, { sessionID: "caller", messageID: "m", agent: "worker" })
    },
  }
}

test("v2 performs root cleanup before first Tool read and only once per workspace", async () => {
  const root = mkdtempSync(join(tmpdir(), "resource-root-startup-"))
  const worktree = join(root, "project")
  seed(worktree, "root-test-old000", "former-owner", "missing-root")
  seed(worktree, "root-test-live000", "caller", "caller")
  const inspections: string[] = []
  const instance = plugin()
  const started = await startV2(instance, worktree, async (sessionID) => {
    inspections.push(sessionID)
    if (sessionID === "missing-root") {
      throw { _tag: "Session.NotFoundError", sessionID }
    }
    return { id: sessionID }
  })
  try {
    await started.info("root-test-live000")
    expect(resourceIDs(worktree)).toEqual(["root-test-live000"])
    expect(inspections.filter((id) => id === "missing-root")).toHaveLength(1)
    await started.info("root-test-live000")
    expect(inspections.filter((id) => id === "missing-root")).toHaveLength(1)
  } finally {
    await started.cleanup?.()
    rmSync(root, { recursive: true, force: true })
  }
})

test("concurrent v2 Tools wait for the same first cleanup, including during disposal", async () => {
  const root = mkdtempSync(join(tmpdir(), "resource-root-race-"))
  const worktree = join(root, "project")
  seed(worktree, "root-test-old000", "former-owner", "missing-root")
  let signalInspection!: () => void
  let resumeInspection!: () => void
  const entered = new Promise<void>((resolve) => { signalInspection = resolve })
  const gate = new Promise<void>((resolve) => { resumeInspection = resolve })
  let missingCalls = 0
  const started = await startV2(plugin(), worktree, async (sessionID) => {
    if (sessionID === "missing-root") {
      missingCalls += 1
      signalInspection()
      await gate
      throw { _tag: "Session.NotFoundError", sessionID }
    }
    return { id: sessionID }
  })
  try {
    const first = started.info("root-test-old000").then(() => "success", () => "rejected")
    await entered
    const second = started.info("root-test-old000").then(() => "success", () => "rejected")
    let finished = false
    const closing = Promise.resolve(started.cleanup?.()).then(() => { finished = true })
    await Promise.resolve()
    expect(finished).toBe(false)
    expect(resourceIDs(worktree)).toEqual(["root-test-old000"])
    resumeInspection()
    expect(await first).toBe("rejected")
    expect(await second).toBe("rejected")
    await closing
    expect(missingCalls).toBe(1)
    expect(resourceIDs(worktree)).toEqual([])
  } finally {
    resumeInspection()
    await started.cleanup?.()
    rmSync(root, { recursive: true, force: true })
  }
})

test("v1 opens only accessed worktrees and checks their roots once", async () => {
  const root = mkdtempSync(join(tmpdir(), "resource-root-v1-"))
  const worktreeA = join(root, "a")
  const worktreeB = join(root, "b")
  seed(worktreeA, "root-test_old-a000", "former-a", "missing-a")
  seed(worktreeB, "root-test_old-b000", "former-b", "missing-b")
  const inspected: string[] = []
  const instance = plugin()
  const hooks = await instance.server({
    client: { session: { async get({ path }: { path: { id: string } }) {
      inspected.push(path.id)
      if (path.id.startsWith("missing-")) throw { status: 404 }
      return { data: { id: path.id } }
    } } },
  }) as {
    tool: Record<string, {
      execute(args: Record<string, unknown>, context: Record<string, unknown>): Promise<string>
    }>
    dispose(): Promise<void>
  }
  async function info(worktree: string) {
    return hooks.tool["resource"]!.execute({ action: "info", id: "agent-resource:root-test-unknown000" }, {
      sessionID: "caller", messageID: "m", agent: "worker",
      directory: worktree, worktree, abort: new AbortController().signal,
      metadata() {}, async ask() {},
    })
  }
  try {
    await expect(info(worktreeA)).rejects.toThrow()
    expect(resourceIDs(worktreeA)).toEqual([])
    expect(resourceIDs(worktreeB)).toEqual(["root-test_old-b000"])
    await expect(info(worktreeA)).rejects.toThrow()
    expect(inspected.filter((id) => id === "missing-a")).toHaveLength(1)
    await expect(info(worktreeB)).rejects.toThrow()
    expect(resourceIDs(worktreeB)).toEqual([])
    expect(inspected.filter((id) => id === "missing-b")).toHaveLength(1)
  } finally {
    await hooks.dispose()
    rmSync(root, { recursive: true, force: true })
  }
})


test("failed root cleanup can retry and successful initialization is not repeated", async () => {
  const root = mkdtempSync(join(tmpdir(), "resource-root-retry-"))
  const worktree = join(root, "project")
  seed(worktree, "root-test-old000", "former-owner", "missing-root")
  seed(worktree, "root-test-live000", "caller", "caller")
  const db = openResourceDatabase(workspaceResourceDatabasePath(worktree))
  db.exec(`CREATE TRIGGER fail_cleanup BEFORE DELETE ON resources
    BEGIN SELECT RAISE(ABORT, 'temporary cleanup failure'); END`)
  db.close()
  let missingCalls = 0
  const started = await startV2(plugin(), worktree, async (sessionID) => {
    if (sessionID === "missing-root") {
      missingCalls += 1
      throw { _tag: "Session.NotFoundError", sessionID }
    }
    return { id: sessionID }
  })
  try {
    await expect(started.info("root-test-live000")).rejects.toThrow("temporary cleanup failure")
    expect(resourceIDs(worktree)).toEqual(["root-test-live000", "root-test-old000"])
    const repair = openResourceDatabase(workspaceResourceDatabasePath(worktree))
    try {
      repair.exec("DROP TRIGGER fail_cleanup")
    } finally {
      repair.close()
    }
    await started.info("root-test-live000")
    expect(resourceIDs(worktree)).toEqual(["root-test-live000"])
    expect(missingCalls).toBe(2)
    await started.info("root-test-live000")
    expect(missingCalls).toBe(2)
  } finally {
    await started.cleanup?.()
    rmSync(root, { recursive: true, force: true })
  }
})

test("v1 workspace aliases share the same completed root cleanup", async () => {
  const root = mkdtempSync(join(tmpdir(), "resource-root-alias-"))
  const worktree = join(root, "project")
  const alias = join(root, "alias")
  seed(worktree, "root-test-live000", "caller", "caller")
  symlinkSync(worktree, alias, process.platform === "win32" ? "junction" : "dir")
  let inspections = 0
  const hooks = await plugin().server({
    client: { session: { async get({ path }: { path: { id: string } }) {
      inspections += 1
      return { data: { id: path.id } }
    } } },
  }) as {
    tool: Record<string, {
      execute(args: Record<string, unknown>, context: Record<string, unknown>): Promise<string>
    }>
    dispose(): Promise<void>
  }
  function info(path: string) {
    return hooks.tool["resource"]!.execute({ action: "info", id: "agent-resource:root-test-live000" }, {
      sessionID: "caller", messageID: "m", agent: "worker",
      directory: path, worktree: path, abort: new AbortController().signal,
      metadata() {}, async ask() {},
    })
  }
  try {
    await info(worktree)
    await info(alias)
    expect(inspections).toBe(1)
  } finally {
    await hooks.dispose()
    rmSync(root, { recursive: true, force: true })
  }
})
