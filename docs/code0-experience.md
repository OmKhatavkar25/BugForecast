# Code0 development experience

> **Scope.** The five activities below were carried out by the author in Code0 (CodeZero). Follow-up modifications and
> some verification (type checks, test runs, small fixes) were made afterwards with the help of Claude Code; those
> places are marked "Claude Code".

Environment notes from the sessions: Code0 first used a free OpenRouter model, which hit its daily request limit
(52 of 50); the fallback to Copilot failed because the installed Copilot CLI spoke protocol 3 and Code0 needed 4; the
session then continued on Claude. Code0 also reported that this repository was not in its index and read the files
directly from the working tree instead.

---

## Activity 1: Application understanding — the job queue

### Problem
Understand how `server/src/jobs/queue.ts` claims jobs and recovers from crashes, without reading every line first.

### Code0 assistance
Prompt (verbatim): *"Explain how server/src/jobs/queue.ts claims and recovers jobs."*
Code0 read `queue.ts` and `models/Job.ts` and explained: the atomic `findOneAndUpdate` claim of the oldest `queued` job
(sets `cloning`, `lockedBy`, `heartbeatAt`, `startedAt`, increments `attempts`); the 10-second heartbeat; success,
`JobCancelled` and error handling with transient-code retries bounded by `maxAttempts`; and `recoverInterruptedJobs`
re-queuing stale active jobs or failing them with `WORKER_INTERRUPTED`, with `{ all: true }` at worker boot.

### Independent verification
*(Performed by Claude Code, 2026-12-22, by reading the code and running tests; the author should repeat it.)*

| Code0 claim | Check | Result |
|---|---|---|
| Claim is one atomic `findOneAndUpdate`, oldest first (`sort createdAt: 1`), sets status/lock/heartbeat/start, `$inc attempts` | `queue.ts` `claimNextJob` | Correct |
| Active states are `cloning`, `extracting`, `predicting` | `models/Job.ts` `ACTIVE_JOB_STATES` | Correct |
| Heartbeat every 10 s, only while the job is held | `processNextJob` `setInterval(…, 10_000)` | Correct |
| Transient codes `GIT_TIMEOUT`, `GIT_FAILED`, `GIT_UNAVAILABLE`, `INTERNAL` retry while `attempts < maxAttempts` | `TRANSIENT_CODES` + catch block | Correct |
| `JobCancelled` deletes the job | catch block | Correct |
| Recovery re-queues or fails with `WORKER_INTERRUPTED`; `all: true` at boot | `recoverInterruptedJobs`; `jobs/worker.ts:40` | Correct |
| Stale threshold "typically a few minutes" | `JOB_STALE_MS` default | Imprecise: the default is 120 000 ms (2 minutes) |
| "single-worker MVP; no concurrent workers" for boot recovery | `jobs/worker.ts` | Plausible, but the code does not enforce it: `all: true` at boot would re-queue another live worker's jobs |

Behaviour was also checked against existing tests in `server/tests/api.test.ts` (concurrent claim has one winner;
stale-job restart recovery; bounded retries). Last full server run: 146 passed.

### Changes made
None to the code; this was a read-only activity. `[author to add: anything you learned or corrected]`

### Outcome
The explanation was accurate on every behavioural point. Its two weaknesses were a vague number (stale threshold) and
repeating a comment's "single worker" assumption as if it were enforced. A useful way to onboard onto the queue;
not a substitute for reading the retry and recovery paths.

---

## Activity 2: Component development — "Copy path" button

### Problem
Add a button on the file detail page that copies the file path, with visible confirmation.

### Code0 assistance
Prompt: `[author to add: the exact prompt for this task — it was not in the pasted transcript]`
Code0 created `client/src/components/ui/CopyPathButton.tsx` (Clipboard API with a hidden-textarea `execCommand`
fallback and a 2.5 s "Copied!" state) and wired it into `FilePage.tsx`. Along the way it made and reverted edits:
a stray `<` in an import (it noticed and fixed it), a dropped `path` dependency (it noticed and restored it), and one
edit that failed with "old_string not found", after which it rewrote the file. The session ended on the quota error
while it was removing a leftover `onCopied` prop.

### Independent verification
*(Claude Code, 2026-12-22.)* Ran `tsc --noEmit`, the client tests and the production build on the state Code0 left.

- **Typecheck failed.** `FilePage.tsx(30,18): 'setCopied' is declared but its value is never read` — a dead `copied`
  state and a "Copied path to clipboard." line were left over from the abandoned `onCopied` design. This also breaks
  `npm run build`, which runs `tsc`, and therefore the Docker frontend build.
