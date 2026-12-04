import type { Database } from "bun:sqlite"

import {
  assertSpaceAccessible,
  authorizeScope,
  type SessionTopology,
} from "../auth/authorize.js"
import {
  parseResourceScopeSelector,
  type ResourceScopeSelector,
} from "../auth/space.js"
import { RESOURCE_MIME } from "../resource/model.js"
import type { Model2VecModel } from "../resource/semantic-id/model2vec.js"
import {
  findResourceSpaceID,
  getResourceRecord,
  getResourceSpaceID,
  getResourceVersionMetadataRecord,
} from "../storage/repository.js"
import type { MarkdownFragmenter } from "./fragment.js"
import { withCurrentSemanticProfile } from "./semantic-profile.js"
import { findLexicalCandidates } from "./lexical.js"
import {
  reciprocalRankFusion,
  type FusedCandidate,
  type FusionCandidate,
  type RankedIndexCandidate,
} from "./rank.js"
import { encodeSemanticText, findSemanticCandidates } from "./semantic.js"

export interface QueryRankingPolicy {
  /** OpenSpec requires RRF but intentionally does not fix this numeric policy. */
  readonly rrfRankConstant: number
}

export interface QueryDependencies {
  readonly topology: SessionTopology
  readonly model: Model2VecModel
  readonly ranking: QueryRankingPolicy
  readonly fragmenter?: MarkdownFragmenter
}

export type ScopedQueryInput = ResourceScopeSelector & {
  readonly query: string
  readonly id?: never
}

export interface ResourceSectionQueryInput {
  readonly id: string
  readonly query: string
  readonly scope?: never
  readonly child_id?: never
}

export type QueryInput = ScopedQueryInput | ResourceSectionQueryInput

export interface ScopedQueryHit {
  readonly id: string
  readonly version: number
  readonly section?: number
  readonly tokens: number
  readonly score: number
}

export interface ResourceSectionQueryHit {
  readonly section: number
  readonly tokens: number
  readonly score: number
}

interface LogicalCandidate {
  readonly resourceID: string
  readonly version: number
  readonly sectionIndex?: number
  readonly tokens: number
}

function requireQuery(query: string): string {
  if (query.length === 0) throw new TypeError("query must be non-empty")
  return query
}

function logicalKey(candidate: LogicalCandidate): string {
  return candidate.sectionIndex === undefined
    ? JSON.stringify([candidate.resourceID, candidate.version, null])
    : JSON.stringify([candidate.resourceID, candidate.version, candidate.sectionIndex])
}

function logicalCandidate(candidate: RankedIndexCandidate): LogicalCandidate {
  if (
    (candidate.unitKind === "section" || candidate.unitKind === "fragment") &&
    candidate.sectionIndex === undefined
  ) {
    throw new Error(`${candidate.unitKind} index unit is missing its Section index`)
  }

  return Object.freeze({
    resourceID: candidate.resourceID,
    version: candidate.version,
    ...(candidate.sectionIndex === undefined
      ? {}
      : { sectionIndex: candidate.sectionIndex }),
    tokens: candidate.tokens,
  })
}

/** Fragment/Section duplicates collapse at their best rank before RRF. */
function collapseRankedUnits(
  candidates: readonly RankedIndexCandidate[],
  predicate: (candidate: RankedIndexCandidate) => boolean = () => true,
): readonly FusionCandidate<LogicalCandidate>[] {
  const seen = new Set<string>()
  const output: FusionCandidate<LogicalCandidate>[] = []
  for (const candidate of candidates) {
    if (!predicate(candidate)) continue
    const value = logicalCandidate(candidate)
    const key = logicalKey(value)
    if (seen.has(key)) continue
    seen.add(key)
    output.push(Object.freeze({ key, value }))
  }
  return Object.freeze(output)
}

function collapseResources(
  candidates: readonly FusedCandidate<LogicalCandidate>[],
): readonly ScopedQueryHit[] {
  const best = new Map<
    string,
    { readonly hit: ScopedQueryHit; readonly order: number }
  >()

  for (let order = 0; order < candidates.length; order += 1) {
    const candidate = candidates[order]!
    const value = candidate.value
    const hit = Object.freeze({
      id: value.resourceID,
      version: value.version,
      ...(value.sectionIndex === undefined ? {} : { section: value.sectionIndex }),
      tokens: value.tokens,
      score: candidate.score,
    })
    const current = best.get(value.resourceID)
    if (current === undefined || hit.score > current.hit.score) {
      best.set(value.resourceID, { hit, order })
    }
  }

  return Object.freeze(
    [...best.values()]
      .sort((left, right) => {
        const score = right.hit.score - left.hit.score
        return score !== 0 ? score : left.order - right.order
      })
      .map(({ hit }) => hit),
  )
}

