## 1. Retrieval and model hardening
- [x] 1.1 Normalize retrieval vectors and revise their cache profile.
- [x] 1.2 Defer ID vocabulary initialization and reduce exact tensor storage overhead.
- [x] 1.3 Remove unnecessary literal-match maps and unbounded similarity argument spreading.
- [x] 1.4 Add regression fixtures for unit vectors, magnitude-independent ranking, profile refresh and lazy vocabulary loading.
- [ ] 1.5 Run full Bun CI and strict OpenSpec validation on the target environment.
- [ ] 1.6 Measure real Potion process memory and verify encoder parity on the pinned snapshot.
