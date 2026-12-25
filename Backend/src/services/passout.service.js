const crypto = require("crypto");
const models = require("../models");
const { ApiError } = require("../utils/http");
const { withRedisLock } = require("./redis-lock.service");
const { createAuditLog } = require("./audit.service");
const {
  STUDENT_STATUS,
  EXPECTED_PASSOUT_MONTH,
  getEligibilityDate,
  validateExpectedPassoutYear,
  promoteStudentToPassout,
  reverseStudentFromPassout,
  runInTransaction,
} = require("./student-lifecycle.service");
const { toPublicStudent } = require("../utils/serializers");
const { logger } = require("../utils/logger");

const JOB_STATUS = Object.freeze({
  QUEUED: "QUEUED",
  PROCESSING: "PROCESSING",
  AWAITING_APPROVAL: "AWAITING_APPROVAL",
  COMPLETED: "COMPLETED",
  COMPLETED_WITH_ERRORS: "COMPLETED_WITH_ERRORS",
  FAILED: "FAILED",
  REJECTED: "REJECTED",
});

// A PROCESSING job that has not been touched for this long is assumed abandoned
// (worker crash / deploy mid-run) and is eligible for recovery.
const STUCK_JOB_TIMEOUT_MS = 30 * 60 * 1000;

const logJobDispatchFailure = (jobId, error) => {
  logger.error("passout.job_dispatch_failed", { jobId, message: error?.message || String(error) });
};

// Fire-and-forget the processor, but never lose the failure: a thrown error used
// to be swallowed (`.catch(() => null)`), leaving the job stranded in QUEUED.
const schedulePassoutJob = (jobId) => {
  setImmediate(() => processPassoutJob(jobId).catch((error) => logJobDispatchFailure(jobId, error)));
};

const IN_PROGRESS_POLICIES = new Set(["SKIP", "ALLOW"]);
const CHUNK_SIZE = 50;

const uniqueIds = (values = []) => [...new Set(values.filter(Boolean).map((value) => String(value)))];

const buildStudentWhere = ({ collegeId, departmentId, year, studentIds, batchId, batchIds = [], status = STUDENT_STATUS.ACTIVE }) => ({
  collegeId,
  ...(departmentId ? { departmentId } : {}),
  ...(year ? { expectedPassoutYear: year, expectedPassoutMonth: EXPECTED_PASSOUT_MONTH } : {}),
  ...(status ? { studentStatus: status } : {}),
  ...(studentIds?.length ? { id: { in: uniqueIds(studentIds) } } : {}),
  ...((batchId || batchIds.length) ? { OR: uniqueIds([...(Array.isArray(batchIds) ? batchIds : []), batchId]).flatMap((id) => [{ batchIds: { in: [id] } }, { batchId: id }]) } : {}),
});

const getBatchIds = (student) => uniqueIds([
  ...(Array.isArray(student?.batchIds) ? student.batchIds : []),
  student?.batchId,
]);

const buildIdempotencyKey = ({ collegeId, departmentId, passoutYear, scopeType, studentIds, batchIds, retryOf }) =>
  crypto.createHash("sha256").update(JSON.stringify({
    collegeId,
    departmentId: departmentId || null,
    passoutYear,
    scopeType,
    studentIds: uniqueIds(studentIds).sort(),
    batchIds: uniqueIds(batchIds).sort(),
    retryOf: retryOf || null,
  })).digest("hex");

const assertPolicy = (policy) => {
  const normalized = String(policy || "SKIP").trim().toUpperCase();
  if (!IN_PROGRESS_POLICIES.has(normalized)) {
    throw new ApiError(422, "inProgressAttemptPolicy must be SKIP or ALLOW", null, "INVALID_PASSOUT_ATTEMPT_POLICY");
  }
  return normalized;
};

