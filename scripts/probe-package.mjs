import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { copyFileSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { fileURLToPath } from "node:url"

const root = fileURLToPath(new URL("../", import.meta.url))
const manifest = JSON.parse(readFileSync(join(root, "package.json"), "utf8"))
const install = process.argv.includes("--install")
if (process.argv.slice(2).some((arg) => arg !== "--install")) throw new Error("Usage: node scripts/probe-package.mjs [--install]")
const temp = mkdtempSync(join(tmpdir(), "agents-resource-pack-"))

function run(executable, args, options = {}) {
  const result = spawnSync(executable, args, { encoding: "utf8", timeout: 180_000, ...options })
  if (result.error) throw result.error
  if (result.status !== 0) throw new Error(`${executable} failed (${result.status}): ${result.stderr ?? ""}\n${result.stdout ?? ""}`)
  return result.stdout
}

try {
  // npm is a .cmd shim on Windows. Only a fixed, argument-free shell command
  // is used there; paths are passed through cwd and environment, not shell text.
  const options = { cwd: root, env: { ...process.env, npm_config_pack_destination: temp } }
  const output = process.platform === "win32"
    ? run("npm pack --json --ignore-scripts", [], { ...options, shell: true })
    : run("npm", ["pack", "--json", "--ignore-scripts"], options)
  const [pack] = JSON.parse(output)
  assert.equal(pack.name, manifest.name)
  assert.equal(pack.version, manifest.version)
  const files = new Set(pack.files.map(({ path }) => path))
  assert.equal(manifest.license, "MIT")
  assert.ok(manifest.description?.trim(), "Missing package description")
  assert.equal(manifest.repository?.type, "git")
  assert.ok(manifest.repository?.url, "Missing package repository URL")
  for (const path of ["README.md", "LICENSE", "THIRD_PARTY_NOTICES.md", "docs/production-plugin-verification.md"]) {
    assert.ok(files.has(path), `Missing packed public documentation: ${path}`)
  }
  assert.equal(manifest.main, manifest.exports["."])
  assert.equal(manifest.exports["."], manifest.exports["./server"])
  for (const target of [manifest.main, ...Object.values(manifest.exports)]) {
    assert.ok(target.startsWith("./src/") && files.has(target.slice(2)), `Missing packed entrypoint: ${target}`)
  }
  for (const entry of readdirSync(join(root, "src"), { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue
    const path = resolve(entry.parentPath ?? entry.path, entry.name).slice(root.length).replaceAll("\\", "/")
    assert.ok(files.has(path), `Missing packed source: ${path}`)
  }
  assert.ok(![...files].some((path) => /^(?:test|scripts|openspec|node_modules|\.agentresource)\//u.test(path)), "Unexpected private files in archive")
  assert.ok(![...files].some((path) => /\.(?:safetensors|db|db-wal|db-shm)$/u.test(path)), "Unexpected model or database in archive")
  console.log(`PASS: archive ${pack.name}@${pack.version}, ${files.size} files, ${pack.size} bytes`)

  if (install) {
    // Independent consumer; no workspace symlinks or development dependencies.
    writeFileSync(join(temp, "package.json"), JSON.stringify({ private: true, type: "module", dependencies: { [manifest.name]: `file:./${pack.filename}` } }))
    copyFileSync(join(root, "scripts", "packed-consumer.mjs"), join(temp, "probe.mjs"))
    run("bun", ["install", "--production", "--ignore-scripts", "--no-progress"], { cwd: temp, stdio: "inherit" })
    run("bun", ["run", "probe.mjs"], { cwd: temp, stdio: "inherit" })
  } else {
    console.log("Archive only: use --install to validate an independent Bun consumer.")
  }
} finally {
  rmSync(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
}