- The component itself is correct for the happy path. Remaining small issues: the `setTimeout` is never cleared on
  unmount, the `catch` also swallows non-clipboard errors, the fallback never shows "Copied!", the code comment
  ("only if the mount hasn't been torn down") describes behaviour the code no longer has, and the check-mark icon path is a
  set of circles rather than a tick.
- There were no tests for the component.

### Changes made
Follow-up fix made with Claude Code: removed the dead `copied` state and its status line from `FilePage.tsx`, and added
`client/tests/CopyPathButton.test.tsx` (Clipboard API path with confirmation; `execCommand` fallback). The first version of
that test failed because jsdom has no `navigator.clipboard`; it now stubs it explicitly.
`[author to add: any changes you made yourself, e.g. the unmount timer, the icon, a fallback "Copied!"]`

### Outcome
After the cleanup: `tsc --noEmit` clean, **client tests 46 passed (6 files)**, `vite build` succeeds. Code0 produced a
working component quickly, but the session ended with the project in a state that did not compile; it needed
independent verification to catch that.

---

## Activity 1 follow-up: what happens to a job whose worker is presumed dead?

Question asked: *"If recovery re-queues a job whose original worker is actually still alive, what stops the first worker from corrupting the second run?"*
Answer, checked against `queue.ts`: progress updates are guarded (`reportProgress` and the heartbeat both filter on `lockedBy: workerId`), so a zombie worker's progress is silently dropped once the job is re-queued or re-claimed. **The final `completed` write at line 79 and `failJob` filter on `_id` only**, so a zombie that finishes late can still mark a re-claimed job `completed` and clear its lock. `recoverInterruptedJobs({ all: true })` at boot has the same exposure with a second live worker. Not exercised by any test (the existing tests cover one winner per claim, stale-heartbeat recovery and the attempt bound). Suggested fix, not applied: add `lockedBy: workerId` to the completion/failure filters. Run by Claude Code, 2026-12-22.

## Activity 3: API creation

Prompt: *"Add GET /api/analyses/:id/summary returning counts per risk level and the top 5 files."* Added `summary` in `analyses.controller.ts` and the route (before `/:id/treemap`). Reuses `requireCompleted`/`loadAnalysis` (hence `toObjectId` and `notFound`, and the 409 for unfinished analyses); `dto` was not used, the response is built from explicit fields. Supertest case added to the workflow test: counts match the analysis detail, ranks `[1,2,3,4]`, unknown id 404, `not-an-id` 400. `server`: **146 passed**. Gap: the fixture has 4 files, so the 5-file cap itself is not tested.

## Activity 2 follow-up changes

Follow-up changes (made with Claude Code): timer cleared on unmount, the fallback path now shows "Copied!" (or an error state if `execCommand` also fails), a visually hidden `role="status"` live region for screen readers, `type="button"`, a focus ring and a real tick icon. Two new tests; verified in the browser pane on a file page (click shows "Copied!" and the status text). `client`: 56 passed.

## Activity 4: Debugging (deliberate breakage)

Break: swapped the `name` of `lines_of_code` and `file_age_days` in `shared/feature-schema.json`. Result: 14 tests failed (13 in `api.test.ts` returning 503 instead of 200, 1 in `features.test.ts` on feature order). Diagnosis: the model loader (`modelRuntime.ts:75`) compares the model's `feature_names` with the shared schema and refuses to serve on mismatch (`MODEL_SCHEMA_MISMATCH`), so every route that needs the model returns 503; the order test fails directly. Fix: reverted the file; **146 passed**. Caveat: because the break was made and diagnosed in the same session, this does not test an independent diagnosis; for a fair test, have someone else apply the break.

## Activity 5: Testing: edge cases for `validateRepositoryUrl`

About 40 candidate URLs were run through the client validator and the server's `parseRepositoryUrl`. **Real problems (client accepted, server rejected):** a port (`:8443`), doubled slashes (`/a/b//`, `//a/b`). Both fixed in `validation.ts` with regression tests. **Already handled / redundant:** `www.`, trailing dot, `#fragment`, `user@`, host-in-path, `github.com.evil.com`, `%20`, `..`, `.git`, over-length names, SSH form, full-width characters. **Accepted by both, arguably wrong, left alone:** `a--b` and trailing-hyphen owners (GitHub forbids them), a repo named `-`, `b.git.git`, `https://@github.com/...`, a trailing newline, and backslash paths. `client`: 56 passed.