const getStudentDependencies = async (db, studentId) => {
  const [submissions, inProgressAttempts, sessions, submissionRows] = await Promise.all([
    db.submission.count({ where: { userId: studentId } }),
    db.submission.count({ where: { userId: studentId, status: "IN_PROGRESS" } }),
    db.testSession.count({ where: { userId: studentId } }).catch(() => 0),
    db.submission.findMany({ where: { userId: studentId }, select: { id: true }, take: 5000 }).catch(() => []),
  ]);
  const submissionIds = submissionRows.map((submission) => submission.id).filter(Boolean);
  const answers = submissionIds.length ? await db.answer.count({ where: { submissionId: { in: submissionIds } } }).catch(() => 0) : 0;

  return {
    submissions: Number(submissions || 0),
    inProgressAttempts: Number(inProgressAttempts || 0),
    answers: Number(answers || 0),
    sessions: Number(sessions || 0),
  };
};

const loadEligibleStudents = async ({ db, collegeId, departmentId, passoutYear, studentIds, batchId, batchIds, page = 1, limit = 50 }) => {
  const year = validateExpectedPassoutYear(passoutYear);
  const safePage = Math.max(1, Number(page) || 1);
  const safeLimit = Math.min(100, Math.max(1, Number(limit) || 50));
  const where = buildStudentWhere({ collegeId, departmentId, year, studentIds, batchId, batchIds });
  const [total, students] = await Promise.all([
    db.student.count({ where }),
    db.student.findMany({
      where,
      include: { batches: true, department: true, college: true },
      orderBy: [{ fullName: "asc" }, { id: "asc" }],
      skip: (safePage - 1) * safeLimit,
      take: safeLimit,
    }),
  ]);

  const data = await Promise.all(students.map(async (student) => ({
    ...toPublicStudent(student),
    expectedPassoutMonth: EXPECTED_PASSOUT_MONTH,
    eligibilityDate: getEligibilityDate(year).toISOString(),
    dependencies: await getStudentDependencies(db, student.id),
  })));

  return {
    data,
    pagination: { page: safePage, limit: safeLimit, total, totalPages: Math.ceil(total / safeLimit) },
    passoutYear: year,
    eligibilityDate: getEligibilityDate(year).toISOString(),
  };
};

const previewPassout = async ({ db, collegeId, departmentId, passoutYear, studentIds, batchId, batchIds, scopeType = "INDIVIDUAL", page, limit, now = new Date() }) => {
  const result = await loadEligibleStudents({ db, collegeId, departmentId, passoutYear, studentIds, batchId, batchIds, page, limit });
  const eligibleDate = new Date(result.eligibilityDate);
  const beforeScheduledDate = now < eligibleDate;
  const incomplete = result.data.filter((student) => student.dependencies.inProgressAttempts > 0);
  const affectedBatchIds = uniqueIds(result.data.flatMap(getBatchIds));
  const batches = affectedBatchIds.length
    ? await db.batch.findMany({ where: { id: { in: affectedBatchIds }, collegeId }, include: { department: true } })
    : [];

  return {
    ...result,
    previewHash: buildIdempotencyKey({ collegeId, departmentId, passoutYear: result.passoutYear, scopeType, studentIds, batchIds: uniqueIds([...(batchIds || []), ...(scopeType === "BATCH" ? [batchId] : [])]) }),
    beforeScheduledDate,
    policy: { scheduledPromotionRequiresApproval: true, inProgressAttemptPolicy: "SKIP" },
    exceptions: {
      incompleteAttempts: incomplete.map((student) => ({ studentId: student.id, count: student.dependencies.inProgressAttempts })),
      invalidBatchReferences: result.data.filter((student) => getBatchIds(student).some((id) => !batches.some((batch) => String(batch.id) === id))).map((student) => student.id),
    },
    affectedBatches: batches.map((batch) => ({ id: batch.id, name: batch.name, departmentId: batch.departmentId, status: batch.status || "ACTIVE" })),
  };
};

