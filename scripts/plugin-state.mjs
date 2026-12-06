import { isAbsolute, resolve } from "node:path"
import { fileURLToPath } from "node:url"

function localPath(value) {
  if (typeof value !== "string") return undefined
  try {
    const path = value.startsWith("file:") ? fileURLToPath(value) : value
    if (!isAbsolute(path)) return undefined
    const normalized = resolve(path)
    return process.platform === "win32" ? normalized.toLowerCase() : normalized
  } catch { return undefined }
}

export function inspectPlugin(response, manifest, packageRoot) {
  if (!Array.isArray(response?.data)) throw new Error("Unexpected plugin API response")
  const matches = response.data.filter((entry) => {
    if (entry.id === manifest.name) return true
    // Failed loads can have no ID. Match the exact expected npm target or
    // local entrypoint rather than overlooking their diagnostic.
    if (entry.id !== undefined && entry.id !== null) return false
    const source = entry.source
    if (source?.type === "package") {
      return source.target === manifest.name || source.target?.startsWith(`${manifest.name}@`)
    }
    if (source?.type !== "local") return false
    return [packageRoot, resolve(packageRoot, manifest.main)].some((path) => localPath(path) === localPath(source.path))
  })
  if (matches.length > 1) throw new Error("Duplicate Resource plugin entries")
  const entry = matches[0]
  if (!entry) return { status: "missing" }
  if (entry.state?.status === "failed") throw new Error(`Resource setup failed: ${entry.state.error ?? "unknown"}`)
  if (entry.state?.status !== "active") return { status: entry.state?.status ?? "unknown" }
  if (entry.id !== manifest.name || entry.features?.server !== true) throw new Error("Resource plugin has no active named server part")
  if (entry.source?.type === "package" &&
      (entry.source.target === manifest.name || entry.source.target?.startsWith(`${manifest.name}@`)) &&
      entry.source.version !== manifest.version) {
    throw new Error(`Active npm package version ${entry.source.version ?? "unknown"} does not match ${manifest.version}`)
  }
  return { status: "active", entry }
}
