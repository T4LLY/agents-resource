import { expect, test } from "bun:test"
import { mkdtempSync } from "node:fs"
import { rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { loadPotionCodeModel } from "../src/resource/semantic-id/model2vec.js"

test("production loader counts all tokens and embeds the complete input without padding", async () => {
  const root = mkdtempSync(join(tmpdir(), "resource-model-fixture-"))
  try {
    await writeFile(join(root, "tokenizer.json"), JSON.stringify({
      version: "1.0", truncation: { max_length: 1, strategy: "LongestFirst", stride: 0, direction: "Right" },
      padding: { strategy: { Fixed: 8 }, direction: "Right", pad_to_multiple_of: null, pad_id: 0, pad_type_id: 0, pad_token: "[UNK]" },
      added_tokens: [], normalizer: null, pre_tokenizer: { type: "WhitespaceSplit" },
      post_processor: null, decoder: null,
      model: { type: "WordPiece", vocab: { "[UNK]": 0, node: 1, graph: 2 },
        unk_token: "[UNK]", continuing_subword_prefix: "##", max_input_chars_per_word: 100 },
    }))
    await writeFile(join(root, "config.json"), JSON.stringify({ normalize: false }))
    const tensor = Buffer.alloc(3 * 256 * 4)
    tensor.writeFloatLE(1, 256 * 4)
    tensor.writeFloatLE(1, (2 * 256 + 1) * 4)
    const header = Buffer.from(JSON.stringify({ embeddings: { dtype: "F32", shape: [3, 256], data_offsets: [0, tensor.length] } }))
    const prefix = Buffer.alloc(8)
    prefix.writeBigUInt64LE(BigInt(header.length))
    await writeFile(join(root, "model.safetensors"), Buffer.concat([prefix, header, tensor]))
    const model = await loadPotionCodeModel(root)
    expect(model.countTokens("node graph graph")).toBe(3)
    expect(model.countTokens("")).toBe(0)
    const result = model.encode("node graph graph")
    expect(result[0]).toBeCloseTo(1 / 3)
    expect(result[1]).toBeCloseTo(2 / 3)
  } finally { await rm(root, { recursive: true, force: true }) }
})
