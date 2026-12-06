import type { TokenCounter } from "../resource/model.js"
import { containsLiteralCaseInsensitive } from "./literal.js"

export interface JsonStructuralHit {
  readonly path: string
  readonly tokens: number
}

function serialized(value: unknown): string {
  // Values come from JSON.parse, so the tree is acyclic and contains only JSON values.
  type Frame =
    | { readonly kind: "array"; readonly value: readonly unknown[]; index: number }
    | { readonly kind: "object"; readonly value: Record<string, unknown>; readonly keys: readonly string[]; index: number }

  const parts: string[] = []
  const stack: Frame[] = []
  const appendValue = (current: unknown): void => {
    if (current === null) {
      parts.push("null")
      return
    }
    switch (typeof current) {
      case "string":
      case "number":
      case "boolean": {
        const result = JSON.stringify(current)
        if (result === undefined) throw new TypeError("JSON value is not serializable")
        parts.push(result)
        return
      }
      case "object": {
        if (Array.isArray(current)) {
          parts.push("[")
          stack.push({ kind: "array", value: current, index: 0 })
        } else {
          const object = current as Record<string, unknown>
          parts.push("{")
          stack.push({ kind: "object", value: object, keys: Object.keys(object), index: 0 })
        }
        return
      }
      default:
        throw new TypeError("JSON value is not serializable")
    }
  }

  appendValue(value)
  while (stack.length > 0) {
    const frame = stack[stack.length - 1]!
    const length = frame.kind === "array" ? frame.value.length : frame.keys.length
    if (frame.index >= length) {
      stack.pop()
      parts.push(frame.kind === "array" ? "]" : "}")
      continue
    }

    if (frame.index > 0) parts.push(",")
    if (frame.kind === "array") {
      const child = frame.value[frame.index++]
      appendValue(child)
    } else {
      const key = frame.keys[frame.index++]!
      const encodedKey = JSON.stringify(key)
      if (encodedKey === undefined) throw new TypeError("JSON object key is not serializable")
      parts.push(encodedKey, ":")
      appendValue(Reflect.get(frame.value, key))
    }
  }

  return parts.join("")
}

function requireTokenCount(value: number): number {
  if (!Number.isInteger(value) || value < 0) {
    throw new TypeError("TokenCounter must return a non-negative integer")
  }
  return value
}

type JsonPathSegment =
  | { readonly kind: "property"; readonly key: string }
  | { readonly kind: "index"; readonly index: number }

interface JsonPathNode {
  readonly parent?: JsonPathNode
  readonly segment?: JsonPathSegment
}

function renderPath(node: JsonPathNode): string {
  const segments: string[] = []
  let current = node
  while (current.parent !== undefined && current.segment !== undefined) {
    const segment = current.segment
    segments.push(segment.kind === "property"
      ? `[${JSON.stringify(segment.key)}]`
      : `[${segment.index}]`)
    current = current.parent
  }
  segments.reverse()
  return `.${segments.join("")}`
}

type TraversalFrame =
  | { readonly kind: "array"; readonly value: readonly unknown[]; readonly path: JsonPathNode; index: number }
  | { readonly kind: "object"; readonly value: Record<string, unknown>; readonly keys: readonly string[]; readonly path: JsonPathNode; index: number }

function traversalFrame(value: object, path: JsonPathNode): TraversalFrame {
  if (Array.isArray(value)) return { kind: "array", value, path, index: 0 }
  return { kind: "object", value: value as Record<string, unknown>, keys: Object.keys(value), path, index: 0 }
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
  const seen = new Set<JsonPathNode>()

  const add = (pathNode: JsonPathNode, value: unknown): void => {
    if (hits.length >= maxHits || seen.has(pathNode)) return
    seen.add(pathNode)
    const path = renderPath(pathNode)
    hits.push(
      Object.freeze({
        path,
        tokens: requireTokenCount(countTokens(serialized(value))),
      }),
    )
  }

  const stack: TraversalFrame[] = [traversalFrame(root, {})]
  while (stack.length > 0 && hits.length < maxHits) {
    const frame = stack[stack.length - 1]!
    const length = frame.kind === "array" ? frame.value.length : frame.keys.length
    if (frame.index >= length) {
      stack.pop()
      continue
    }

    let child: unknown
    let childPath: JsonPathNode
    if (frame.kind === "array") {
      const index = frame.index++
      child = frame.value[index]
      childPath = { parent: frame.path, segment: { kind: "index", index } }
    } else {
      const key = frame.keys[frame.index++]!
      child = Reflect.get(frame.value, key)
      childPath = { parent: frame.path, segment: { kind: "property", key } }
      if (containsLiteralCaseInsensitive(key, query)) add(childPath, child)
    }

    const scalar = scalarSearchText(child)
    if (scalar !== undefined && containsLiteralCaseInsensitive(scalar, query)) {
      add(childPath, child)
    }
    if (hits.length < maxHits && child !== null && typeof child === "object") {
      stack.push(traversalFrame(child, childPath))
    }
  }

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

/** Parse the same stable jq-compatible subset used by both validation and retrieval. */
export function* parseJsonPath(path: string): IterableIterator<JsonPathSegment> {
  if (!path.startsWith(".")) throw new TypeError("JSON path must start with '.'")
  let index = 1
  while (index < path.length) {
    if (path[index] !== "[") throw new TypeError("JSON path is not in canonical jq form")
    index += 1
    if (path[index] === '"') {
      const parsed = parseQuotedKey(path, index)
      index = parsed.next
      if (path[index] !== "]") throw new TypeError("JSON path key must end with ']'")
      index += 1
      yield { kind: "property", key: parsed.key }
      continue
    }
    const end = path.indexOf("]", index)
    if (end < 0) throw new TypeError("JSON array path must end with ']'")
    const literal = path.slice(index, end)
    if (!/^\d+$/u.test(literal)) throw new TypeError("JSON array index must be non-negative")
    const arrayIndex = Number(literal)
    if (!Number.isSafeInteger(arrayIndex)) throw new RangeError("JSON array index is too large")
    index = end + 1
    yield { kind: "index", index: arrayIndex }
  }
}

/** Resolve the stable jq-compatible subset emitted by searchJsonStructural. */
export function getJsonPathValue(source: string, path: string): unknown {
  if (!path.startsWith(".")) throw new TypeError("JSON path must start with '.'")
  let value = JSON.parse(source) as unknown
  for (const segment of parseJsonPath(path)) {
    if (segment.kind === "property") {
      if (value === null || typeof value !== "object" || Array.isArray(value)) {
        throw new RangeError("JSON path key does not address an object")
      }
      if (!Object.prototype.hasOwnProperty.call(value, segment.key)) {
        throw new RangeError("JSON path key does not exist")
      }
      value = Reflect.get(value, segment.key)
    } else {
      if (!Array.isArray(value) || segment.index >= value.length) {
        throw new RangeError("JSON array path does not exist")
      }
      value = value[segment.index]
    }
  }
  return value
}

export function serializeJsonPathValue(source: string, path: string): string {
  return serialized(getJsonPathValue(source, path))
}
