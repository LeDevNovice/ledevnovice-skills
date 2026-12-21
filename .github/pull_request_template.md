## What changes

<!-- One skill per pull request when possible. -->

## Evidence

- [ ] `npm run verify` passes
- [ ] Evals written or updated before the instructions
- [ ] New minor/major version: benchmark re-run and recorded (`npm run benchmark:record`)
- [ ] Description changed or skill added: `npm run triggers -- library` shows no shadowing

## Review rubric (docs/authoring.md, JUDGE)

- [ ] JUDGE-001 every paragraph fixes something the agent gets wrong without it
- [ ] JUDGE-002 one default per decision, not a menu
- [ ] JUDGE-003 degree of freedom matches the cost of a mistake
- [ ] JUDGE-004 gotchas come from observed failures
- [ ] JUDGE-005 each script earns its place and handles its errors
- [ ] JUDGE-006 description rejects near misses and catches indirect phrasings
- [ ] JUDGE-007 one coherent unit of work
- [ ] JUDGE-008 nothing will go stale with the next model or date

## Rule change?

- [ ] No
- [ ] Yes: ADR `docs/adr/NNNN-...`, check, tests, docs/authoring.md and all skills migrated in this pull request
