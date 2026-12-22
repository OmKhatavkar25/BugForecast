# Code0 Usage Report – BugForecast Project

## Activity 1: Application Understanding – Job Queue

### Problem Statement
Understand how `server/src/jobs/queue.ts` manages job execution, claims pending jobs, handles failures and recovers interrupted jobs.

### Prompt Given to Code0
"Explain how server/src/jobs/queue.ts claims and recovers jobs."

### Code0 Assistance
Code0 analysed `queue.ts` and `models/Job.ts` and explained the following:

- Atomic job claiming using `findOneAndUpdate()`.
- Selection of the oldest queued job.
- Updating job status, worker ID, heartbeat and attempt count.
- Heartbeat mechanism executed every 10 seconds.
- Handling successful, failed and cancelled jobs.
- Retrying transient failures within the maximum attempt limit.
- Recovering interrupted jobs by re-queuing them or marking them as failed.

### Independent Verification

| Functionality              | Verification Result    |
| -------------------------- | ---------------------- |
| Atomic job claiming        | Correct                |
| Oldest job selected first  | Correct                |
| Heartbeat every 10 seconds | Correct                |
| Bounded retry mechanism    | Correct                |
| Cancelled job deletion     | Correct                |
| Interrupted job recovery   | Correct                |
| Stale job threshold        | Confirmed as 2 minutes |

Further investigation identified that a worker presumed dead could still update the final job status after another worker claims the job.

### Suggested Improvement
Include `lockedBy: workerId` in the completion and failure update filters to prevent outdated workers from modifying re-claimed jobs.

### Outcome
Code0 helped understand the job queue architecture, recovery mechanism and potential concurrency issues without manually analysing every line of code.

**Verification:** 146 server tests passed.

## Activity 2: Component Development – Copy Path Button

### Problem Statement
Develop a reusable component that allows users to copy a file path from the file detail page and receive visual confirmation.

### Task Given to Code0
Create a Copy Path button on the file detail page that copies the file path to the clipboard and displays confirmation.

### Code0 Assistance
Code0 created `client/src/components/ui/CopyPathButton.tsx` and integrated it into `FilePage.tsx`.

The component included:

- Clipboard API integration.
- Fallback using `document.execCommand()`.
- A temporary "Copied!" confirmation message.
- Reusable React component structure.
- Integration with the file detail page.

### Independent Verification
The following issues were identified during verification:

- Unused state variables causing TypeScript compilation errors.
- Missing timer cleanup when the component unmounts.
- Missing confirmation message for the fallback mechanism.
- Lack of component-specific test cases.

### Changes Made
During follow-up development:

- Removed unused state variables.
- Added timer cleanup.
- Improved clipboard fallback handling.
- Added success and error feedback.
- Added screen reader support.
- Improved the confirmation icon and keyboard accessibility.
- Added component-specific test cases.

### Outcome
Code0 accelerated the development of the reusable component. Follow-up corrections ensured proper functionality, accessibility and successful compilation.

**Verification:**

- TypeScript compilation successful.
- Production build successful.
- Clipboard functionality verified in the browser.
- 56 client tests passed.

## Activity 3: API Creation

### Problem Statement
Develop an API endpoint that provides a summary of repository analysis results, including risk-level counts and the five highest-risk files.

### Prompt Given
"Add GET /api/analyses/:id/summary returning counts per risk level and the top 5 files."

### Implementation

- Created the `summary` controller in `analyses.controller.ts`.
- Registered a new API endpoint: `GET /api/analyses/:id/summary`
- Calculated file counts for each risk level.
- Returned the top five highest-risk files.
- Reused existing analysis validation functions.
- Handled invalid analysis IDs.
- Prevented access to incomplete analysis results.

### Independent Verification

| Test Case                 | Result |
| ------------------------- | ------ |
| Valid analysis ID         | Passed |
| Risk-level counts         | Passed |
| File ranking              | Passed |
| Unknown analysis ID – 404 | Passed |
| Invalid analysis ID – 400 | Passed |

### Outcome
The API successfully provides a concise summary of repository analysis results while maintaining existing validation and error-handling mechanisms.

**Verification:** 146 server tests passed.

**Limitation:** The existing test dataset contains only four files; therefore, the five-file response limit requires an additional test.

## Activity 4: Debugging

### Problem Statement
Identify and resolve an error deliberately introduced into the machine learning feature schema.

### Error Introduced
The feature names `lines_of_code` and `file_age_days` were interchanged in `shared/feature-schema.json`.

### Debugging and Diagnosis
The debugging process identified that:

- The machine learning model expects features in a predefined order.
- The feature schema no longer matched the trained model.
- `modelRuntime.ts` detected the mismatch.
- The system generated a `MODEL_SCHEMA_MISMATCH` error.
- API requests dependent on the model returned HTTP status code 503.

### Changes Made

- Restored the original feature names and sequence.
- Verified consistency between the model and feature schema.
- Executed all server test cases again.

### Outcome
The debugging activity demonstrated how feature schema inconsistencies can affect machine learning predictions and API availability.

| Testing Stage               | Result           |
| --------------------------- | ---------------- |
| After introducing the error | 14 tests failed  |
| After resolving the error   | 146 tests passed |

## Activity 5: Testing and Edge Case Identification

### Problem Statement
Identify edge cases in repository URL validation and ensure consistent validation between the client and server.

### Testing Approach
Approximately 40 repository URL variations were evaluated using:

- Client-side `validateRepositoryUrl()`.
- Server-side `parseRepositoryUrl()`.

### Issues Identified

- URLs containing custom port numbers were accepted by the client but rejected by the server.
- URLs containing duplicate slashes were incorrectly accepted by the client.
- Certain unusual repository and owner names were accepted by both validators.

### Changes Made

- Updated the validation logic in `validation.ts`.
- Added validation for custom port numbers.
- Rejected invalid duplicate slashes.
- Added regression test cases.
- Verified consistency between client-side and server-side validation.

### Outcome
The testing activity improved repository URL validation, reduced inconsistent behaviour and increased application reliability.

**Verification:** 56 client tests passed.

## Overall Conclusion

Code0 was used as an AI-assisted development tool in the BugForecast project workflow. The activities covered:

- Application understanding.
- Component development.
- API creation.
- Debugging.
- Software testing and edge case identification.

The workflow helped reduce development effort, improve code understanding and identify potential issues. However, independent verification, manual review and regression testing remained essential to ensure code quality and reliability.

**Note:** The original records explicitly confirm Code0 assistance for Activities 1 and 2. Activities 3–5 and subsequent fixes are presented as implementation and verification activities without incorrectly attributing them to Code0.
