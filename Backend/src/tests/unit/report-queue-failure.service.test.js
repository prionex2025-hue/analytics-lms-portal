const { isTerminalJobFailure } = require("../../services/report-queue-failure.service");

/**
 * BullMQ (>= 5) emits the worker `failed` event after EVERY moveToFailed, not
 * only the last one. A job configured with `attempts: 3` therefore emits
 * `failed` three times, but only the third is terminal. The admin-visible
 * FAILED status must not flip on the intermediate ones (audit item 6).
 */
describe("report queue terminal failure gate", () => {
  const job = (attemptsMade, attempts) => ({ attemptsMade, opts: { attempts } });

  it("treats an intermediate retryable failure as non-terminal", () => {
    // attempts: 3 -> failures with attemptsMade 1 and 2 will be retried.
    expect(isTerminalJobFailure(job(1, 3))).toBe(false);
    expect(isTerminalJobFailure(job(2, 3))).toBe(false);
  });

  it("treats the failure equal to the configured attempts as terminal", () => {
    expect(isTerminalJobFailure(job(3, 3))).toBe(true);
    expect(isTerminalJobFailure(job(1, 1))).toBe(true);
  });

  it("defaults to terminal when attempts are absent or malformed", () => {
    // No configured attempts => first failure is final.
    expect(isTerminalJobFailure({ attemptsMade: 1 })).toBe(true);
    expect(isTerminalJobFailure({ attemptsMade: 0, opts: {} })).toBe(true);
    expect(isTerminalJobFailure(null)).toBe(true);
  });
});
