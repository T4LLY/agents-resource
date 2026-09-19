export type ResourceScopeSelector =
  | { readonly scope: "self"; readonly child_id?: never }
  | { readonly scope: "parent"; readonly child_id?: never }
  | { readonly scope: "child"; readonly child_id: string }

export function parseResourceScopeSelector(
  scope: unknown,
  childID?: unknown,
): ResourceScopeSelector {
  if (scope === "self" || scope === "parent") {
    if (childID !== undefined) {
      throw new TypeError(`child_id is not valid for ${scope} scope`)
    }
    return Object.freeze({ scope })
  }

  if (scope === "child") {
    if (typeof childID !== "string" || childID.trim() === "") {
      throw new TypeError("child scope requires a non-empty child_id")
    }
    return Object.freeze({ scope, child_id: childID })
  }

  throw new TypeError("scope must be self, parent, or child")
}

export type ResourceSpace =
  | { readonly kind: "self"; readonly sessionID: string }
  | {
      readonly kind: "edge"
      readonly parentSessionID: string
      readonly childSessionID: string
    }

function requireSessionID(value: string, label: string): string {
  if (value.trim() === "") {
    throw new TypeError(`${label} must be a non-empty Session id`)
  }
  return value
}

export function selfSpace(sessionID: string): ResourceSpace {
  return Object.freeze({
    kind: "self",
    sessionID: requireSessionID(sessionID, "sessionID"),
  })
}

export function edgeSpace(
  parentSessionID: string,
  childSessionID: string,
): ResourceSpace {
  const parent = requireSessionID(parentSessionID, "parentSessionID")
  const child = requireSessionID(childSessionID, "childSessionID")
  if (parent === child) {
    throw new TypeError("A Resource edge requires distinct parent and child Sessions")
  }
  return Object.freeze({
    kind: "edge",
    parentSessionID: parent,
    childSessionID: child,
  })
}

export function sameResourceSpace(left: ResourceSpace, right: ResourceSpace): boolean {
  if (left.kind !== right.kind) return false
  if (left.kind === "self" && right.kind === "self") {
    return left.sessionID === right.sessionID
  }
  if (left.kind === "edge" && right.kind === "edge") {
    return (
      left.parentSessionID === right.parentSessionID &&
      left.childSessionID === right.childSessionID
    )
  }
  return false
}
