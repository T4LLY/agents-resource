import { expect, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { pathToFileURL } from "node:url"

import { openResourceDatabase, withImmediateTransaction } from "../src/storage/database.js"

function pragmaInteger(database: ReturnType<typeof openResourceDatabase>, name: string): number {
  const row = database.query(`PRAGMA ${name}`).get() as Record<string, number>
  return Object.values(row)[0]!
}

test("independent writer contention waits for lock release and commits both writes", async () => {
  const root = await mkdtemp(join(tmpdir(), "agent-resource-contention-"))
  const databasePath = join(root, "resources.db")
  const database = openResourceDatabase(databasePath)
  const databaseModule = pathToFileURL(join(import.meta.dir, "../src/storage/database.ts")).href
  let child: ReturnType<typeof Bun.spawn> | undefined
  let childExited = false

  try {
    database.exec("CREATE TABLE contention_probe (writer TEXT PRIMARY KEY)")
    const worker = `
      const { openResourceDatabase } = await import(${JSON.stringify(databaseModule)});
      const database = openResourceDatabase(${JSON.stringify(databasePath)});
      database.exec("BEGIN IMMEDIATE");
      console.log("LOCKED " + database.query("PRAGMA busy_timeout").get().timeout);
      await Bun.sleep(300);
      database.query("INSERT INTO contention_probe(writer) VALUES (?)").run("child");
      database.exec("COMMIT");
      database.close();
    `
    child = Bun.spawn([process.execPath, "-e", worker], {
      stdout: "pipe",
      stderr: "pipe",
    })
    void child.exited.then(() => {
      childExited = true
    })

    const stdout = child.stdout
    if (stdout === undefined || typeof stdout === "number") {
      throw new Error("Lock holder did not expose a stdout stream")
    }
    const reader = stdout.getReader()
    let output = ""
    let ready = false
    while (!ready) {
      const chunk = await Promise.race([
        reader.read(),
        Bun.sleep(5_000).then(() => {
          throw new Error("Timed out waiting for child to acquire BEGIN IMMEDIATE lock")
        }),
      ])
      if (chunk.done) throw new Error(`Lock holder exited before readiness: ${output}`)
      output += new TextDecoder().decode(chunk.value)
      ready = output.includes("\n")
    }
    expect(output.trim()).toMatch(/^LOCKED \d+$/u)

    withImmediateTransaction(database, () => {
      database.query("INSERT INTO contention_probe(writer) VALUES (?)").run("parent")
    })

    const exitCode = await child.exited
    childExited = true
    expect(exitCode).toBe(0)
    expect(pragmaInteger(database, "busy_timeout")).toBe(5_000)
    expect(output.trim()).toBe("LOCKED 5000")
    expect(database.query("PRAGMA journal_mode").get()).toEqual({ journal_mode: "delete" })
    expect(database.query("SELECT writer FROM contention_probe ORDER BY writer").all()).toEqual([
      { writer: "child" },
      { writer: "parent" },
    ])
  } finally {
    if (child !== undefined && !childExited) {
      child.kill()
      await child.exited
    }
    database.close()
    await rm(root, { recursive: true, force: true })
  }
})
