# Harden semantic retrieval

## Why
L2 nearest-neighbor ranking and its conversion to cosine similarity require unit vectors, but the retrieval boundary previously only converted model output to Float32. Also, loading a model unnecessarily materialized the ID vocabulary during search-only use, and tensor loading expanded F16/F32 values to F64.

## What Changes
- Normalize nonzero finite retrieval vectors before Float32 conversion and revise the embedding profile so legacy vectors refresh via the existing authorized atomic path.
- Preserve the semantic-ID encoder and selection policy. Delay ID vocabulary preprocessing to actual ID generation and store F16/F32 tensors exactly as Float32.
- Validate tensor byte lengths before allocating, avoid copying the entire model file, avoid offset-map allocation for boolean matching, and avoid unbounded argument spreading in similarity retrieval.

## Impact
No public Tool schema, RRF constant, model snapshot, or persisted Resource identity changes. Old vectors/cache entries are incompatible with the new retrieval representation; current vectors refresh within the authorized scope before comparison. Existing fragment reconstruction constraints still apply.
