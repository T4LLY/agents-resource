/** Tool-boundary representation only: SQLite and semantic allocation use bare IDs. */
export const RESOURCE_ID_SCHEME = "agent-resource:"
export const RESOURCE_ID_DESCRIPTION = "Resource ID in agent-resource:<semantic-id> format (copy the full returned id)."

// Three normalized tags (including the fallback) followed by a decimal ordinal.
// Do not decode, trim or case-fold: the persisted key is an exact string.
const SEMANTIC_ID = /^[a-z0-9_]+(?:-[a-z0-9_]+){2}[0-9]{3,}$/u

export function parsePublicResourceID(value: unknown): string {
  if (typeof value !== "string" || !value.startsWith(RESOURCE_ID_SCHEME)) {
    throw new TypeError(RESOURCE_ID_DESCRIPTION)
  }
  const id = value.slice(RESOURCE_ID_SCHEME.length)
  if (!SEMANTIC_ID.test(id)) throw new TypeError(RESOURCE_ID_DESCRIPTION)
  return id
}

export function formatPublicResourceID(id: string): string {
  return `${RESOURCE_ID_SCHEME}${id}`
}

/** Only use for tool-owned result records, never for arbitrary Resource content. */
export function withPublicResourceID<T extends { readonly id: string }>(record: T): Omit<T, "id"> & { readonly id: string } {
  return { ...record, id: formatPublicResourceID(record.id) }
}
