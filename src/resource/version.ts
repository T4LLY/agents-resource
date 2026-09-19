const LOCAL_TIMESTAMP_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/

function validDate(value: Date): Date {
  if (!Number.isFinite(value.getTime())) {
    throw new TypeError("Timestamp must represent a valid instant")
  }
  return value
}

function pad2(value: number): string {
  return String(value).padStart(2, "0")
}

/** Serialize an internal timestamp as a canonical UTC instant. */
export function toPersistedUtcTimestamp(value: Date = new Date()): string {
  return validDate(value).toISOString()
}

/** Convert a persisted UTC instant to the required local second-precision display. */
export function formatPublicLocalTimestamp(value: string | Date): string {
  const date = validDate(typeof value === "string" ? new Date(value) : value)
  return [
    String(date.getFullYear()).padStart(4, "0"),
    "-",
    pad2(date.getMonth() + 1),
    "-",
    pad2(date.getDate()),
    "T",
    pad2(date.getHours()),
    ":",
    pad2(date.getMinutes()),
    ":",
    pad2(date.getSeconds()),
  ].join("")
}

export function isPublicLocalTimestamp(value: string): boolean {
  return LOCAL_TIMESTAMP_PATTERN.test(value)
}
