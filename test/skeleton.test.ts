import { expect, test } from "bun:test"

import * as entrypoint from "../src/index.ts"

test("project entrypoint loads", () => {
  expect(entrypoint).toBeDefined()
})
