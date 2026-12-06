import type { ResourceMime } from "../model.js"
import type { Model2VecModel } from "./model2vec.js"

export const SEMANTIC_ALIAS_THRESHOLD = 0.35
export const SEMANTIC_TAG_COUNT = 3
export const RESOURCE_SEMANTIC_FALLBACK_PREFIX = "resource-unknown-content"
const EPSILON = 1e-12
const TOKENIZER_PREFIXES = ["##", "▁", "Ġ"] as const
const NUMERIC_LITERAL = /^[+-]?(?:0x[0-9a-f]+|0b[01]+|0o[0-7]+|(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?)$/iu
const HEXISH = /^[0-9a-f]+$/iu

export interface SemanticBase {
  readonly prefix: string
  readonly tags: readonly string[]
  readonly usedFallback: boolean
}

export class SemanticIDGenerationError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options)
    this.name = "SemanticIDGenerationError"
  }
}

export function normalizedTokenText(token: string): {
  readonly value: string
  readonly continuation: boolean
} {
  let value = token.trim()
  const continuation = value.startsWith("##")
  let changed = true
  while (changed && value.length > 0) {
    changed = false
    for (const prefix of TOKENIZER_PREFIXES) {
      if (value.startsWith(prefix)) {
        value = value.slice(prefix.length)
        changed = true
      }
    }
  }
  return { value: value.trim(), continuation }
}

export function isUsableSemanticToken(token: string): boolean {
  const { value, continuation } = normalizedTokenText(token)
  if (value.length === 0 || continuation || value.length < 2 || value.length > 96) return false
  if (NUMERIC_LITERAL.test(value)) return false
  for (const char of value) {
    const code = char.codePointAt(0)!
    if (code >= 127 || code < 32) return false
  }
  if (!/[a-z]/iu.test(value)) return false
  const lower = value.toLowerCase()
  if (HEXISH.test(lower) && /[0-9]/u.test(lower)) return false
  return true
}

export function semanticIDTag(token: string): string {
  const { value, continuation } = normalizedTokenText(token)
  if (continuation) return ""
  return value
    .trim()
    .toLowerCase()
    .split(/\s+/u)
    .join("_")
    .replace(/[^a-z0-9_]/gu, "")
}

function unitVectorOrFallback(vector: Float64Array): Float64Array | undefined {
  if (vector.length === 0) return undefined
  let squared = 0
  for (const value of vector) squared += value * value
  const norm = Math.sqrt(squared)
  if (!Number.isFinite(norm)) {
    throw new SemanticIDGenerationError("Potion produced a non-finite semantic embedding")
  }
  if (norm <= EPSILON) return undefined
  const normalized = new Float64Array(vector.length)
  for (let index = 0; index < vector.length; index += 1) {
    normalized[index] = (vector[index] ?? Number.NaN) / norm
  }
  return normalized
}

function dot(left: Float64Array, right: Float64Array): number {
  let result = 0
  for (let index = 0; index < left.length; index += 1) {
    const leftValue = left[index] ?? Number.NaN
    const rightValue = right[index] ?? Number.NaN
    result += leftValue * rightValue
  }
  return result
}

function normalizeRow(vector: Float64Array): void {
  let squared = 0
  for (const value of vector) squared += value * value
  const norm = Math.max(Math.sqrt(squared), EPSILON)
  for (let index = 0; index < vector.length; index += 1) {
    vector[index] = (vector[index] ?? Number.NaN) / norm
  }
}

/** Houbridge-compatible three-tag semantic prefix generator. */
export class PotionSemanticBaseGenerator {
  readonly #model: Model2VecModel
  readonly #aliasThreshold: number
  readonly #tagCount: number
  readonly #normalizedVocabulary: readonly Float64Array[]
  readonly #qualityMask: readonly boolean[]

