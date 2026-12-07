# Tasks

## Historical namespace integration (superseded exposure policy)

- [x] Pass the V2-only namespace option to OVA from the assembled Resource plugin.
- [x] Preserve V1 tool names and direct V2 tool exposure under the former contract.
- [x] Exercise registration, execution and cleanup with a V2 host mock under the former contract.

The former live verification task was not completed; the new acceptance gates
below replace it. Historical checks do not count as verification of the new mode.

## Phase 1: OpenSpec

- [x] Replace the former direct-only namespace contract with exclusive Direct/Code Mode requirements.
- [x] Specify shared operation definitions, flat validation, progressive Help and unchanged domain semantics.
- [x] Align the active production entrypoint specification with the selected surface.
- [x] Confirm configuration transport/location and verify the OVA 0.5.6 registration/options API. Host-only visibility limitations remain open.
- [x] Run strict OpenSpec validation (Phase 1 user report: 11/11).

## Phase 2: Implementation

- [x] Extend OVA, verify it independently and pin release 0.5.6 in the manifest (refresh registry lock on installation).
- [x] Implement host-independent registry, flat dispatcher, progressive Help, shared scalar/conditional validation and mode selection.
- [ ] Complete remaining input-only validation at the host boundary (including input syntax), and prove unknown fields survive or are rejected by the V1 OVA and V2 native schemas.
- [x] Wire one selected registration surface per setup into the production entrypoint and preserve existing authorization/lifecycle handling.
- [x] Separate exclusive plugin registration from host-owned exposure; permit native direct exposure without plugin-managed fallback or permission changes.
- [x] Update registration, package and operation regression tests and document the configuration and permission migration.

## Phase 3: Integration and measurement

- [x] Specify and implement six common Help topics, a pure renderer, detailed operation notes and multiple examples, separate from concise Code Mode descriptions.
- [x] Add regression coverage for common topic discovery, validation, no-I/O Help and examples using real handlers and fixture data.
- [x] Expose the shared progressive Help as a twelfth Code Mode method; render mode-specific examples and add registration, no-I/O and strict-validation regression coverage.
- [ ] Execute the expanded Help regression tests and verify the documented examples on the supported runtime.

- [ ] Run typecheck, Bun tests, strict OpenSpec validation and package probes.
- [ ] Verify actual supported V1 and V2 host registration, schema materialization, discovery, execution, invalid input, cancellation and disposal in the applicable modes.
- [ ] Measure model-facing schema/catalog and total interaction token counts under comparable conditions, including Help and search overhead.

## Native V2 Tool registration migration

- [x] Pin OVA 0.5.7 and official V2 SDK types; use native Tool registration and retain V1, Session inspection and setup/lifecycle.
- [x] Declare explicit string outputs for Code Mode; add exact output, rollback and stale executor tests.
- [ ] Refresh registry lock, execute full CI and validate the official SDK types.
- [ ] Verify actual V2 Code Mode variable values for empty text, JSON strings and chained calls.

## Host-owned exposure acceptance

- [x] Align the normative registration contract, Help, verification guide and registration regression assertions with V2.4.4 host-native direct exposure.
- [ ] Verify all four plugin/host setting combinations on a real host, including Help, exact executor/host result handling, invalid arguments and host permission enforcement for individually exposed methods.
- [ ] Verify parent/child Resource authorization and denied updates in flat Direct Mode, native Code Mode and host-native direct exposure; do not infer authorization from tool visibility.