const archiveBatchIfSafe = async ({ db, batchId, collegeId, actorId, now }) => {
  const batch = await db.batch.findFirst({ where: { id: batchId, collegeId } });
  if (!batch || batch.status === "ARCHIVED" || batch.isArchived === true) return { archived: false, reason: "missing_or_already_archived" };

  const activeStudents = await db.student.count({
    where: {
      collegeId,
      OR: [{ batchIds: { in: [batchId] } }, { batchId }],
      AND: [{
        OR: [
          { studentStatus: STUDENT_STATUS.ACTIVE, isActive: true },
          { studentStatus: null, isActive: true, lifecycleStatus: { not: { in: ["ALUMNI", "GRADUATED", "SUSPENDED", "DROPPED", "BLOCKED"] } } },
        ],
      }],
    },
  });
  if (activeStudents > 0) return { archived: false, reason: "active_students_remain", activeStudents };

  // Archive the batch and its test assignments together. Errors are NOT swallowed
  // here: a half-archived batch (batch flipped, test assignments not) is exactly
  // the kind of silent inconsistency that must surface to the caller.
  await runInTransaction(db, async (tx) => {
    await tx.batch.update({ where: { id: batchId, collegeId }, data: { status: "ARCHIVED", isArchived: true, isActive: false, archivedAt: now, archivedBy: actorId, archivedByAdminId: actorId } });
    await tx.testBatch.updateMany({ where: { batchId, collegeId, isArchived: { not: true } }, data: { isArchived: true, archivedAt: now, archivedByAdminId: actorId } });
  });
  return { archived: true, batchId };
};

