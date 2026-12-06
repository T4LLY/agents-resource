import type { ResourceOpenCodePluginRuntime } from "../index.js"
import type { LoadedPotionCodeModel, Model2VecModel } from "../resource/semantic-id/model2vec.js"
import { PotionSemanticBaseGenerator } from "../resource/semantic-id/tags.js"
import { loadCachedPotionModel } from "./model-cache.js"

const MODEL_TOOLS = new Set(["store", "apply", "search", "query", "like"])

/** Defer model I/O and vocabulary preprocessing until a model-dependent Tool runs. */
export function createProductionRuntime(
  loadModel: () => Promise<LoadedPotionCodeModel> = loadCachedPotionModel,
): ResourceOpenCodePluginRuntime {
  let model: LoadedPotionCodeModel | undefined
  let semanticIDs: PotionSemanticBaseGenerator | undefined
  let pending: Promise<void> | undefined

  function requireModel(): LoadedPotionCodeModel {
    if (model === undefined) throw new Error("Resource model is not initialized")
    return model
  }

  async function prepareTool(name: string): Promise<void> {
    if (!MODEL_TOOLS.has(name) || model !== undefined) return
    pending ??= Promise.resolve().then(async () => {
      const loaded = await loadModel()
      const generator = new PotionSemanticBaseGenerator(loaded)
      semanticIDs = generator
      model = loaded
    }).finally(() => { pending = undefined })
    await pending
  }

  // Factories need stable dependency references to register their schemas, but
  // do not access these synchronous model members until Tool execution.
  const deferredModel: Model2VecModel = {
    get modelID() { return requireModel().modelID },
    get embeddingFingerprint() { return requireModel().embeddingFingerprint },
    get dimensions() { return requireModel().dimensions },
    get tokens() { return requireModel().tokens },
    encode(text) { return requireModel().encode(text) },
    effectiveVocabularyVector(tokenID, target) {
      requireModel().effectiveVocabularyVector(tokenID, target)
    },
  }
  // Forward the optional unknown-token property without assigning an explicit
  // undefined value (exactOptionalPropertyTypes).
  Object.defineProperty(deferredModel, "unknownTokenID", {
    get: () => requireModel().unknownTokenID,
  })

  return {
    id: "agents-resource",
    model: deferredModel,
    countTokens: (text) => requireModel().countTokens(text),
    semanticIDs: {
      generate(text, fallbackStem) {
        if (semanticIDs === undefined) throw new Error("Resource semantic IDs are not initialized")
        return semanticIDs.generate(text, fallbackStem)
      },
    },
    ranking: { rrfRankConstant: 60 },
    prepareTool,
  }
}
