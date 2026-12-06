import type { Database } from "bun:sqlite"

import { edgeSpace, selfSpace, type ResourceSpace } from "../auth/space.js"
import { ResourceSessionNotFoundError, type SessionTopology } from "../auth/authorize.js"
import { sliceUtf8ByteRange } from "../document/markdown.js"
import { RESOURCE_MIME } from "../resource/model.js"
import type { Model2VecModel } from "../resource/semantic-id/model2vec.js"
import { readAuthorizedResourceVersion } from "../resource/version.js"
import {
  findResourceSpaceID,
  getResourceSectionRecord,
  listPersistedChildSessionIDs,
} from "../storage/repository.js"
import { withCurrentSemanticProfile } from "./semantic-profile.js"
import { INDEX_UNIT_KIND, type MarkdownFragmenter } from "./fragment.js"
import {
  l2DistanceToUnitCosineSimilarity,
  type SemanticIndexCandidate,
} from "./rank.js"
import { encodeSemanticText, findSemanticCandidates } from "./semantic.js"

export interface LikeDependencies {
  readonly topology: SessionTopology
  readonly model: Model2VecModel
  readonly fragmenter?: MarkdownFragmenter
}

export interface LikeInput {
  readonly id: string
  readonly section?: number
  readonly offset?: number
}

const LIKE_PAGE_SIZE = 10

export interface LikeHit {
  readonly id: string
  readonly version: number
  readonly section?: number
  readonly tokens: number
  readonly similarity: number
}

async function eligibleSpaces(
  database: Database,
  callerSessionID: string,
  topology: SessionTopology,
): Promise<readonly ResourceSpace[]> {
  const caller = await topology.get(callerSessionID)
  if (caller.id !== callerSessionID) {
    throw new Error("Session inspection returned a mismatched caller Session")
  }

  const spaces: ResourceSpace[] = [selfSpace(callerSessionID)]
  if (caller.parentID !== undefined) {
    spaces.push(edgeSpace(caller.parentID, callerSessionID))
  }

  for (const childID of listPersistedChildSessionIDs(database, callerSessionID)) {
    let child
    try {
      child = await topology.get(childID)
    } catch (error) {
      // Only a confirmed missing child makes this persisted edge ineligible.
      if (error instanceof ResourceSessionNotFoundError && error.sessionID === childID) continue
      throw error
    }
    if (child.id !== childID || child.parentID !== callerSessionID) continue
    spaces.push(edgeSpace(callerSessionID, childID))
  }

  const seen = new Set<string>()
  return Object.freeze(
    spaces.filter((space) => {
      const key = space.kind === "self"
        ? `self:${space.sessionID}`
        : `edge:${space.parentSessionID}:${space.childSessionID}`
      if (seen.has(key)) return false
      seen.add(key)
      return true
    }),
  )
}

function byDistance(
  left: SemanticIndexCandidate,
  right: SemanticIndexCandidate,
): number {
  const distance = left.distance - right.distance
  return distance !== 0 ? distance : left.indexUnitID - right.indexUnitID
}

export async function findSimilarResources(
  database: Database,
  callerSessionID: string,
  input: LikeInput,
  dependencies: LikeDependencies,
): Promise<readonly LikeHit[]> {
  if (input.id.trim().length === 0) throw new TypeError("id must be non-empty")
  if (input.section !== undefined && (!Number.isInteger(input.section) || input.section < 0)) {
    throw new RangeError("section must be a non-negative integer")
  }
  const offset = input.offset ?? 0
  if (!Number.isInteger(offset) || offset < 0) {
    throw new RangeError("offset must be a non-negative integer")
  }

  // Authorize the seed before reading its body or Section text.
  const seed = await readAuthorizedResourceVersion(
    database,
    callerSessionID,
    input.id,
    dependencies.topology,
  )
  if (seed.version.mime !== RESOURCE_MIME.markdown) {
    throw new TypeError("like is valid only for Markdown Resources")
  }

  let seedText = seed.version.body
  let candidateKind: (typeof INDEX_UNIT_KIND)[keyof typeof INDEX_UNIT_KIND] =
    INDEX_UNIT_KIND.resource
  if (input.section !== undefined) {
    const section = getResourceSectionRecord(
      database,
      seed.resource.id,
      seed.version.version,
      input.section,
    )
    if (section === undefined) throw new RangeError("Markdown section does not exist")
    seedText = sliceUtf8ByteRange(seed.version.body, section.startByte, section.endByte)
    candidateKind = INDEX_UNIT_KIND.section
  }

  const embedding = encodeSemanticText(dependencies.model, seedText)
  const candidates: SemanticIndexCandidate[] = []
  for (const space of await eligibleSpaces(database, callerSessionID, dependencies.topology)) {
    const spaceID = findResourceSpaceID(database, space)
    if (spaceID === undefined) continue
    const matches = withCurrentSemanticProfile(database, spaceID, dependencies.model, dependencies.fragmenter, undefined, () =>
      findSemanticCandidates(database, spaceID, embedding, candidateKind),
    )
    // Avoid the engine argument-count limit when a Space contains many candidates.
    for (const match of matches) candidates.push(match)
  }
  candidates.sort(byDistance)

  const seenResources = new Set<string>()
  const hits: LikeHit[] = []
  for (const candidate of candidates) {
    if (candidate.resourceID === seed.resource.id) continue
    if (seenResources.has(candidate.resourceID)) continue
    seenResources.add(candidate.resourceID)

    if (input.section !== undefined && candidate.sectionIndex === undefined) {
      throw new Error("Section similarity candidate is missing its Section index")
    }

    hits.push(
      Object.freeze({
        id: candidate.resourceID,
        version: candidate.version,
        ...(candidate.sectionIndex === undefined
          ? {}
          : { section: candidate.sectionIndex }),
        tokens: candidate.tokens,
        similarity: l2DistanceToUnitCosineSimilarity(candidate.distance),
      }),
    )
  }

  return Object.freeze(hits.slice(offset, offset + LIKE_PAGE_SIZE))
}
