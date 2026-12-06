import { createHash } from "node:crypto"
import { readFile } from "node:fs/promises"
import { join } from "node:path"

export const POTION_CODE_MODEL_ID = "minishlab/potion-code-16M-v2"
export const POTION_CODE_EMBEDDING_DIMENSIONS = 256

const SAFETENSORS_FILENAME = "model.safetensors"
const TOKENIZER_FILENAME = "tokenizer.json"
const CONFIG_FILENAME = "config.json"
const EPSILON = 1e-32
// Bump when encoding, tensor interpretation, normalization, or tokenizer implementation changes.
const ENCODER_REVISION = "model2vec-v1/tokenizers-0.2.0"

function fingerprintBytes(bytes: Uint8Array | string): string {
  return createHash("sha256").update(bytes).digest("hex")
}

type TensorDType = "F16" | "F32" | "F64" | "I32" | "I64"

interface SafetensorMetadata {
  readonly dtype: TensorDType
  readonly shape: readonly number[]
  readonly data_offsets: readonly [number, number]
}

type SafetensorHeader = Readonly<Record<string, SafetensorMetadata | unknown>>

interface TokenizerEncoding {
  readonly ids: readonly number[]
}

interface TokenizerLike {
  encode(
    text: string,
    options?: { readonly add_special_tokens?: boolean },
  ): TokenizerEncoding
  get_vocab(withAddedTokens?: boolean): Map<string, number>
  token_to_id(token: string): number | undefined
}

export interface Model2VecModel {
  readonly modelID: string
  /** Stable identity of all model data and encoding behavior. */
  readonly embeddingFingerprint: string
  readonly dimensions: number
  readonly tokens: readonly string[]
  readonly unknownTokenID?: number
  encode(text: string): Float64Array
  effectiveVocabularyVector(tokenID: number, target: Float64Array): void
}

export interface LoadedPotionCodeModel extends Model2VecModel {
  countTokens(text: string): number
}

interface ModelConfig {
  readonly normalize?: unknown
}

interface ParsedTokenizerModel {
  readonly model?: {
    readonly unk_token?: unknown
    readonly unk_id?: unknown
  }
}

interface NumericTensor {
  readonly dtype: TensorDType
  readonly shape: readonly number[]
  readonly data: Float32Array | Float64Array | Int32Array
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
}

function assertSafeInteger(value: unknown, label: string): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
    throw new Error(`Invalid ${label}: ${String(value)}`)
  }
  return value
}

function parseTensorMetadata(value: unknown, name: string): SafetensorMetadata {
  if (!isRecord(value)) throw new Error(`Invalid Safetensors metadata for ${name}`)
  const dtype = value["dtype"]
  if (dtype !== "F16" && dtype !== "F32" && dtype !== "F64" && dtype !== "I32" && dtype !== "I64") {
    throw new Error(`Unsupported Safetensors dtype for ${name}: ${String(dtype)}`)
  }
  if (!Array.isArray(value["shape"]) || !value["shape"].every(Number.isSafeInteger)) {
    throw new Error(`Invalid Safetensors shape for ${name}`)
  }
  const offsets = value["data_offsets"]
  if (
    !Array.isArray(offsets) ||
    offsets.length !== 2 ||
    !offsets.every((offset) => Number.isSafeInteger(offset) && offset >= 0)
  ) {
    throw new Error(`Invalid Safetensors offsets for ${name}`)
  }
  return {
    dtype,
    shape: value["shape"].map((dimension) => assertSafeInteger(dimension, `${name} dimension`)),
    data_offsets: [offsets[0] as number, offsets[1] as number],
  }
}

function float16ToNumber(bits: number): number {
  const sign = (bits & 0x8000) === 0 ? 1 : -1
  const exponent = (bits >>> 10) & 0x1f
  const fraction = bits & 0x03ff
  if (exponent === 0) return sign * Math.pow(2, -14) * (fraction / 1024)
  if (exponent === 0x1f) return fraction === 0 ? sign * Infinity : Number.NaN
  return sign * Math.pow(2, exponent - 15) * (1 + fraction / 1024)
}

