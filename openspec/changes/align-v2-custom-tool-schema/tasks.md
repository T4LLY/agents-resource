# Tasks

## 1. Phase 0 contract evidence

- [x] 1.1 Compare pinned V1.18.30, V2.0.3 and V2.1.4 schema types and runtime branches at source level.
- [x] 1.2 Record the Standard Schema to model-facing JSON Schema conversion risk separately from a confirmed runtime failure.

## 2. Phase 1 OpenSpec alignment

- [x] 2.1 Replace the erroneous JSON-Schema-only premise with the verified V2 `Tool.ValueSchema` union.
- [x] 2.2 Specify scalar semantic preservation, host-level evidence requirements and failure behavior without new consumer APIs.
- [x] 2.3 Leave implementation, namespace policy, Resource Worktree policy and version untouched.
- [ ] 2.4 Validate with `openspec validate align-v2-custom-tool-schema --type change --strict` (CLI not available in the authoring environment).

## 3. Follow-on runtime verification (not part of Phase 1)

- [ ] 3.1 On pinned V2.0.3, check actual Zod resolution, registration, model-visible schema conversion, valid/invalid execution and disposal.
- [ ] 3.2 Repeat on the explicitly selected newer V2 host; record the exact build under test.
- [ ] 3.3 Run V1.18.30 regression, cancellation checks on V2.0.12+ and CI.
- [ ] 3.4 If a failure is reproduced, approve and implement the smallest compatible change; otherwise retain the existing runtime mapping.
