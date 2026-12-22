# Code0 development experience — NOT YET COMPLETED

> **Status: empty template.** No Code0 usage has been recorded in this file, and nothing below is a result.
>
> The initial implementation of this repository was produced in a Claude Code session, **not** with the Code0 VS Code
> extension. Do not describe any of it as Code0 assistance. This document is only worth submitting if the author fills it
> in with their own real Code0 sessions: the actual prompts, what the extension returned, how the output was checked, and
> what was changed. Delete any activity that did not happen. Fabricated usage, verification or results must not be added.

The assessment asks for 3–5 specific activities. Suggested areas, each with an independent check that already exists in
this repository, so the verification step can point at something real once the work has been done:

| Activity | Where to try Code0 | Existing independent check |
|---|---|---|
| Git history extraction | `server/src/services/git/parser.service.ts`, `history.service.ts` | `server/tests/git-mining.test.ts` (real fixture repository with rename, delete, merge, binary and unusual paths) |
| Feature calculation | `server/src/services/features/*` | `server/tests/features.test.ts` (hand-calculated values, no-future-leakage test) |
| API creation | `server/src/controllers/*`, `routes/index.ts` | `server/tests/api.test.ts` (Supertest against a real database) |
| ONNX integration | `server/src/services/prediction/modelRuntime.ts`, `ml/scripts/export_onnx.py` | parity test against `ml/artifacts/parity_samples.json` (Python vs Node, tolerance 1e-4) |
| Testing | any suite | run the suites and inspect failures yourself |

---

## Activity 1: [name]

### Problem
[What I needed to implement or fix.]

### Code0 assistance
[The actual prompt and the assistance received. Paste the real prompt.]

### Independent verification
[How I tested the suggestions: commands run, tests written, values compared.]

### Changes made
[What I corrected or improved myself.]

### Outcome
[Actual results after verification, including anything that did not work.]

---

## Activity 2: [name]

### Problem
[…]

### Code0 assistance
[…]

### Independent verification
[…]

### Changes made
[…]

### Outcome
[…]

---

## Activity 3: [name]

### Problem
[…]

### Code0 assistance
[…]

### Independent verification
[…]

### Changes made
[…]

### Outcome
[…]

---

## Reflection (optional)

[Where Code0 helped, where it did not, and what you would do differently — only from your own experience.]