const processPassoutJob = async (jobId) => {
  const m = await models.init();
  const db = m.dbClient;
  // The Redis lock only serialises concurrent runs of the SAME job across
  // replicas; it is not the correctness guarantee. Each student promotion is
  // guarded and idempotent (and the processor skips ids already recorded), so a
  // lock timeout returning the current job, or a later recovery re-queue, can
  // never double-promote.
  return withRedisLock({
    lockKey: `lock:passout-job:${jobId}`,
    ttlMs: 120_000,
    waitTimeoutMs: 0,
    onLockTimeout: async () => db.passoutJob.findUnique({ where: { id: jobId } }),
    task: async () => {
      const job = await db.passoutJob.findUnique({ where: { id: jobId } });
      if (!job || [JOB_STATUS.COMPLETED, JOB_STATUS.COMPLETED_WITH_ERRORS].includes(job.status)) return job;
      const startedAt = new Date();
      await db.passoutJob.update({ where: { id: jobId }, data: { status: JOB_STATUS.PROCESSING, startedAt } });

      const selectedIds = uniqueIds(job.selectedStudentIds);
      const candidates = await db.student.findMany({
        where: buildStudentWhere({ collegeId: job.collegeId, departmentId: job.departmentId, year: job.passoutYear, studentIds: selectedIds, batchIds: job.selectedBatchIds || [] }),
        include: { batches: true, department: true },
      });
      const candidateIds = new Set(candidates.map((student) => String(student.id)));
      const requestedIds = selectedIds.length ? selectedIds : candidates.map((student) => String(student.id));
      const total = requestedIds.length;
      const successStudentIds = uniqueIds(job.successStudentIds);
      const skippedStudentIds = uniqueIds(job.skippedStudentIds);
      const failedStudentIds = uniqueIds(job.failedStudentIds);
      const skips = Array.isArray(job.skips) ? [...job.skips] : [];
      const failures = Array.isArray(job.failures) ? [...job.failures] : [];

      for (let offset = 0; offset < requestedIds.length; offset += CHUNK_SIZE) {
        const chunk = requestedIds.slice(offset, offset + CHUNK_SIZE);
        for (const studentId of chunk) {
          if (successStudentIds.includes(studentId) || skippedStudentIds.includes(studentId)) continue;
          try {
            if (!candidateIds.has(studentId)) {
              skippedStudentIds.push(studentId);
              skips.push({ studentId, reason: "NOT_ELIGIBLE_OR_OUTSIDE_SCOPE" });
              continue;
            }
            const dependencies = await getStudentDependencies(db, studentId);
            if (dependencies.inProgressAttempts > 0 && job.policy?.inProgressAttemptPolicy !== "ALLOW") {
              skippedStudentIds.push(studentId);
              skips.push({ studentId, reason: "IN_PROGRESS_ATTEMPT", count: dependencies.inProgressAttempts });
              continue;
            }
            const now = new Date();
            // Delegate to the single authoritative promotion primitive so this
            // scoped job and the annual college-wide promotion can never diverge.
            // It is idempotent (guarded on studentStatus === ACTIVE), sets the
            // passout year, snapshots the student, tags submissions and revokes
            // sessions.
            const promotion = await promoteStudentToPassout({
              db,
              studentId,
              collegeId: job.collegeId,
              passoutYear: job.passoutYear,
              passoutCohortId: null,
              actorId: job.initiatedBy,
              actorType: job.initiatedByType || "ADMIN",
              reason: job.reason || "PASSOUT",
              now,
            });
            if (!promotion.ok) {
              skippedStudentIds.push(studentId);
              skips.push({ studentId, reason: "ALREADY_PROCESSED_OR_CHANGED" });
              continue;
            }
            successStudentIds.push(studentId);

            try {
              await createAuditLog({
                action: "STUDENT_PASSOUT_PROMOTED",
                targetType: "STUDENT",
                targetId: studentId,
                collegeId: job.collegeId,
                adminId: job.initiatedByType === "ADMIN" ? job.initiatedBy : null,
                superAdminId: job.initiatedByType === "SUPER_ADMIN" ? job.initiatedBy : null,
                afterState: {
                  studentStatus: STUDENT_STATUS.PASSOUT,
                  passoutYear: job.passoutYear,
                  operationId: job.id,
                  reason: job.reason || "PASSOUT",
                },
              });
            } catch (auditError) {
              logger.error("passout.student_audit_failed", { jobId, studentId, message: auditError?.message || String(auditError) });
            }
          } catch (error) {
            failedStudentIds.push(studentId);
            failures.push({ studentId, message: error?.message || "Promotion failed" });
          }
        }
        const processed = successStudentIds.length + skippedStudentIds.length + failedStudentIds.length;
        await db.passoutJob.update({ where: { id: jobId }, data: {
          successStudentIds,
          skippedStudentIds,
          failedStudentIds,
          skips,
          failures,
          progress: { processed, total, percent: total ? Math.round((processed / total) * 100) : 100 },
        } });
      }

      const affectedBatchIds = uniqueIds(candidates.flatMap(getBatchIds));
      const archivedBatches = [];
      const archiveErrors = [];
      // Batch archival is intentionally opt-in. Passout Records changes the
      // student lifecycle; it must not silently change batch/test visibility as
      // an unrelated side effect.
      if (job.policy?.archiveBatches === true) {
        for (const batchId of affectedBatchIds) {
          try {
            const outcome = await archiveBatchIfSafe({ db, batchId, collegeId: job.collegeId, actorId: job.initiatedBy, now: new Date() });
            if (outcome.archived) archivedBatches.push(batchId);
          } catch (error) {
            // A batch that stayed active must not be lost: surface it on the job so
            // an operator can see exactly which batches need attention.
            archiveErrors.push({ batchId, message: error?.message || "Batch archival failed" });
          }
        }
      }

      const finalStatus = (failures.length === 0 && archiveErrors.length === 0)
        ? JOB_STATUS.COMPLETED
        : (successStudentIds.length ? JOB_STATUS.COMPLETED_WITH_ERRORS : JOB_STATUS.FAILED);
      const completed = await db.passoutJob.update({ where: { id: jobId }, data: {
        status: finalStatus,
        completedAt: new Date(),
        successStudentIds,
        skippedStudentIds,
        failedStudentIds,
        skips,
        failures,
        affectedBatchIds,
        archivedBatchIds: archivedBatches,
        archiveErrors,
        progress: { processed: total, total, percent: 100 },
      } });
      await createAuditLog({
        action: "PASSOUT_JOB_COMPLETED",
        targetType: "PASSOUT_JOB",
        targetId: jobId,
        collegeId: job.collegeId,
        adminId: job.initiatedByType === "ADMIN" ? job.initiatedBy : null,
        superAdminId: job.initiatedByType === "SUPER_ADMIN" ? job.initiatedBy : null,
        afterState: { status: finalStatus, passoutYear: job.passoutYear, promoted: successStudentIds.length, skipped: skippedStudentIds.length, failed: failedStudentIds.length, archivedBatches: archivedBatches.length, archiveErrors: archiveErrors.length },
      });
      return completed;
    },
  });
};

