import { isAbsolute, resolve } from "node:path"

import type { ResourceToolExecutionContext } from "../adapter/opencode.js"

export function requireString(
  args: Readonly<Record<string, unknown>>,
  name: string,
  options: { readonly allowEmpty?: boolean } = {},
): string {
  const value = args[name]
  if (typeof value !== "string") throw new TypeError(`${name} must be a string`)
  if (options.allowEmpty !== true && value.length === 0) {
    throw new TypeError(`${name} must be non-empty`)
  }
  return value
}

export function optionalString(
  args: Readonly<Record<string, unknown>>,
  name: string,
  options: { readonly allowEmpty?: boolean } = {},
): string | undefined {
  if (args[name] === undefined) return undefined
  return requireString(args, name, options)
}

/** Resolve file arguments against the host session directory at the Tool boundary. */
export function resolveToolFilePath(
  file: string,
  directory: string | undefined,
): string {
  if (file.trim().length === 0) throw new TypeError("file must be a non-empty path")
  if (isAbsolute(file)) return file
  if (process.platform === "win32" && /^[A-Za-z]:/u.test(file)) {
    throw new TypeError("Drive-relative file paths are not supported")
  }
  if (directory === undefined || directory.length === 0 || !isAbsolute(directory)) {
    throw new TypeError("An absolute host directory is required for relative file paths")
  }
  return resolve(directory, file)
}

export function requireInteger(
  args: Readonly<Record<string, unknown>>,
  name: string,
  minimum: number,
): number {
  const value = args[name]
  if (typeof value !== "number" || !Number.isInteger(value) || value < minimum) {
    throw new RangeError(`${name} must be an integer greater than or equal to ${minimum}`)
  }
  return value
}

export function optionalInteger(
  args: Readonly<Record<string, unknown>>,
  name: string,
  minimum: number,
): number | undefined {
  if (args[name] === undefined) return undefined
  return requireInteger(args, name, minimum)
}

export function jsonResult(value: unknown): string {
  return JSON.stringify(value)
}

export function throwIfAborted(context: ResourceToolExecutionContext): void {
  context.abort?.throwIfAborted()
}

export async function runAbortable<T>(
  context: ResourceToolExecutionContext,
  operation: () => T | Promise<T>,
): Promise<T> {
  throwIfAborted(context)
  const result = await operation()
  throwIfAborted(context)
  return result
}
