## Context
The factory handles both OpenCode generations. V1 uses existing OVA Tool registration; V2 uses the official SDK Tool registration through OVA 0.5.7 Native Context, retaining OVA Session inspection and setup/lifecycle. The production composition must not open workspace state during package import.

## Decisions
- Use a dedicated default-only plugin module for both root and server package exports, leaving `src/index.ts` as the factory composition boundary.
- Defer shared model initialization to model-dependent Tools. Deduplicate concurrent loads within the process and permit retries after failure. Existing `get`, `info`, `diff`, `sections`, `slice`, and `lines` do not require model loading.
- Use the published Potion snapshot `e9d2a44ca6a05ac6685f3b23709ea57eb7352d5b`, retain the existing encoder and fingerprint. The pinned `@huggingface/tokenizers` 0.2.0 implementation does not apply tokenizer JSON padding/truncation in its encode path; a full-input regression fixture checks this. Cache under `~/.cache/agents-resource/potion-code-16M-v2/<revision>`. Stage downloads beside the destination and publish only after loading validates the snapshot. Invalid existing cache entries fail explicitly rather than silently being deleted.
- Use the Potion tokenizer without added special tokens for token counts; use RRF k=60 (also the model card's hybrid policy). These are production defaults, not changes to injected test policies.

## Risks / validation
- Actual OVA/OpenCode V1/V2 installation and real Potion model/Houbridge parity require host verification. Mock registration alone is not proof of host compatibility.
- The cached model contains approximately 33.5 MB of downloaded artifacts; the normalized vocabulary increases in-process memory usage. No model assets are shipped in the package.