const createPassoutJob = async ({ db, collegeId, departmentId, passoutYear: rawYear, scopeType = "INDIVIDUAL", studentIds = [], batchIds = [], initiatedBy, initiatedByType = "ADMIN", reason, confirmed = false, previewHash = null, inProgressAttemptPolicy = "SKIP", automatic = false, retryOf = null }) => {
  const passoutYear = validateExpectedPassoutYear(rawYear);
  const normalizedStudentIds = uniqueIds(studentIds);
  const normalizedBatchIds = uniqueIds(batchIds);
  const policy = assertPolicy(inProgressAttemptPolicy);
  if (!automatic && !confirmed) throw new ApiError(409, "Explicit confirmation is required before promotion", null, "PASSOUT_CONFIRMATION_REQUIRED");
  if (!["INDIVIDUAL", "BATCH", "YEAR"].includes(scopeType)) throw new ApiError(422, "Invalid passout promotion scope", null, "INVALID_PASSOUT_SCOPE");
  if (scopeType === "INDIVIDUAL" && normalizedStudentIds.length === 0) throw new ApiError(422, "Select at least one eligible student");
  if (scopeType === "BATCH" && normalizedBatchIds.length === 0) throw new ApiError(422, "Select at least one eligible batch");

  if (previewHash) {
    const expectedPreviewHash = buildIdempotencyKey({ collegeId, departmentId, passoutYear, scopeType, studentIds: normalizedStudentIds, batchIds: normalizedBatchIds });
    if (previewHash !== expectedPreviewHash) {
      throw new ApiError(409, "The promotion preview is stale. Preview the current selection again.", null, "PASSOUT_PREVIEW_STALE");
    }
  }

  const idempotencyKey = buildIdempotencyKey({ collegeId, departmentId, passoutYear, scopeType, studentIds: normalizedStudentIds, batchIds: normalizedBatchIds, retryOf });
  const existing = await db.passoutJob.findFirst({ where: { idempotencyKey } });
  if (existing) return { job: existing, reused: true };

  const job = await db.passoutJob.create({ data: {
    jobId: idempotencyKey,
    idempotencyKey,
    collegeId,
    departmentId: departmentId || null,
    passoutYear,
    expectedPassoutMonth: EXPECTED_PASSOUT_MONTH,
    scopeType,
    selectedStudentIds: normalizedStudentIds,
    selectedBatchIds: normalizedBatchIds,
    initiatedBy,
    initiatedByType,
    reason: String(reason || "").trim().slice(0, 500) || null,
    status: automatic ? JOB_STATUS.AWAITING_APPROVAL : JOB_STATUS.QUEUED,
    policy: { inProgressAttemptPolicy: policy, automatic: Boolean(automatic), approvalRequired: Boolean(automatic), archiveBatches: false },
    progress: { processed: 0, total: 0, percent: 0 },
    retryOf: retryOf || null,
    previewHash: previewHash || null,
  } });
  await createAuditLog({
    action: "PASSOUT_JOB_CREATED",
    targetType: "PASSOUT_JOB",
    targetId: job.id,
    collegeId,
    adminId: initiatedByType === "ADMIN" ? initiatedBy : null,
    superAdminId: initiatedByType === "SUPER_ADMIN" ? initiatedBy : null,
    afterState: { passoutYear, scopeType, selectedStudentCount: normalizedStudentIds.length, selectedBatchCount: normalizedBatchIds.length, automatic: Boolean(automatic), reason: job.reason || null },
  });
  if (!automatic) schedulePassoutJob(job.id);
  return { job, reused: false };
};