async function queryScope(
  database: Database,
  callerSessionID: string,
  input: ScopedQueryInput,
  dependencies: QueryDependencies,
): Promise<readonly ScopedQueryHit[]> {
  const space = await authorizeScope(callerSessionID, input, dependencies.topology)
  const spaceID = findResourceSpaceID(database, space)
  if (spaceID === undefined) return Object.freeze([])

  return withCurrentSemanticProfile(database, spaceID, dependencies.model, dependencies.fragmenter, undefined, () => {
    const lexical = collapseRankedUnits(
      findLexicalCandidates(database, spaceID, input.query),
    )
    const semantic = collapseRankedUnits(
      findSemanticCandidates(
        database,
        spaceID,
        encodeSemanticText(dependencies.model, input.query),
      ),
    )
    const fused = reciprocalRankFusion(
      [lexical, semantic],
      dependencies.ranking.rrfRankConstant,
    )
    return collapseResources(fused)
  })
}

async function queryOneResource(
  database: Database,
  callerSessionID: string,
  input: ResourceSectionQueryInput,
  dependencies: QueryDependencies,
): Promise<readonly ResourceSectionQueryHit[]> {
  const resource = getResourceRecord(database, input.id)
  if (resource === undefined) throw new Error("Resource not found")
  await assertSpaceAccessible(callerSessionID, resource.space, dependencies.topology)

  // Apply may commit while authorization is pending. Reselect after that await,
  // then load and query the matching current index synchronously without another
  // async boundary so the Version and searchable membership stay coherent.
  const currentResource = getResourceRecord(database, input.id)
  if (currentResource === undefined) throw new Error("Resource not found")
  const currentVersion = getResourceVersionMetadataRecord(
    database,
    currentResource.id,
    currentResource.currentVersion,
  )
  if (currentVersion === undefined) throw new Error("Resource version not found")
  const selected = { resource: currentResource, version: currentVersion }
  if (selected.version.mime !== RESOURCE_MIME.markdown) {
    throw new TypeError("single-Resource query is valid only for Markdown Resources")
  }

  const spaceID = getResourceSpaceID(database, selected.resource.id)
  if (spaceID === undefined) throw new Error("Resource storage space not found")
  const belongsToSection = (candidate: RankedIndexCandidate): boolean =>
    candidate.resourceID === selected.resource.id &&
    candidate.version === selected.version.version &&
    candidate.sectionIndex !== undefined

  return withCurrentSemanticProfile(database, spaceID, dependencies.model, dependencies.fragmenter, selected.resource.id, () => {
    const lexical = collapseRankedUnits(
      findLexicalCandidates(database, spaceID, input.query, selected.resource.id),
      belongsToSection,
    )
    const semantic = collapseRankedUnits(
      findSemanticCandidates(
        database,
        spaceID,
        encodeSemanticText(dependencies.model, input.query),
        undefined,
        selected.resource.id,
      ),
      belongsToSection,
    )
    const fused = reciprocalRankFusion(
      [lexical, semantic],
      dependencies.ranking.rrfRankConstant,
    )

    return Object.freeze(
      fused.map((candidate) => {
        const section = candidate.value.sectionIndex
        if (section === undefined) {
          throw new Error("single-Resource query produced a non-Section candidate")
        }
        return Object.freeze({
          section,
          tokens: candidate.value.tokens,
          score: candidate.score,
        })
      }),
    )
  })
}

export async function queryResources(
  database: Database,
  callerSessionID: string,
  input: QueryInput,
  dependencies: QueryDependencies,
): Promise<readonly ScopedQueryHit[] | readonly ResourceSectionQueryHit[]> {
  requireQuery(input.query)
  const raw = input as {
    readonly id?: unknown
    readonly scope?: unknown
    readonly child_id?: unknown
  }
  const hasID = raw.id !== undefined
  const hasScope = raw.scope !== undefined
  if (hasID === hasScope) {
    throw new TypeError("query requires exactly one of id or scope")
  }

  if (hasID) {
    if (typeof raw.id !== "string" || raw.id.trim().length === 0) {
      throw new TypeError("id must be non-empty")
    }
    if (raw.child_id !== undefined) {
      throw new TypeError("child_id is not valid for single-Resource query")
    }
    return await queryOneResource(
      database,
      callerSessionID,
      { id: raw.id, query: input.query },
      dependencies,
    )
  }

  const selector = parseResourceScopeSelector(raw.scope, raw.child_id)
  return queryScope(
    database,
    callerSessionID,
    { ...selector, query: input.query },
    dependencies,
  )
}
