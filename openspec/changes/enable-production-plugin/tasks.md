## 1. Production composition
- [x] 1.1 Add package root/server exports and default OVA plugin.
- [x] 1.2 Add lazy model initialization, staged shared-cache download and production defaults.
- [x] 1.3 Add package registration, initialization retry and Tool execution regression tests.
- [ ] 1.4 Run Bun typecheck, tests and strict OpenSpec validation.
- [ ] 1.5 Verify actual OpenCode V1/V2 host registration and real Potion artifact/tokenizer parity.

## 2. Distribution and host acceptance
- [x] 2.1 Add a real npm archive inventory check and an opt-in independent production dependency install/registration probe.
- [x] 2.2 Add an OpenCode V2 activation probe that checks the registry state rather than the display-only plugin list; cover failure and stale npm package fixtures.
- [ ] 2.3 Run the installed-package probe on Windows with Bun 1.3.14.
- [ ] 2.4 Confirm active server registration on the actual configured V2 host; record its version and source.
- [ ] 2.5 Verify actual V1/V2 tool schema materialization, invocation and disposal, plus real Potion parity (not covered by the archive or activation probes).