function numberToFloat16Bits(value: number): number {
  const float32 = new Float32Array(1)
  const uint32 = new Uint32Array(float32.buffer)
  float32[0] = value
  const bits = uint32[0]!
  const sign = (bits >>> 16) & 0x8000
  const sourceExponent = (bits >>> 23) & 0xff
  const sourceMantissa = bits & 0x7fffff

  if (sourceExponent === 0xff) {
    return sign | (sourceMantissa === 0 ? 0x7c00 : 0x7e00)
  }

  let exponent = sourceExponent - 127 + 15
  if (exponent <= 0) {
    if (exponent < -10) return sign
    const mantissa = sourceMantissa | 0x800000
    const shift = 14 - exponent
    let rounded = mantissa >>> shift
    const remainderMask = (1 << shift) - 1
    const remainder = mantissa & remainderMask
    const halfway = 1 << (shift - 1)
    if (remainder > halfway || (remainder === halfway && (rounded & 1) !== 0)) rounded += 1
    return sign | rounded
  }
  if (exponent >= 0x1f) return sign | 0x7c00

  let mantissa = sourceMantissa >>> 13
  const remainder = sourceMantissa & 0x1fff
  if (remainder > 0x1000 || (remainder === 0x1000 && (mantissa & 1) !== 0)) {
    mantissa += 1
    if (mantissa === 0x400) {
      mantissa = 0
      exponent += 1
      if (exponent >= 0x1f) return sign | 0x7c00
    }
  }
  return sign | (exponent << 10) | mantissa
}

function roundFloat16(value: number): number {
  return float16ToNumber(numberToFloat16Bits(value))
}

function tensorElementCount(shape: readonly number[]): number {
  const count = shape.reduce((product, dimension) => product * dimension, 1)
  return assertSafeInteger(count, "tensor element count")
}

function parseNumericTensor(
  bytes: Uint8Array,
  dataStart: number,
  metadata: SafetensorMetadata,
  name: string,
): NumericTensor {
  const [relativeStart, relativeEnd] = metadata.data_offsets
  const start = dataStart + relativeStart
  const end = dataStart + relativeEnd
  if (end < start || end > bytes.byteLength) {
    throw new Error(`Safetensors data range for ${name} is out of bounds`)
  }

  const elementCount = tensorElementCount(metadata.shape)
  const view = new DataView(bytes.buffer, bytes.byteOffset + start, end - start)
  if (metadata.dtype === "I32" || metadata.dtype === "I64") {
    const width = metadata.dtype === "I32" ? 4 : 8
    if (view.byteLength !== elementCount * width) {
      throw new Error(`Safetensors byte length mismatch for ${name}`)
    }
    const values = new Int32Array(elementCount)
    for (let index = 0; index < elementCount; index += 1) {
      const value = metadata.dtype === "I32"
        ? view.getInt32(index * 4, true)
        : Number(view.getBigInt64(index * 8, true))
      if (!Number.isSafeInteger(value) || value < -0x80000000 || value > 0x7fffffff) {
        throw new Error(`Unsafe integer in ${name}`)
      }
      values[index] = value
    }
    return { dtype: metadata.dtype, shape: metadata.shape, data: values }
  }

  const width = metadata.dtype === "F16" ? 2 : metadata.dtype === "F32" ? 4 : 8
  if (view.byteLength !== elementCount * width) {
    throw new Error(`Safetensors byte length mismatch for ${name}`)
  }
  // F16 and F32 values are represented exactly in Float32; retain F64 precision
  // for F64 tensors. Validate the file range before allocating from its metadata.
  const values = metadata.dtype === "F64"
    ? new Float64Array(elementCount)
    : new Float32Array(elementCount)
  for (let index = 0; index < elementCount; index += 1) {
    const offset = index * width
    values[index] = metadata.dtype === "F16"
      ? float16ToNumber(view.getUint16(offset, true))
      : metadata.dtype === "F32"
        ? view.getFloat32(offset, true)
        : view.getFloat64(offset, true)
  }
  return { dtype: metadata.dtype, shape: metadata.shape, data: values }
}

function findTensor(
  header: SafetensorHeader,
  names: readonly string[],
): readonly [string, SafetensorMetadata] | undefined {
  for (const name of names) {
    const value = header[name]
    if (value !== undefined) return [name, parseTensorMetadata(value, name)]
  }
  return undefined
}

