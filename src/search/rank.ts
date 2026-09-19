import type { IndexUnitKind } from "./fragment.js"

export interface RankedIndexCandidate {
  readonly indexUnitID: number
  readonly resourceID: string
  readonly version: number
  readonly unitKind: IndexUnitKind
  readonly sectionIndex?: number
  readonly tokens: number
}

export interface SemanticIndexCandidate extends RankedIndexCandidate {
  readonly distance: number
}

export interface FusionCandidate<T> {
  readonly key: string
  readonly value: T
}

export interface FusedCandidate<T> extends FusionCandidate<T> {
  readonly score: number
}

function requireRankConstant(value: number): number {
  if (!Number.isFinite(value) || value < 0) {
    throw new RangeError("RRF rank constant must be a finite non-negative number")
  }
  return value
}

/**
 * Fuse already-ranked candidate lists. Rank is one-based. The rank constant is
 * injected because OpenSpec fixes RRF semantics but does not choose its numeric
 * constant.
 */
export function reciprocalRankFusion<T>(
  lists: readonly (readonly FusionCandidate<T>[])[],
  rankConstant: number,
): readonly FusedCandidate<T>[] {
  const constant = requireRankConstant(rankConstant)
  const fused = new Map<string, { value: T; score: number; order: number }>()
  let nextOrder = 0

  for (const list of lists) {
    const seen = new Set<string>()
    for (let index = 0; index < list.length; index += 1) {
      const candidate = list[index]!
      if (seen.has(candidate.key)) continue
      seen.add(candidate.key)

      const contribution = 1 / (constant + index + 1)
      const current = fused.get(candidate.key)
      if (current === undefined) {
        fused.set(candidate.key, {
          value: candidate.value,
          score: contribution,
          order: nextOrder,
        })
        nextOrder += 1
      } else {
        current.score += contribution
      }
    }
  }

  return Object.freeze(
    [...fused.entries()]
      .sort((left, right) => {
        const score = right[1].score - left[1].score
        return score !== 0 ? score : left[1].order - right[1].order
      })
      .map(([key, item]) =>
        Object.freeze({ key, value: item.value, score: item.score }),
      ),
  )
}

export function l2DistanceToUnitCosineSimilarity(distance: number): number {
  if (!Number.isFinite(distance) || distance < 0) {
    throw new RangeError("Vector distance must be a finite non-negative number")
  }
  const similarity = 1 - (distance * distance) / 2
  return Math.max(-1, Math.min(1, similarity))
}