  constructor(
    model: Model2VecModel,
    options: {
      readonly aliasThreshold?: number
      readonly tagCount?: number
    } = {},
  ) {
    this.#model = model
    this.#aliasThreshold = options.aliasThreshold ?? SEMANTIC_ALIAS_THRESHOLD
    this.#tagCount = options.tagCount ?? SEMANTIC_TAG_COUNT
    if (!(this.#aliasThreshold > 0 && this.#aliasThreshold <= 1)) {
      throw new RangeError("aliasThreshold must be in (0, 1]")
    }
    if (!Number.isInteger(this.#tagCount) || this.#tagCount < 1) {
      throw new RangeError("tagCount must be >= 1")
    }

    const vocabulary: Float64Array[] = []
    const quality: boolean[] = []
    for (let tokenID = 0; tokenID < model.tokens.length; tokenID += 1) {
      const vector = new Float64Array(model.dimensions)
      model.effectiveVocabularyVector(tokenID, vector)
      normalizeRow(vector)
      vocabulary.push(vector)
      quality.push(
        tokenID !== model.unknownTokenID && isUsableSemanticToken(model.tokens[tokenID]!),
      )
    }
    this.#normalizedVocabulary = vocabulary
    this.#qualityMask = quality
  }

  generate(text: string, fallbackStem: string): SemanticBase {
    if (fallbackStem.trim().length === 0) throw new TypeError("fallbackStem must not be empty")
    if (text.trim().length === 0) {
      throw new SemanticIDGenerationError("Semantic text must not be empty")
    }

    let embedded: Float64Array
    try {
      embedded = this.#model.encode(text)
    } catch (error) {
      throw new SemanticIDGenerationError("Unable to embed content for semantic ID generation", {
        cause: error,
      })
    }
    const query = unitVectorOrFallback(embedded)
    if (query === undefined) {
      return Object.freeze({ prefix: fallbackStem, tags: Object.freeze([]), usedFallback: true })
    }
    if (query.length !== this.#model.dimensions) {
      throw new SemanticIDGenerationError("Potion semantic embedding dimension mismatch")
    }

    // Mask inactive candidates with -Infinity, preserving vocabulary order for ties.
    const ranking = new Float64Array(this.#model.tokens.length)
    for (let tokenID = 0; tokenID < ranking.length; tokenID += 1) {
      const score = dot(this.#normalizedVocabulary[tokenID]!, query)
      ranking[tokenID] = this.#qualityMask[tokenID] === true && Number.isFinite(score)
        ? score
        : -Infinity
    }

    if (!ranking.some(Number.isFinite)) {
      throw new SemanticIDGenerationError("No usable Potion vocabulary atom matched the semantic content")
    }

    const selected: string[] = []
    const seen = new Set<string>()
    while (selected.length < this.#tagCount) {
      let representativeID = -1
      let representativeScore = -Infinity
      for (let tokenID = 0; tokenID < ranking.length; tokenID += 1) {
        const score = ranking[tokenID]!
        if (score > representativeScore) {
          representativeScore = score
          representativeID = tokenID
        }
      }
      if (representativeID < 0) break

      // Houbridge suppresses the entire neighborhood before checking tag uniqueness.
      const representative = this.#normalizedVocabulary[representativeID]!
      ranking[representativeID] = -Infinity
      for (let tokenID = 0; tokenID < ranking.length; tokenID += 1) {
        if (ranking[tokenID] === -Infinity) continue
        const similarity = dot(this.#normalizedVocabulary[tokenID]!, representative)
        if (!(similarity < this.#aliasThreshold)) ranking[tokenID] = -Infinity
      }

      const tag = semanticIDTag(this.#model.tokens[representativeID]!)
      if (tag.length === 0 || seen.has(tag)) continue
      seen.add(tag)
      selected.push(tag)
    }
    if (selected.length < this.#tagCount) {
      throw new SemanticIDGenerationError(
        `Semantic vocabulary does not contain ${this.#tagCount} distinct usable groups at cosine >= ${this.#aliasThreshold}`,
      )
    }

    // Tags are ASCII; default sort gives the same lexical order as Python sorted().
    selected.sort()
    return Object.freeze({
      prefix: selected.join("-"),
      tags: Object.freeze(selected),
      usedFallback: false,
    })
  }
}

/** Select the exact persisted version-1 text, substituting MIME only for blank content. */
export function resourceSemanticText(body: string, mime: ResourceMime): string {
  return body.trim().length === 0 ? mime : body
}

export function generateResourceSemanticBase(
  generator: Pick<PotionSemanticBaseGenerator, "generate">,
  body: string,
  mime: ResourceMime,
): SemanticBase {
  return generator.generate(resourceSemanticText(body, mime), RESOURCE_SEMANTIC_FALLBACK_PREFIX)
}