async function loadSafetensors(path: string): Promise<{
  readonly fingerprint: string
  readonly embedding: NumericTensor
  readonly mapping?: NumericTensor
  readonly weights?: NumericTensor
}> {
  const bytes = await readFile(path)
  if (bytes.byteLength < 8) throw new Error("Safetensors file is too small")
  const prefix = new DataView(bytes.buffer, bytes.byteOffset, 8)
  const headerLength = Number(prefix.getBigUint64(0, true))
  if (!Number.isSafeInteger(headerLength) || headerLength <= 0 || headerLength + 8 > bytes.byteLength) {
    throw new Error("Invalid Safetensors header length")
  }
  const headerText = new TextDecoder().decode(bytes.subarray(8, 8 + headerLength))
  const parsed = JSON.parse(headerText) as unknown
  if (!isRecord(parsed)) throw new Error("Invalid Safetensors header")
  const header = parsed as SafetensorHeader
  const dataStart = 8 + headerLength

  const embeddingEntry = findTensor(header, ["embeddings", "embedding"])
  if (embeddingEntry === undefined) throw new Error("Model2Vec embeddings tensor is missing")
  const [embeddingName, embeddingMetadata] = embeddingEntry
  const mappingEntry = findTensor(header, ["mapping", "token_mapping"])
  const weightsEntry = findTensor(header, ["weights"])

  return {
    fingerprint: fingerprintBytes(bytes),
    embedding: parseNumericTensor(bytes, dataStart, embeddingMetadata, embeddingName),
    ...(mappingEntry === undefined
      ? {}
      : { mapping: parseNumericTensor(bytes, dataStart, mappingEntry[1], mappingEntry[0]) }),
    ...(weightsEntry === undefined
      ? {}
      : { weights: parseNumericTensor(bytes, dataStart, weightsEntry[1], weightsEntry[0]) }),
  }
}

function orderedVocabulary(tokenizer: TokenizerLike): readonly string[] {
  const entries = Array.from(tokenizer.get_vocab(true).entries())
  entries.sort((left, right) => left[1] - right[1])
  for (let index = 0; index < entries.length; index += 1) {
    if (entries[index]![1] !== index) {
      throw new Error("Tokenizer vocabulary ids must be contiguous from zero")
    }
  }
  return Object.freeze(entries.map(([token]) => token))
}

function unknownTokenID(tokenizerJSON: unknown, tokenizer: TokenizerLike): number | undefined {
  if (!isRecord(tokenizerJSON)) return undefined
  const model = tokenizerJSON["model"]
  if (!isRecord(model)) return undefined
  if (typeof model["unk_token"] === "string") {
    const tokenID = tokenizer.token_to_id(model["unk_token"])
    return tokenID
  }
  return typeof model["unk_id"] === "number" && Number.isSafeInteger(model["unk_id"])
    ? model["unk_id"]
    : undefined
}

class LoadedModel2Vec implements LoadedPotionCodeModel {
  readonly modelID = POTION_CODE_MODEL_ID
  readonly embeddingFingerprint: string
  readonly dimensions: number
  readonly tokens: readonly string[]
  readonly unknownTokenID?: number
  readonly #embedding: Float32Array | Float64Array
  readonly #embeddingDType: TensorDType
  readonly #embeddingRows: number
  readonly #mapping: Int32Array | undefined
  readonly #weights: Float32Array | Float64Array | undefined
  readonly #tokenizer: TokenizerLike
  readonly #normalize: boolean

  constructor(input: {
    readonly embeddingFingerprint: string
    readonly tokenizer: TokenizerLike
    readonly tokens: readonly string[]
    readonly unknownTokenID?: number
    readonly embedding: NumericTensor
    readonly mapping?: NumericTensor
    readonly weights?: NumericTensor
    readonly normalize: boolean
  }) {
    if (input.embedding.shape.length !== 2 || input.embedding.data instanceof Int32Array) {
      throw new Error("Model2Vec embeddings must be a rank-2 floating tensor")
    }
    const rows = input.embedding.shape[0]
    const dimensions = input.embedding.shape[1]
    if (rows === undefined || dimensions === undefined) {
      throw new Error("Model2Vec embeddings must provide tensor dimensions")
    }
    if (dimensions !== POTION_CODE_EMBEDDING_DIMENSIONS) {
      throw new Error(
        `Potion embedding dimensions must be ${POTION_CODE_EMBEDDING_DIMENSIONS}, received ${String(dimensions)}`,
      )
    }
    if (input.mapping === undefined && rows !== input.tokens.length) {
      throw new Error("Model2Vec vocabulary/vector count mismatch")
    }
    if (input.mapping !== undefined) {
      if (!(input.mapping.data instanceof Int32Array) || input.mapping.shape.length !== 1) {
        throw new Error("Model2Vec mapping must be a rank-1 integer tensor")
      }
      if (input.mapping.data.length !== input.tokens.length) {
        throw new Error("Model2Vec mapping/vocabulary count mismatch")
      }
      for (const row of input.mapping.data) {
        if (row < 0 || row >= rows) throw new Error("Model2Vec mapping points outside embeddings")
      }
    }
    if (input.weights !== undefined) {
      if (input.weights.data instanceof Int32Array || input.weights.shape.length !== 1) {
        throw new Error("Model2Vec weights must be a rank-1 floating tensor")
      }
      if (input.weights.data.length !== input.tokens.length) {
        throw new Error("Model2Vec weights/vocabulary count mismatch")
      }
    }

    this.embeddingFingerprint = input.embeddingFingerprint
    this.dimensions = dimensions
    this.tokens = input.tokens
    this.#embedding = input.embedding.data
    this.#embeddingDType = input.embedding.dtype
    this.#embeddingRows = rows
    this.#mapping = input.mapping?.data as Int32Array | undefined
    this.#weights = input.weights?.data as Float32Array | Float64Array | undefined
    this.#tokenizer = input.tokenizer
    this.#normalize = input.normalize
    if (input.unknownTokenID !== undefined) this.unknownTokenID = input.unknownTokenID
  }

