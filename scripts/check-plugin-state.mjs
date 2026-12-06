import assert from "node:assert/strict"
import { resolve } from "node:path"
import { pathToFileURL } from "node:url"
import { inspectPlugin } from "./plugin-state.mjs"

const manifest = { name: "agents-resource", version: "0.1.15", main: "./src/plugin.ts" }
const root = resolve("example")
const source = { type: "package", target: "agents-resource@0.1.15", version: manifest.version }
const active = { id: manifest.name, source, features: { server: true }, state: { status: "active" } }
const inspect = (...entries) => inspectPlugin({ data: entries }, manifest, root)
assert.equal(inspect().status, "missing")
assert.equal(inspect(active).entry, active)
assert.equal(inspect({ ...active, state: { status: "pending" } }).status, "pending")
assert.throws(() => inspect(active, active), /Duplicate/)
assert.throws(() => inspect({ ...active, features: {} }), /server part/)
assert.throws(() => inspect({ ...active, source: { ...source, version: "0.1.14" } }), /does not match/)
assert.throws(() => inspect({ source, state: { status: "failed", error: "bad import" } }), /bad import/)
assert.throws(() => inspect({ source: { type: "local", path: pathToFileURL(resolve(root, manifest.main)).href }, state: { status: "failed", error: "bad local import" } }), /bad local import/)
assert.equal(inspect({ source: { type: "local", path: "relative" }, state: { status: "failed" } }).status, "missing")
assert.throws(() => inspectPlugin({}, manifest, root), /Unexpected/)
console.log("PASS: plugin inventory success, missing, failure, duplicate, stale npm version, and invalid-response checks")
