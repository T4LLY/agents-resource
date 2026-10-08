import type { ResourceSpace } from "../auth/space.js"

export const RESOURCE_MIME = Object.freeze({
  markdown: "text/markdown",
  json: "application/json",
} as const)

export type ResourceMime = (typeof RESOURCE_MIME)[keyof typeof RESOURCE_MIME]

export interface ResourceRecord {
  readonly id: string
  readonly space: ResourceSpace
  readonly rootSessionID: string
  /** Persisted UTC instant. */
  readonly createdAt: string
  readonly currentVersion: number
}

export interface ResourceVersionMetadataRecord {
  readonly resourceID: string
  readonly version: number
  readonly mime: ResourceMime
  /** Persisted UTC instant. */
  readonly versionCreatedAt: string
  readonly tokens: number
  readonly lines: number
}

export interface ResourceVersionRecord extends ResourceVersionMetadataRecord {
  /** Exact UTF-8 source decoded to text. */
  readonly body: string
}

export interface ResourceSectionRecord {
  readonly resourceID: string
  readonly version: number
  readonly index: number
  readonly path: readonly string[]
  readonly startByte: number
  readonly endByte: number
  readonly lines: number
  readonly tokens: number
}

/** Token counting is injected until OpenSpec chooses one tokenizer/counting contract. */
export type TokenCounter = (source: string) => number