/**
 * Approve an `AWAITING_APPROVAL` job created by the scheduler (when
 * `env.passout.approvalRequired` is on). Until this existed the job sat in
 * AWAITING_APPROVAL forever with no way to run it — a dead end.
 */
const approvePassoutJob = async ({ db, jobId, collegeId, actorId, actorType = "ADMIN", reason = null }) => {
  const job = await db.passoutJob.findFirst({ where: { id: jobId, collegeId } });
  if (!job) throw new ApiError(404, "Passout job not found");
  if (job.status !== JOB_STATUS.AWAITING_APPROVAL) {
    throw new ApiError(409, "Only a job awaiting approval can be approved", { status: job.status }, "PASSOUT_JOB_NOT_AWAITING_APPROVAL");
  }

  const approved = await db.passoutJob.update({ where: { id: jobId }, data: {
    status: JOB_STATUS.QUEUED,
    policy: { ...(job.policy || {}), approvalRequired: false },
    approvedBy: actorId,
    approvedAt: new Date(),
    approvalReason: reason ? String(reason).trim().slice(0, 500) : null,
  } });
  await createAuditLog({ action: "PASSOUT_JOB_APPROVED", targetType: "PASSOUT_JOB", targetId: jobId, collegeId, adminId: actorType === "ADMIN" ? actorId : null, superAdminId: actorType === "SUPER_ADMIN" ? actorId : null, afterState: { status: JOB_STATUS.QUEUED, passoutYear: job.passoutYear } });
  schedulePassoutJob(jobId);
  return approved;
};

/**
 * Reject an `AWAITING_APPROVAL` job. It becomes terminal (REJECTED) and is not
 * processed; a later eligibility sweep may create a fresh job.
 */
const rejectPassoutJob = async ({ db, jobId, collegeId, actorId, actorType = "ADMIN", reason = null }) => {
  const job = await db.passoutJob.findFirst({ where: { id: jobId, collegeId } });
  if (!job) throw new ApiError(404, "Passout job not found");
  if (job.status !== JOB_STATUS.AWAITING_APPROVAL) {
    throw new ApiError(409, "Only a job awaiting approval can be rejected", { status: job.status }, "PASSOUT_JOB_NOT_AWAITING_APPROVAL");
  }

  const rejected = await db.passoutJob.update({ where: { id: jobId }, data: {
    status: JOB_STATUS.REJECTED,
    rejectedBy: actorId,
    rejectedAt: new Date(),
    rejectionReason: reason ? String(reason).trim().slice(0, 500) : null,
  } });
  await createAuditLog({ action: "PASSOUT_JOB_REJECTED", targetType: "PASSOUT_JOB", targetId: jobId, collegeId, adminId: actorType === "ADMIN" ? actorId : null, superAdminId: actorType === "SUPER_ADMIN" ? actorId : null, afterState: { status: JOB_STATUS.REJECTED, passoutYear: job.passoutYear } });
  return rejected;
};

/**
 * Re-queue jobs left in PROCESSING past `staleMs` (worker crash / deploy
 * mid-run). Resumption is safe because the processor skips students already in
 * successStudentIds/skippedStudentIds, so it can never double-promote.
 */
const recoverStuckPassoutJobs = async ({ db, now = new Date(), staleMs = STUCK_JOB_TIMEOUT_MS, limit = 20 } = {}) => {
  const threshold = new Date(now.getTime() - Math.max(0, Number(staleMs) || 0));
  const stuck = await db.passoutJob.findMany({
    where: { status: JOB_STATUS.PROCESSING, startedAt: { lt: threshold } },
    orderBy: { startedAt: "asc" },
    take: limit,
  });

  const recovered = [];
  for (const job of stuck) {
    try {
      await db.passoutJob.update({ where: { id: job.id }, data: { status: JOB_STATUS.QUEUED, startedAt: null, recoveredAt: now } });
      await createAuditLog({ action: "PASSOUT_JOB_RECOVERED", targetType: "PASSOUT_JOB", targetId: job.id, collegeId: job.collegeId, adminId: null, afterState: { previousStartedAt: job.startedAt || null } });
      schedulePassoutJob(job.id);
      recovered.push(job.id);
    } catch (error) {
      logJobDispatchFailure(job.id, error);
    }
  }

  return { scanned: stuck.length, recovered };
};

