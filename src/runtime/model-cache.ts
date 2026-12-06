import { mkdir, mkdtemp, rename, rm, stat, writeFile } from "node:fs/promises"
import { homedir } from "node:os"
import { join } from "node:path"

import {
  loadPotionCodeModel,
  POTION_CODE_MODEL_ID,
  type LoadedPotionCodeModel,
} from "../resource/semantic-id/model2vec.js"

// Pin a published main-branch snapshot, not a moving branch or an open PR.
export const POTION_MODEL_REVISION = "e9d2a44ca6a05ac6685f3b23709ea57eb7352d5b"
const MODEL_FILES = ["config.json", "tokenizer.json", "model.safetensors"] as const

async function exists(path: string): Promise<boolean> {
  try {
    await stat(path)
    return true
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false
    throw error
  }
}

export async function loadCachedPotionModel(
  cacheRoot = join(homedir(), ".cache", "agents-resource"),
): Promise<LoadedPotionCodeModel> {
  const parent = join(cacheRoot, "potion-code-16M-v2")
  const snapshot = join(parent, POTION_MODEL_REVISION)
  if (await exists(snapshot)) return loadPotionCodeModel(snapshot)

  await mkdir(parent, { recursive: true })
  const staging = await mkdtemp(join(parent, ".download-"))
  try {
    for (const filename of MODEL_FILES) {
      const url = `https://huggingface.co/${POTION_CODE_MODEL_ID}/resolve/${POTION_MODEL_REVISION}/${filename}`
      const response = await fetch(url, { signal: AbortSignal.timeout(120_000) })
      if (!response.ok) {
        throw new Error(`Potion download failed for ${filename}: HTTP ${response.status}`)
      }
      await writeFile(join(staging, filename), new Uint8Array(await response.arrayBuffer()))
    }
    // A partial or invalid snapshot must never become the shared cache entry.
    const model = await loadPotionCodeModel(staging)
    try {
      await rename(staging, snapshot)
      return model
    } catch (error) {
      // A separate process may have published the same pinned snapshot first.
      if (!(await exists(snapshot))) throw error
      return loadPotionCodeModel(snapshot)
    }
  } finally {
    await rm(staging, { recursive: true, force: true })
  }
}
