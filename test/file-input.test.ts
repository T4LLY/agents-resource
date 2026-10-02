import { expect, test } from "bun:test"
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

import type { Model2VecModel } from "../src/resource/semantic-id/model2vec.js"
import { PotionSemanticBaseGenerator } from "../src/resource/semantic-id/tags.js"
import { getResourceRecord, getResourceVersionRecord } from "../src/storage/repository.js"
import { openResourceDatabase } from "../src/storage/database.js"
import { createApplyResourceTool } from "../src/tools/apply.js"
import { createStoreResourceTool } from "../src/tools/store.js"
import { storeResource } from "../src/tools/store.js"

const countTokens = (source: string): number => Array.from(source).length

function model(): Model2VecModel {
  const tokens = ["node", "graph", "python", "resource"] as const
  return {
    modelID: "file-input-test-model",
    dimensions: 256,
    tokens,
    encode() {
      const output = new Float64Array(256)
      output[0] = 1
      return output
    },
    effectiveVocabularyVector(_tokenID, target) {
      target.fill(0)
      target[0] = 1
    },
  }
}

const topology = {
  async get(sessionID: string) {
    return { id: sessionID }
  },
  async children() {
    return []
  },
}

function dependencies(activeModel: Model2VecModel) {
  return {
    topology,
    countTokens,
    semanticIDs: new PotionSemanticBaseGenerator(activeModel),
    model: activeModel,
  }
}

async function makeDirectories() {
  const root = await mkdtemp(join(tmpdir(), "agent-resource-file-input-"))
  const directory = join(root, "session")
  const worktree = join(root, "worktree")
  await Promise.all([mkdir(directory), mkdir(worktree)])
  return { root, directory, worktree }
}

test("store and apply resolve relative file inputs from host directory, not worktree or CWD", async () => {
  const { root, directory, worktree } = await makeDirectories()
  const database = openResourceDatabase(":memory:")
  const activeModel = model()
  const deps = dependencies(activeModel)
  const store = createStoreResourceTool(database, deps)
  const apply = createApplyResourceTool(database, deps)
  const filename = `agent-resource-file-${crypto.randomUUID()}.txt`
  const exactBody = "# Session file\nUnicode: café 🌱\n"
  const diff = "@@ -1,2 +1,2 @@\n # Existing\n-old value\n+from session file\n"
  try {
    await writeFile(join(directory, filename), exactBody, "utf8")
    await writeFile(join(worktree, filename), "wrong worktree content", "utf8")

    const stored = JSON.parse(await store.execute(
      { scope: "self", file: filename },
      { sessionID: "A", directory, worktree },
    )) as { readonly id: string }
    expect(getResourceVersionRecord(database, stored.id, 1)?.body).toBe(exactBody)

    const seeded = await storeResource(database, "A", {
      scope: "self",
      content: "# Existing\nold value\n",
    }, deps)
    await writeFile(join(directory, filename), diff, "utf8")
    await writeFile(join(worktree, filename), "not a diff", "utf8")

    await apply.execute(
      { id: seeded.id, file: filename },
      { sessionID: "A", directory, worktree },
    )
    expect(getResourceVersionRecord(database, seeded.id, 2)?.body).toBe("# Existing\nfrom session file\n")
  } finally {
    database.close()
    await rm(root, { recursive: true, force: true })
  }
})

