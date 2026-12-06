## Why

Session inspection suspends execution and other database connections may commit concurrently. Current-version reads, apply authorization and startup reclamation must not act on stale observations.

## What Changes

- Reselect current Resource identity and version after authorization within a consistent SQLite snapshot.
- Select single-Resource query version inside the semantic profile/retrieval transaction.
- Revalidate the authorized direct edge after resolving apply input.
- Restrict initial reclamation to Resource identities observed before inspection, preserving newly allocated Resources under reused Session IDs.

## Impact

No public Tool schema, Resource ID format, database schema, or lifecycle scheduling changes. Root reclamation remains once per workspace per setup.
