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
  children(sessionID: string): Promise<readonly SessionInfo[]>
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
      const children = await topology.children(caller)
      const child = children.find((candidate) => candidate.id === childID)
      if (child === undefined || child.parentID !== caller) {
        throw new ResourceAuthorizationError("Selected Session is not a direct child")
      }
      return edgeSpace(caller, childID)
    }
  }
}

/** Authorize a canonical persisted space before any Resource body is read. */
export function assertSpaceAccessible(
  callerSessionID: string,
  space: ResourceSpace,
): void {
  const caller = requireCallerSessionID(callerSessionID)

  if (space.kind === "self") {
    if (space.sessionID !== caller) throw new ResourceAuthorizationError()
    return
  }

  if (space.parentSessionID !== caller && space.childSessionID !== caller) {
    throw new ResourceAuthorizationError()
  }
}