  effectiveVocabularyVector(tokenID: number, target: Float64Array): void {
    if (!Number.isInteger(tokenID) || tokenID < 0 || tokenID >= this.tokens.length) {
      throw new RangeError(`Invalid token id: ${String(tokenID)}`)
    }
    if (target.length !== this.dimensions) throw new RangeError("Target vector dimension mismatch")
    const row = this.#mapping?.[tokenID] ?? tokenID
    if (row < 0 || row >= this.#embeddingRows) throw new Error("Embedding row out of range")
    const weight = Math.fround(this.#weights?.[tokenID] ?? 1)
    const offset = row * this.dimensions
    for (let dimension = 0; dimension < this.dimensions; dimension += 1) {
      target[dimension] = Math.fround(
        Math.fround(this.#embedding[offset + dimension]!) * weight,
      )
    }
  }

  countTokens(text: string): number {
    return this.#tokenizer.encode(text, { add_special_tokens: false }).ids.length
  }

  encode(text: string): Float64Array {
    const encoding = this.#tokenizer.encode(text, { add_special_tokens: false })
    const ids = this.unknownTokenID === undefined
      ? [...encoding.ids]
      : encoding.ids.filter((tokenID) => tokenID !== this.unknownTokenID)
    const output = new Float64Array(this.dimensions)
    if (ids.length === 0) return output

    const tokenVector = new Float64Array(this.dimensions)
    for (const tokenID of ids) {
      this.effectiveVocabularyVector(tokenID, tokenVector)
      for (let dimension = 0; dimension < this.dimensions; dimension += 1) {
        const tokenValue = tokenVector[dimension] ?? Number.NaN
        output[dimension] = (output[dimension] ?? Number.NaN) + tokenValue
      }
    }
    for (let dimension = 0; dimension < this.dimensions; dimension += 1) {
      let value = output[dimension]! / ids.length
      if (this.#embeddingDType === "F16") value = roundFloat16(value)
      else if (this.#embeddingDType === "F32") value = Math.fround(value)
      output[dimension] = value
    }

    if (this.#normalize) {
      const normalized = Float32Array.from(output)
      let squared = 0
      for (const value of normalized) squared = Math.fround(squared + Math.fround(value * value))
      const norm = Math.sqrt(squared) + EPSILON
      for (let dimension = 0; dimension < this.dimensions; dimension += 1) {
        let value = Math.fround(normalized[dimension]! / norm)
        if (this.#embeddingDType === "F16") value = roundFloat16(value)
        output[dimension] = value
      }
    }
    return output
  }
}

/** Load the pinned Potion Model2Vec snapshot from a local Hugging Face model directory. */
export async function loadPotionCodeModel(directory: string): Promise<LoadedPotionCodeModel> {
  const [tokenizerText, configText, tensors] = await Promise.all([
    readFile(join(directory, TOKENIZER_FILENAME), "utf8"),
    readFile(join(directory, CONFIG_FILENAME), "utf8"),
    loadSafetensors(join(directory, SAFETENSORS_FILENAME)),
  ])
  const tokenizerJSON = JSON.parse(tokenizerText) as unknown
  const config = JSON.parse(configText) as ModelConfig
  const module = await import("@huggingface/tokenizers")
  const tokenizer = new module.Tokenizer(tokenizerJSON as object, {}) as unknown as TokenizerLike
  const tokens = orderedVocabulary(tokenizer)
  const unknownID = unknownTokenID(tokenizerJSON as ParsedTokenizerModel, tokenizer)

  return new LoadedModel2Vec({
    embeddingFingerprint: fingerprintBytes(JSON.stringify([
      ENCODER_REVISION,
      fingerprintBytes(tokenizerText),
      fingerprintBytes(configText),
      tensors.fingerprint,
    ])),
    tokenizer,
    tokens,
    ...(unknownID === undefined ? {} : { unknownTokenID: unknownID }),
    embedding: tensors.embedding,
    ...(tensors.mapping === undefined ? {} : { mapping: tensors.mapping }),
    ...(tensors.weights === undefined ? {} : { weights: tensors.weights }),
    normalize: config.normalize === true,
  })
}