test("absolute file inputs work without directory, while invalid relative bases reject without writes", async () => {
  const { root, directory } = await makeDirectories()
  const database = openResourceDatabase(":memory:")
  const activeModel = model()
  const deps = dependencies(activeModel)
  const store = createStoreResourceTool(database, deps)
  const apply = createApplyResourceTool(database, deps)
  const absoluteFile = join(root, "absolute.txt")
  try {
    await writeFile(absoluteFile, "absolute content\n", "utf8")
    const absoluteStored = JSON.parse(await store.execute(
      { scope: "self", file: absoluteFile },
      { sessionID: "A" },
    )) as { readonly id: string }
    expect(getResourceVersionRecord(database, absoluteStored.id, 1)?.body).toBe("absolute content\n")

    const beforeCount = database.query("SELECT COUNT(*) AS count FROM resources").get() as { count: number }
    await expect(store.execute(
      { scope: "self", file: "   " },
      { sessionID: "A", directory },
    )).rejects.toThrow("file must be a non-empty path")
    for (const context of [
      { sessionID: "A" },
      { sessionID: "A", directory: "relative/session" },
      { sessionID: "A", directory: "" },
    ]) {
      await expect(store.execute(
        { scope: "self", file: `missing-${crypto.randomUUID()}.txt` },
        context,
      )).rejects.toThrow()
    }
    const afterCount = database.query("SELECT COUNT(*) AS count FROM resources").get() as { count: number }
    expect(afterCount.count).toBe(beforeCount.count)

    const seeded = await storeResource(database, "A", {
      scope: "self",
      content: "# Existing\nold value\n",
    }, deps)
    await expect(apply.execute(
      { id: seeded.id, file: "missing.diff" },
      { sessionID: "A" },
    )).rejects.toThrow("absolute host directory")
    await expect(apply.execute(
      { id: seeded.id, file: "missing.diff" },
      { sessionID: "A", directory: "relative/session" },
    )).rejects.toThrow("absolute host directory")
    expect(getResourceRecord(database, seeded.id)?.currentVersion).toBe(1)
    expect(getResourceVersionRecord(database, seeded.id, 2)).toBeUndefined()
    await expect(apply.execute(
      { id: seeded.id, file: "missing.diff" },
      { sessionID: "A", directory },
    )).rejects.toThrow()
    await expect(apply.execute(
      { id: seeded.id, file: "  " },
      { sessionID: "A", directory },
    )).rejects.toThrow("file must be a non-empty path")
    expect(getResourceRecord(database, seeded.id)?.currentVersion).toBe(1)
    expect(getResourceVersionRecord(database, seeded.id, 2)).toBeUndefined()

    const absoluteDiff = join(root, "absolute.diff")
    await writeFile(absoluteDiff, "@@ -1,2 +1,2 @@\n # Existing\n-old value\n+absolute update\n", "utf8")
    await apply.execute({ id: seeded.id, file: absoluteDiff }, { sessionID: "A" })
    expect(getResourceVersionRecord(database, seeded.id, 2)?.body).toBe("# Existing\nabsolute update\n")
  } finally {
    database.close()
    await rm(root, { recursive: true, force: true })
  }
})

test("Windows drive-relative file inputs reject without persisting mutations", async () => {
  if (process.platform !== "win32") return

  const { root, directory } = await makeDirectories()
  const database = openResourceDatabase(":memory:")
  const activeModel = model()
  const deps = dependencies(activeModel)
  const store = createStoreResourceTool(database, deps)
  const apply = createApplyResourceTool(database, deps)
  try {
    await expect(store.execute(
      { scope: "self", file: "C:notes.txt" },
      { sessionID: "A", directory },
    )).rejects.toThrow("Drive-relative file paths are not supported")
    expect(database.query("SELECT COUNT(*) AS count FROM resources").get()).toEqual({ count: 0 })

    const seeded = await storeResource(database, "A", {
      scope: "self",
      content: "# Existing\nold value\n",
    }, deps)
    await expect(apply.execute(
      { id: seeded.id, file: "C:notes.txt" },
      { sessionID: "A", directory },
    )).rejects.toThrow("Drive-relative file paths are not supported")
    expect(getResourceRecord(database, seeded.id)?.currentVersion).toBe(1)
    expect(getResourceVersionRecord(database, seeded.id, 2)).toBeUndefined()
  } finally {
    database.close()
    await rm(root, { recursive: true, force: true })
  }
})
