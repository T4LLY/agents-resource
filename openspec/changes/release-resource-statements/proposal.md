# Release resource statements

## Why
Bun 1.3.14 can leave uncached prepared statements alive after Database.close(), delaying release of Windows database file handles (oven-sh/bun#36572).

## What Changes
- Explicitly finalize Resource SQL statements at the end of each operation or synchronous batch.
- Verify strict close and immediate file removal without GC or deletion retries.

## Impact
- Affected specs: lifecycle.
- Affected code: storage and search statement execution. No public Tool or storage schema changes.
