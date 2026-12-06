import { spawnSync } from "node:child_process"
import { statSync } from "node:fs"
import { resolve, win32 } from "node:path"

function isFile(path) {
  return statSync(path, { throwIfNoEntry: false })?.isFile() ?? false
}

function envValue(env, name) {
  return Object.entries(env).find(([key]) => key.toLowerCase() === name.toLowerCase())?.[1]
}

// Resolve only external commands. A PowerShell alias/function in the calling
// session is not inherited by Node; its underlying path must be passed in.
export function resolveOpenCode(explicit, { platform = process.platform, env = process.env, exists = isFile } = {}) {
  if (platform !== "win32") return explicit ? resolve(explicit) : "opencode"
  if (explicit) {
    const path = win32.resolve(explicit)
    if (!exists(path)) throw new Error(`OpenCode executable not found: ${path}`)
    return path
  }
  for (const entry of (envValue(env, "PATH") ?? "").split(";")) {
    const directory = entry.trim().replace(/^"(.*)"$/u, "$1")
    if (!directory) continue
    for (const extension of [".exe", ".com", ".cmd", ".bat", ".ps1"]) {
      const candidate = win32.resolve(directory, `opencode${extension}`)
      if (exists(candidate)) return candidate
    }
  }
  throw new Error("OpenCode not found on PATH. In PowerShell run Get-Command opencode | Format-List CommandType,Source,Definition, then pass --executable with the actual file path (not an alias or function).")
}

const powershellScript = `
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
$arguments = @(ConvertFrom-Json -InputObject $env:AGENT_RESOURCE_PROBE_ARGS)
$global:LASTEXITCODE = 0
& $env:AGENT_RESOURCE_PROBE_EXE @arguments
if (-not $?) { if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }; exit 1 }
exit $LASTEXITCODE
`

export function buildInvocation(executable, args, { platform = process.platform, env = process.env } = {}) {
  const options = { encoding: "utf8", timeout: 15_000, windowsHide: true }
  if (platform !== "win32") return { executable, args, options }
  const extension = win32.extname(executable).toLowerCase()
  if (extension === ".cmd" || extension === ".bat") {
    // cmd needs a terminal, but never interpolate user paths or arguments into
    // shell source. Expand one level of environment variables inside quotes;
    // disable delayed expansion and reject characters that can break quoting.
    const values = [executable, ...args]
    if (values.some((value) => /["\r\n\0]/u.test(value))) {
      throw new Error("Unsafe argument for a Windows batch wrapper; use the native OpenCode executable instead")
    }
    const variables = Object.fromEntries(values.map((value, i) => [`AGENT_RESOURCE_PROBE_ARG_${i}`, value]))
    const command = `"${values.map((_, i) => `"%AGENT_RESOURCE_PROBE_ARG_${i}%"`).join(" ")}"`
    const systemRoot = envValue(env, "SystemRoot") ?? "C:\\Windows"
    return {
      executable: win32.join(systemRoot, "System32", "cmd.exe"),
      args: ["/d", "/s", "/v:off", "/c", command],
      options: { ...options, env: { ...env, ...variables }, windowsVerbatimArguments: true },
    }
  }
  if (extension === ".ps1") {
    const systemRoot = envValue(env, "SystemRoot") ?? "C:\\Windows"
    return {
      executable: win32.join(systemRoot, "System32", "WindowsPowerShell", "v1.0", "powershell.exe"),
      args: ["-NoLogo", "-NoProfile", "-NonInteractive", "-EncodedCommand", Buffer.from(powershellScript, "utf16le").toString("base64")],
      options: { ...options, env: { ...env, AGENT_RESOURCE_PROBE_EXE: executable, AGENT_RESOURCE_PROBE_ARGS: JSON.stringify(args) } },
    }
  }
  if (extension !== ".exe" && extension !== ".com") throw new Error(`Unsupported OpenCode command: ${executable}; use its native executable or a .cmd/.bat/.ps1 wrapper`)
  return { executable, args, options }
}

// The CLI reports either a bare version or a product-prefixed version,
// e.g. "opencode v2.4.4". Match the entire version, not a substring.
export function isOpenCodeV2(version) {
  return /^(?:opencode\s+)?v?2\.\d+\.\d+(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/u.test(version.trim())
}

export function invokeOpenCode(executable, args) {
  const invocation = buildInvocation(executable, args)
  const result = spawnSync(invocation.executable, invocation.args, invocation.options)
  if (result.error) {
    throw new Error(`Cannot launch OpenCode (${executable}): ${result.error.message}. Check Get-Command opencode or use --executable with the actual path.`, { cause: result.error })
  }
  if (result.status !== 0) throw new Error(`OpenCode (${executable}) exited ${result.status}: ${result.stderr ?? ""}\n${result.stdout ?? ""}`)
  return result.stdout.trim()
}
