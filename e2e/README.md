# LMS browser checks

Run from the project root after installing the dependencies in Backend and Frontend. Use Node 22. The tests use system Chrome on Linux when available. On other machines run `npx playwright install chromium` from e2e once.

```sh
cd e2e
npm ci
npm test
npx playwright show-report
```

Run only the exam flow with `npm test -- exam.spec.cjs`. Run access and navigation checks with `npm test -- access.spec.cjs`.

Each worker builds the current frontend into a temporary folder and serves it with the real Express API and Socket.IO on loopback. It creates a single-node temporary MongoDB replica set using the backend's mongodb-memory-server package. Set MONGOMS_SYSTEM_BINARY to a compatible local mongod executable to skip the binary download. The worker receives a minimal environment and runs outside the application's .env folders. Redis and queues are disabled. External delivery, multiple API replicas, scheduled jobs and the production proxy are outside this suite.

Each run seeds one institution, a department and batch, three staff accounts and two students. Passwords are randomly generated and the database is removed on normal teardown. Browser sessions are isolated by role. The admin creates and publishes the assessment using the UI. The student changes a choice, reloads, submits one correct and one incorrect answer, and compares results before and after the admin closes the exam. A score mismatch is recorded with soft assertions so subsequent reporting and review checks still run.

The HTML report and screenshots are local to e2e and ignored by Git. A failing score check is a regression signal. Inspect the Locked results, Student report, Admin results and Unlocked results attachments before diagnosing grading.

For the student report and admin test list, the suite checks normal browser caching first. If a record is missing, it retains the failed assertion and makes a diagnostic reload with browser caching disabled. No responses are mocked. The report includes timestamps, request IDs, and cache directives to help distinguish a stale list from a missing database record.
