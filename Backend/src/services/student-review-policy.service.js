const REVIEW_MODES = Object.freeze({
  SHOW_ALL: "show_all",
  SHOW_SCORE_ONLY: "show_score_only",
  SHOW_AFTER_DEADLINE: "show_after_deadline",
});

const normalizeReviewMode = (value) => {
  const normalized = String(value || "").trim().toLowerCase();

  if (["show_all", "all", "full", "full_review", "immediate"].includes(normalized)) {
    return REVIEW_MODES.SHOW_ALL;
  }

  if (["show_score_only", "score_only", "score", "hidden", "none"].includes(normalized)) {
    return REVIEW_MODES.SHOW_SCORE_ONLY;
  }

  if (["show_after_deadline", "after_deadline", "after_test", "after_end", "deadline"].includes(normalized)) {
    return REVIEW_MODES.SHOW_AFTER_DEADLINE;
  }

  return REVIEW_MODES.SHOW_AFTER_DEADLINE;
};

const asTestObject = (test) => (test && typeof test === "object" ? test : {});

const resolveReviewMode = (test = {}) => {
  const safeTest = asTestObject(test);
  return normalizeReviewMode(
    safeTest.reviewMode ||
      safeTest.review_mode ||
      safeTest.resultReviewMode ||
      safeTest.result_review_mode ||
      safeTest.answerVisibility ||
      safeTest.answer_visibility
  );
};

const getReviewDeadline = (test = {}) => {
  const safeTest = asTestObject(test);
  return safeTest.endsAt || safeTest.endDate || safeTest.end_date || safeTest.ends_at || null;
};

const hasDeadlinePassed = (deadline) => {
  if (!deadline) {
    return false;
  }

  const deadlineMs = new Date(deadline).getTime();
  return Number.isFinite(deadlineMs) && Date.now() >= deadlineMs;
};

const isTestCompleted = (test = {}) => {
  const safeTest = asTestObject(test);
  const status = String(safeTest.status || safeTest.lifecycleStatus || safeTest.testStatus || "").trim().toUpperCase();

  // Explicitly completed/archived by an admin, or flagged with a completion marker.
  if (["COMPLETED", "COMPLETE", "ARCHIVED"].includes(status)) {
    return true;
  }
  if (safeTest.completedAt || safeTest.completed_at) {
    return true;
  }

  // IMPORTANT: do NOT treat `endsAt < now` as completion for answer reveal.
  // A student's own attempt window can be extended/resumed past the class
  // deadline, and revealing the key after endsAt would leak answers mid-attempt.
  // Only explicit completion/archival/completedAt closes the test for reveal.
  return false;
};

const canRevealCorrectAnswers = (test = {}) => {
  if (resolveReviewMode(test) === REVIEW_MODES.SHOW_SCORE_ONLY) return false;
  if (isTestCompleted(test)) {
    return true;
  }

  // Explicit instructor opt-in. Do NOT gate this on endsAt alone: endsAt passing
  // does not mean every attempt is done (attempt windows can be extended). The
  // endsAt-as-completion leak is prevented by isTestCompleted() above.
  return resolveReviewMode(test) === REVIEW_MODES.SHOW_ALL;
};

const maskCorrectAnswer = (correctAnswer, test = {}) =>
  canRevealCorrectAnswers(test) ? correctAnswer : null;

const canReviewAttempt = async (db, testId, test) => {
  if (!canRevealCorrectAnswers(test) || !testId) return false;
  const active = await db.submission.findFirst({
    where: { testId, status: { in: ["IN_PROGRESS", "GRADING"] } }, select: { id: true },
  });
  return !active;
};

module.exports = {
  canReviewAttempt,
  REVIEW_MODES,
  canRevealCorrectAnswers,
  getReviewDeadline,
  isTestCompleted,
  maskCorrectAnswer,
  resolveReviewMode,
};
