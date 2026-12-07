# Enable production plugin registration

## Why
The existing dependency-injected factory cannot be loaded as a package plugin; there is no package entrypoint or production model runtime.

## What Changes
- Export one dual-generation server plugin using OVA setup and native V2 Tool registration from package root and `./server`.
- Initialize the pinned Potion model and semantic ID generator lazily, with a user-local shared model cache.
- Count content tokens using the same tokenizer and use RRF k=60 as the production policy.
- Preserve the topology, database lifecycle and the OVA Session/lifecycle boundary; the configurable exposure contract in the active tools change supersedes the former public tool names.

## Impact
- Affected specs: architecture.
- Affected code: package exports, production runtime, model loading, registration and tests.
