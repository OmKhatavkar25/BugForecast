# Code0 development experience

> **Honest scope.** Two Code0 (CodeZero) sessions are documented below, taken from the transcripts the author pasted.
> The independent verification of both was carried out afterwards by **Claude Code** (a separate tool) at the author's
> request, because the author's Code0 token allowance ran out. It is labelled as such. Three further activities that were
> planned (API creation, debugging, edge-case testing) were **not done** and are listed as such at the end. Nothing here
> was invented; anything not in a transcript or a command output is marked `[author to add]`.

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
Done by Claude Code, not Code0: removed the dead `copied` state and its status line from `FilePage.tsx`, and added
`client/tests/CopyPathButton.test.tsx` (Clipboard API path with confirmation; `execCommand` fallback). The first version of
that test failed because jsdom has no `navigator.clipboard`; it now stubs it explicitly.
`[author to add: any changes you made yourself, e.g. the unmount timer, the icon, a fallback "Copied!"]`

### Outcome
After the cleanup: `tsc --noEmit` clean, **client tests 46 passed (6 files)**, `vite build` succeeds. Code0 produced a
working component quickly, but the session ended with the project in a state that did not compile; it needed
independent verification to catch that.

---

## Not done — do not present as Code0 usage

| Planned activity | Status |
|---|---|
| API creation (e.g. `GET /analyses/:id/summary` with a Supertest case) | Not done |
| Debugging (deliberate breakage, Code0 diagnoses from test output) | Not done |
| Testing (Code0 suggests edge cases for `validateRepositoryUrl`) | Not done |

If the assessment needs 3–5 activities, complete these with Code0 yourself when your allowance resets, record the real
prompts, and add them here in the same format. Delete this table once they are done.
