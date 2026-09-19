import type { TokenCounter } from "../resource/model.js"
import { containsLiteralCaseInsensitive } from "./literal.js"

export interface JsonStructuralHit {
  readonly path: string
  readonly tokens: number
}

function serialized(value: unknown): string {
  const result = JSON.stringify(value)
  if (result === undefined) throw new TypeError("JSON value is not serializable")
  return result
}

function requireTokenCount(value: number): number {
  if (!Number.isInteger(value) || value < 0) {
    throw new TypeError("TokenCounter must return a non-negative integer")
  }
  return value
}

function propertyPath(parent: string, key: string): string {
  return `${parent}[${JSON.stringify(key)}]`
}

function arrayPath(parent: string, index: number): string {
  return `${parent}[${index}]`
}

function scalarSearchText(value: unknown): string | undefined {
  if (value === null) return "null"
  switch (typeof value) {
    case "string":
      return value
    case "number":
    case "boolean":
      return String(value)
    default:
      return undefined
  }
}

/** Search JSON keys and scalar values without matching object/array serialization. */
export function searchJsonStructural(
  source: string,
  query: string,
  countTokens: TokenCounter,
  maxHits = 10,
): readonly JsonStructuralHit[] {
  if (query.length === 0) throw new TypeError("search query must be non-empty")
  if (!Number.isInteger(maxHits) || maxHits < 1) throw new RangeError("maxHits must be positive")

  const root = JSON.parse(source) as unknown
  if (root === null || typeof root !== "object") {
    throw new TypeError("Stored JSON Resource must contain an object or array")
  }

  const hits: JsonStructuralHit[] = []
  const seen = new Set<string>()

  const add = (path: string, value: unknown): void => {
    if (hits.length >= maxHits || seen.has(path)) return
    seen.add(path)
    hits.push(
      Object.freeze({
        path,
        tokens: requireTokenCount(countTokens(serialized(value))),
      }),
    )
  }

  const visit = (value: unknown, path: string): void => {
    if (hits.length >= maxHits) return

    if (Array.isArray(value)) {
      for (let index = 0; index < value.length && hits.length < maxHits; index += 1) {
        const childPath = arrayPath(path, index)
        const child = value[index]
        const scalar = scalarSearchText(child)
        if (scalar !== undefined && containsLiteralCaseInsensitive(scalar, query)) {
          add(childPath, child)
        }
        if (child !== null && typeof child === "object") visit(child, childPath)
      }
      return
    }

    if (value !== null && typeof value === "object") {
      for (const [key, child] of Object.entries(value)) {
        if (hits.length >= maxHits) break
        const childPath = propertyPath(path, key)
        if (containsLiteralCaseInsensitive(key, query)) add(childPath, child)
        const scalar = scalarSearchText(child)
        if (scalar !== undefined && containsLiteralCaseInsensitive(scalar, query)) {
          add(childPath, child)
        }
        if (child !== null && typeof child === "object") visit(child, childPath)
      }
    }
  }

  visit(root, ".")
  return Object.freeze(hits)
}

function parseQuotedKey(path: string, start: number): { readonly key: string; readonly next: number } {
  let index = start + 1
  let escaped = false
  while (index < path.length) {
    const character = path[index]
    if (!escaped && character === '"') {
      const literal = path.slice(start, index + 1)
      const key = JSON.parse(literal) as unknown
      if (typeof key !== "string") throw new TypeError("JSON path key is invalid")
      return { key, next: index + 1 }
    }
    if (!escaped && character === "\\") escaped = true
    else escaped = false
    index += 1
  }
  throw new TypeError("JSON path contains an unterminated key")
}

/** Resolve the stable jq-compatible subset emitted by searchJsonStructural. */
export function getJsonPathValue(source: string, path: string): unknown {
  if (path === ".") return JSON.parse(source) as unknown
  if (!path.startsWith(".")) throw new TypeError("JSON path must start with '.'")

  let value = JSON.parse(source) as unknown
  let index = 1

  while (index < path.length) {
    if (path[index] !== "[") throw new TypeError("JSON path is not in canonical jq form")
    index += 1

    if (path[index] === '"') {
      const parsed = parseQuotedKey(path, index)
      index = parsed.next
      if (path[index] !== "]") throw new TypeError("JSON path key must end with ']'")
      index += 1
      if (value === null || typeof value !== "object" || Array.isArray(value)) {
        throw new RangeError("JSON path key does not address an object")
      }
      if (!Object.prototype.hasOwnProperty.call(value, parsed.key)) {
        throw new RangeError("JSON path key does not exist")
      }
      value = Reflect.get(value, parsed.key)
      continue
    }

    const end = path.indexOf("]", index)
    if (end < 0) throw new TypeError("JSON array path must end with ']'")
    const literal = path.slice(index, end)
    if (!/^\d+$/u.test(literal)) throw new TypeError("JSON array index must be non-negative")
    const arrayIndex = Number(literal)
    if (!Number.isSafeInteger(arrayIndex)) throw new RangeError("JSON array index is too large")
    if (!Array.isArray(value) || arrayIndex >= value.length) {
      throw new RangeError("JSON array path does not exist")
    }
    value = value[arrayIndex]
    index = end + 1
  }

  return value
}

export function serializeJsonPathValue(source: string, path: string): string {
  return serialized(getJsonPathValue(source, path))
}