// Manual jobs are dispatched immediately, but the API process may terminate
// between job creation and dispatch. A periodic sweep rescues old QUEUED jobs
// so the durable job record, rather than the web process lifetime, is the
// source of truth for completion.
const recoverQueuedPassoutJobs = async ({ db, now = new Date(), staleMs = 60 * 1000, limit = 20 } = {}) => {
  const threshold = new Date(now.getTime() - Math.max(0, Number(staleMs) || 0));
  const queued = await db.passoutJob.findMany({
    where: { status: JOB_STATUS.QUEUED, createdAt: { lt: threshold } },
    orderBy: { createdAt: "asc" },
    take: limit,
  });
  for (const job of queued) schedulePassoutJob(job.id);
  return { scanned: queued.length, recovered: queued.map((job) => job.id) };
};

const retryPassoutJob = async ({ db, jobId, collegeId, initiatedBy, initiatedByType = "ADMIN" }) => {
  const original = await db.passoutJob.findFirst({ where: { id: jobId, collegeId } });
  if (!original) throw new ApiError(404, "Passout job not found");
  if (!Array.isArray(original.failedStudentIds) || original.failedStudentIds.length === 0) throw new ApiError(409, "Passout job has no failed records to retry");
  return createPassoutJob({ db, collegeId, departmentId: original.departmentId, passoutYear: original.passoutYear, scopeType: "INDIVIDUAL", studentIds: original.failedStudentIds, initiatedBy, initiatedByType, reason: `Retry of ${original.id}`, confirmed: true, inProgressAttemptPolicy: original.policy?.inProgressAttemptPolicy || "SKIP", retryOf: original.id });
};

const reversePassoutStudents = async ({ db, collegeId, studentIds = [], actorId, actorType = "SUPER_ADMIN", reason }) => {
  const ids = uniqueIds(studentIds);
  if (ids.length === 0) throw new ApiError(422, "Select at least one passout student");

  const results = { reversedStudentIds: [], skippedStudentIds: [], failures: [] };
  for (const studentId of ids) {
    try {
      const result = await reverseStudentFromPassout({ db, studentId, collegeId, actorId, actorType, reason });
      if (result.ok) {
        results.reversedStudentIds.push(studentId);
        try {
          await createAuditLog({
            action: "STUDENT_PASSOUT_REVERSED",
            targetType: "STUDENT",
            targetId: studentId,
            collegeId,
            adminId: actorType === "ADMIN" ? actorId : null,
            superAdminId: actorType === "SUPER_ADMIN" ? actorId : null,
            beforeState: { studentStatus: STUDENT_STATUS.PASSOUT },
            afterState: { studentStatus: STUDENT_STATUS.ACTIVE, reason: reason || "PASSOUT_REVERSED" },
          });
        } catch (auditError) {
          logger.error("passout.reversal_audit_failed", { studentId, message: auditError?.message || String(auditError) });
        }
      } else {
        results.skippedStudentIds.push(studentId);
      }
    } catch (error) {
      results.failures.push({ studentId, message: error?.message || "Reversal failed" });
    }
  }
  return results;
};

module.exports = {
  JOB_STATUS,
  STUCK_JOB_TIMEOUT_MS,
  buildStudentWhere,
  buildIdempotencyKey,
  getStudentDependencies,
  loadEligibleStudents,
  previewPassout,
  createPassoutJob,
  processPassoutJob,
  retryPassoutJob,
  approvePassoutJob,
  rejectPassoutJob,
  recoverStuckPassoutJobs,
  recoverQueuedPassoutJobs,
  archiveBatchIfSafe,
  reversePassoutStudents,
};
