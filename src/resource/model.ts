import type { ResourceSpace } from "../auth/space.js"

export const RESOURCE_MIME = Object.freeze({
  markdown: "text/markdown",
  json: "application/json",
} as const)

export type ResourceMime = (typeof RESOURCE_MIME)[keyof typeof RESOURCE_MIME]

export interface ResourceRecord {
  readonly id: string
  readonly space: ResourceSpace
  /** Persisted UTC instant. */
  readonly createdAt: string
  readonly currentVersion: number
}

export interface ResourceVersionRecord {
  readonly resourceID: string
  readonly version: number
  /** Exact UTF-8 source decoded to text. */
  readonly body: string
  readonly mime: ResourceMime
  /** Persisted UTC instant. */
  readonly versionCreatedAt: string
  readonly tokens: number
  readonly lines: number
}
