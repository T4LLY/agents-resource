import { expect, test } from "bun:test"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { openResourceDatabase, withImmediateTransaction } from "../src/storage/database.js"
import { readRow, readRows, runStatement } from "../src/storage/statement.js"

test("scoped statements release file handles beyond the Bun query cache limit and on errors", () => {
  const root = mkdtempSync(join(tmpdir(), "resource-statement-lifecycle-"))
  const database = openResourceDatabase(join(root, "resources.db"))
  try {
    database.exec("CREATE TABLE statement_probe (id INTEGER PRIMARY KEY)")
    withImmediateTransaction(database, () => {
      for (let index = 0; index < 40; index += 1) {
        expect(runStatement(database, `INSERT INTO statement_probe VALUES (?) /* ${index} */`, index).changes).toBe(1)
        expect(readRow(database, `SELECT id FROM statement_probe WHERE id = ? /* ${index} */`, index)).toEqual({ id: index })
        expect(readRows(database, `SELECT id FROM statement_probe WHERE id = ? /* rows ${index} */`, index)).toEqual([{ id: index }])
      }
      expect(() => runStatement(database, "INSERT INTO statement_probe VALUES (?)", 0)).toThrow()
    })
    expect(readRow(database, "SELECT count(*) AS total FROM statement_probe")).toEqual({ total: 40 })
  } finally {
    // Strict SQLite close detects leaked statements on POSIX as well as Windows.
    database.close(true)
    rmSync(root, { recursive: true, force: true })
  }
})
