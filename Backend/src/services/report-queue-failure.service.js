/**
 * BullMQ (>= 5) fires the worker `failed` event after EVERY `moveToFailed`,
 * including intermediate failures that will be retried (`attempts: 3`). The
 * admin-visible FAILED status must only flip on the TERMINAL failure, otherwise
 * one retryable hiccup flips the toast / status to FAILED even though the job
 * goes on to succeed.
 *
 * `attemptsMade` has already been incremented by the time the worker emits
 * `failed`, so a job that will be retried still has
 * `attemptsMade < opts.attempts`; a job with no configured attempts is terminal
 * on its first failure. Missing / malformed attempt info fails OPEN (treated as
 * terminal) so a report can never be left stuck in PROCESSING.
 */
const isTerminalJobFailure = (job) => {
  const attemptsMade = Number(job?.attemptsMade);
  if (!Number.isFinite(attemptsMade) || attemptsMade <= 0) return true;
  const configuredAttempts = Number(job?.opts?.attempts);
  const maxAttempts = Number.isFinite(configuredAttempts) && configuredAttempts >= 1 ? configuredAttempts : 1;
  return attemptsMade >= maxAttempts;
};

const failedMessage = "Report generation failed. Please retry.";

const finishFailure = async (model, id) => model.update({
  where: { id, status: { in: ["QUEUED", "PROCESSING"] } },
  data: { status: "FAILED", errorMessage: failedMessage },
});

const retryOrFail = async (model, id, error) => {
  if ([400, 403, 404, 413, 422].includes(error.statusCode)) {
    const { UnrecoverableError } = require("bullmq");
    throw new UnrecoverableError(failedMessage);
  }
  await model.updateMany({
    where: { id, status: "PROCESSING" }, data: { status: "QUEUED" },
  });
  throw error;
};

module.exports = { isTerminalJobFailure, finishFailure, retryOrFail };
