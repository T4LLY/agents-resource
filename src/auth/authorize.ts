import {
  edgeSpace,
  selfSpace,
  type ResourceScopeSelector,
  type ResourceSpace,
} from "./space.js"

export interface SessionInfo {
  readonly id: string
  readonly parentID?: string
}

/** Project-owned topology contract. OpenCode adaptation happens outside auth. */
export interface SessionTopology {
  get(sessionID: string): Promise<SessionInfo>
  /** Optional host enumeration. Resource authorization must not depend on it. */
  children?(sessionID: string): Promise<readonly SessionInfo[]>
}

/** A confirmed absent Session from the normalized topology boundary. */
export class ResourceSessionNotFoundError extends Error {
  constructor(readonly sessionID: string, options?: ErrorOptions) {
    super(`Session not found: ${sessionID}`, options)
    this.name = "ResourceSessionNotFoundError"
  }
}

export class ResourceAuthorizationError extends Error {
  constructor(message = "Resource scope is not accessible to this Session") {
    super(message)
    this.name = "ResourceAuthorizationError"
  }
}

function requireCallerSessionID(sessionID: string): string {
  if (sessionID.trim() === "") {
    throw new TypeError("callerSessionID must be a non-empty Session id")
  }
  return sessionID
}

/** Resolve one public relative scope only after proving the direct relationship. */
export async function authorizeScope(
  callerSessionID: string,
  selector: ResourceScopeSelector,
  topology: SessionTopology,
): Promise<ResourceSpace> {
  const caller = requireCallerSessionID(callerSessionID)

  switch (selector.scope) {
    case "self":
      return selfSpace(caller)

    case "parent": {
      const session = await topology.get(caller)
      if (session.id !== caller || session.parentID === undefined) {
        throw new ResourceAuthorizationError("Caller has no accessible direct parent scope")
      }
      return edgeSpace(session.parentID, caller)
    }

    case "child": {
      const childID = selector.child_id
      if (childID.trim() === "") {
        throw new TypeError("child_id must be a non-empty Session id")
      }
      const child = await topology.get(childID)
      if (child.id !== childID || child.parentID !== caller) {
        throw new ResourceAuthorizationError("Selected Session is not a direct child")
      }
      return edgeSpace(caller, childID)
    }
  }
}

/**
 * Authorize one persisted canonical space against current topology.
 *
 * Self space identity intentionally follows only Session id so explicitly
 * reusing a Session id in the same workspace restores that logical Agent's
 * Resources. Edge identity is also reusable, but only while the same direct
 * parent/child relationship currently exists.
 */
export async function assertSpaceAccessible(
  callerSessionID: string,
  space: ResourceSpace,
  topology: SessionTopology,
): Promise<void> {
  const caller = requireCallerSessionID(callerSessionID)

  if (space.kind === "self") {
    if (space.sessionID !== caller) throw new ResourceAuthorizationError()
    return
  }

  if (space.parentSessionID === caller) {
    const child = await topology.get(space.childSessionID)
    if (child.id !== space.childSessionID || child.parentID !== caller) {
      throw new ResourceAuthorizationError("Persisted edge is not a current direct child edge")
    }
    return
  }

  if (space.childSessionID === caller) {
    const child = await topology.get(caller)
    if (child.id !== caller || child.parentID !== space.parentSessionID) {
      throw new ResourceAuthorizationError("Persisted edge is not the caller's current parent edge")
    }
    return
  }

  throw new ResourceAuthorizationError()
}

/** Resolve the owning root without trusting a partial or cyclic Session chain. */
export async function resolveRootSessionID(
  sessionID: string,
  topology: SessionTopology,
): Promise<string> {
  let current = requireCallerSessionID(sessionID)
  const visited = new Set<string>()

  for (;;) {
    if (visited.has(current)) {
      throw new Error(`Cyclic Session parent chain at ${current}`)
    }
    visited.add(current)

    const session = await topology.get(current)
    if (session.id !== current) {
      throw new Error(`Unexpected Session identity when resolving root: ${current}`)
    }
    if (session.parentID === undefined) return current
    if (session.parentID.trim() === "") {
      throw new Error(`Invalid parent Session id for ${current}`)
    }
    current = session.parentID
  }
}

/** Resolve ownership of a new Resource without accepting an inconsistent edge. */
export async function resolveResourceSpaceRootSessionID(
  space: ResourceSpace,
  topology: SessionTopology,
): Promise<string> {
  if (space.kind === "self") return resolveRootSessionID(space.sessionID, topology)

  const parentRoot = await resolveRootSessionID(space.parentSessionID, topology)
  const childRoot = await resolveRootSessionID(space.childSessionID, topology)
  if (parentRoot !== childRoot) {
    throw new ResourceAuthorizationError("Resource edge participants have different root Sessions")
  }
  // Inspect the direct edge again even when a reparented child shares the same root.
  await assertSpaceAccessible(space.parentSessionID, space, topology)
  return parentRoot
}
