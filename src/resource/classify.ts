import { RESOURCE_MIME, type ResourceMime } from "./model.js"

/** Classify exact source text without normalizing or reserializing it. */
export function classifyResourceContent(source: string): ResourceMime {
  let parsed: unknown
  try {
    parsed = JSON.parse(source) as unknown
  } catch {
    return RESOURCE_MIME.markdown
  }

  return parsed !== null && typeof parsed === "object"
    ? RESOURCE_MIME.json
    : RESOURCE_MIME.markdown
}
