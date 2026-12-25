const models = require("../../models");
const { asyncHandler, ApiError } = require("../../utils/http");
const { getScopedDepartmentId } = require("../../utils/admin-scope");
const { createAuditLog } = require("../../services/audit.service");
const {
  previewPassout,
  createPassoutJob,
  retryPassoutJob,
  approvePassoutJob,
  rejectPassoutJob,
  reversePassoutStudents,
  JOB_STATUS,
} = require("../../services/passout.service");
const { toPublicStudents } = require("../../utils/serializers");

const getActor = (req) => (req.superAdmin
  ? { id: req.superAdmin.id, type: "SUPER_ADMIN" }
  : { id: req.admin?.id || null, type: "ADMIN" });

const assertDepartmentScope = (req, departmentId) => {
  const scoped = getScopedDepartmentId(req, { requiredForDepartmentAdmin: false });
  if (scoped && departmentId && String(scoped) !== String(departmentId)) {
    throw new ApiError(403, "Cross-department access denied", null, "CROSS_DEPARTMENT_ACCESS_DENIED");
  }
  return scoped || departmentId || null;
};

const getPreview = asyncHandler(async (req, res) => {
  const db = (await models.init()).dbClient;
  const departmentId = assertDepartmentScope(req, req.body.departmentId);
  const result = await previewPassout({
    db,
    collegeId: req.collegeId,
    departmentId,
    passoutYear: req.body.passoutYear,
    studentIds: req.body.studentIds,
    batchId: req.body.batchId,
    batchIds: req.body.batchIds,
    scopeType: req.body.scopeType,
    page: req.body.page,
    limit: req.body.limit,
  });
  res.status(200).json(result);
});

const getEligible = asyncHandler(async (req, res) => {
  const db = (await models.init()).dbClient;
  const departmentId = assertDepartmentScope(req, req.query.departmentId);
  const result = await previewPassout({
    db,
    collegeId: req.collegeId,
    departmentId,
    passoutYear: req.query.year,
    batchId: req.query.batchId,
    page: req.query.page,
    limit: req.query.limit,
  });
  res.status(200).json(result);
});

const promote = asyncHandler(async (req, res) => {
  const db = (await models.init()).dbClient;
  const departmentId = assertDepartmentScope(req, req.body.departmentId);
  if (req.superAdmin && !req.body.previewHash) {
    throw new ApiError(409, "Preview the selected passout records before confirming promotion", null, "PASSOUT_PREVIEW_REQUIRED");
  }
  if (req.body.scopeType === "INDIVIDUAL" && req.body.studentIds.length === 0) {
    throw new ApiError(422, "Select at least one student");
  }
  if (req.body.scopeType === "BATCH" && req.body.batchIds.length === 0) {
    throw new ApiError(422, "Select at least one batch");
  }
  const result = await createPassoutJob({
    db,
    collegeId: req.collegeId,
    departmentId,
    passoutYear: req.body.passoutYear,
    scopeType: req.body.scopeType,
    studentIds: req.body.studentIds,
    batchIds: req.body.batchIds,
    initiatedBy: getActor(req).id,
    initiatedByType: getActor(req).type,
    reason: req.body.reason,
    previewHash: req.body.previewHash,
    confirmed: req.body.confirmation === true,
    inProgressAttemptPolicy: req.body.inProgressAttemptPolicy,
  });
  res.status(result.reused ? 200 : 202).json({
    job: result.job,
    reused: result.reused,
    message: result.reused ? "An equivalent passout operation already exists." : "Passout operation queued.",
  });
});

const getJob = asyncHandler(async (req, res) => {
  const db = (await models.init()).dbClient;
  const job = await db.passoutJob.findFirst({ where: { id: req.params.jobId, collegeId: req.collegeId } });
  if (!job) throw new ApiError(404, "Passout job not found");
  assertDepartmentScope(req, job.departmentId);
  res.status(200).json(job);
});

const getHistory = asyncHandler(async (req, res) => {
  const db = (await models.init()).dbClient;
  const departmentId = assertDepartmentScope(req, req.query.departmentId);
  const jobs = await db.passoutJob.findMany({ where: { collegeId: req.collegeId, ...(departmentId ? { departmentId } : {}) }, orderBy: { createdAt: "desc" }, skip: ((Number(req.query.page) || 1) - 1) * (Number(req.query.limit) || 20), take: Number(req.query.limit) || 20 });
  res.status(200).json({ data: jobs, page: Number(req.query.page) || 1, limit: Number(req.query.limit) || 20 });
});

const retry = asyncHandler(async (req, res) => {
  const db = (await models.init()).dbClient;
  const original = await db.passoutJob.findFirst({ where: { id: req.params.jobId, collegeId: req.collegeId } });
  if (!original) throw new ApiError(404, "Passout job not found");
  assertDepartmentScope(req, original.departmentId);
  const actor = getActor(req);
  const result = await retryPassoutJob({ db, jobId: req.params.jobId, collegeId: req.collegeId, initiatedBy: actor.id, initiatedByType: actor.type });
  await createAuditLog({ action: "PASSOUT_JOB_RETRY_REQUESTED", targetType: "PASSOUT_JOB", targetId: req.params.jobId, collegeId: req.collegeId, adminId: actor.type === "ADMIN" ? actor.id : null, superAdminId: actor.type === "SUPER_ADMIN" ? actor.id : null, afterState: { retryJobId: result.job.id } });
  res.status(202).json({ job: result.job, reused: result.reused });
});

const approve = asyncHandler(async (req, res) => {
  const db = (await models.init()).dbClient;
  const existing = await db.passoutJob.findFirst({ where: { id: req.params.jobId, collegeId: req.collegeId } });
  if (!existing) throw new ApiError(404, "Passout job not found");
  assertDepartmentScope(req, existing.departmentId);
  const actor = getActor(req);
  const job = await approvePassoutJob({
    db,
    jobId: req.params.jobId,
    collegeId: req.collegeId,
    actorId: actor.id,
    actorType: actor.type,
    reason: req.body.reason,
  });
  res.status(202).json({ job, message: "Passout operation approved and queued." });
});

const reject = asyncHandler(async (req, res) => {
  const db = (await models.init()).dbClient;
  const existing = await db.passoutJob.findFirst({ where: { id: req.params.jobId, collegeId: req.collegeId } });
  if (!existing) throw new ApiError(404, "Passout job not found");
  assertDepartmentScope(req, existing.departmentId);
  const actor = getActor(req);
  const job = await rejectPassoutJob({
    db,
    jobId: req.params.jobId,
    collegeId: req.collegeId,
    actorId: actor.id,
    actorType: actor.type,
    reason: req.body.reason,
  });
  res.status(200).json({ job, message: "Passout operation rejected." });
});

const getArchivedStudents = asyncHandler(async (req, res) => {
  const db = (await models.init()).dbClient;
  const departmentId = assertDepartmentScope(req, req.query.departmentId);
  const search = String(req.query.search || "").trim();
  const batchId = String(req.query.batchId || "").trim();
  const page = Math.max(Number(req.query.page) || 1, 1);
  const limit = Math.min(Math.max(Number(req.query.limit) || 20, 1), 100);
  const filters = [];
  if (search) {
    filters.push({
      OR: [
        { fullName: { contains: search, mode: "insensitive" } },
        { email: { contains: search, mode: "insensitive" } },
        { studentId: { contains: search, mode: "insensitive" } },
        { enrollNumber: { contains: search, mode: "insensitive" } },
        { enrollmentNumber: { contains: search, mode: "insensitive" } },
      ],
    });
  }
  if (batchId) filters.push({ OR: [{ batchId }, { batchIds: { in: [batchId] } }] });
  const where = {
    collegeId: req.collegeId,
    studentStatus: "PASSOUT",
    ...(departmentId ? { departmentId } : {}),
    ...(req.query.year ? { passoutYear: Number(req.query.year) } : {}),
    ...(filters.length ? { AND: filters } : {}),
  };
  const [total, data] = await Promise.all([
    db.student.count({ where }),
    db.student.findMany({ where, include: { batches: true, department: true }, orderBy: [{ passoutYear: "desc" }, { archivedAt: "desc" }, { id: "asc" }], skip: (page - 1) * limit, take: limit }),
  ]);
  res.status(200).json({ data: toPublicStudents(data), pagination: { page, limit, total, totalPages: Math.ceil(total / limit) } });
});

const getPassoutRecordYears = asyncHandler(async (req, res) => {
  const db = (await models.init()).dbClient;
  const departmentId = assertDepartmentScope(req, req.query.departmentId);
  const rows = await db.student.findMany({
    where: { collegeId: req.collegeId, studentStatus: "PASSOUT", ...(departmentId ? { departmentId } : {}), passoutYear: { not: null } },
    select: { passoutYear: true },
  });
  const years = [...new Set(rows.map((row) => Number(row.passoutYear)).filter((year) => Number.isInteger(year)))].sort((a, b) => b - a);
  const data = await Promise.all(years.map(async (year) => ({
    year,
    count: await db.student.count({ where: { collegeId: req.collegeId, studentStatus: "PASSOUT", passoutYear: year, ...(departmentId ? { departmentId } : {}) } }),
  })));
  res.status(200).json({ data });
});

const reverse = asyncHandler(async (req, res) => {
  const db = (await models.init()).dbClient;
  const actor = getActor(req);
  const departmentId = assertDepartmentScope(req, req.body.departmentId);
  if (departmentId) {
    const scopedStudents = await db.student.findMany({
      where: { id: { in: req.body.studentIds }, collegeId: req.collegeId, departmentId },
      select: { id: true },
    });
    if (scopedStudents.length !== new Set(req.body.studentIds).size) {
      throw new ApiError(403, "One or more students are outside the admin department scope", null, "CROSS_DEPARTMENT_ACCESS_DENIED");
    }
  }
  const result = await reversePassoutStudents({
    db,
    collegeId: req.collegeId,
    studentIds: req.body.studentIds,
    actorId: actor.id,
    actorType: actor.type,
    reason: req.body.reason,
  });
  res.status(result.failures.length ? 207 : 200).json(result);
});

const getArchivedBatches = asyncHandler(async (req, res) => {
  const db = (await models.init()).dbClient;
  const departmentId = assertDepartmentScope(req, req.query.departmentId);
  const where = { collegeId: req.collegeId, OR: [{ status: "ARCHIVED" }, { isArchived: true }], ...(departmentId ? { departmentId } : {}) };
  const data = await db.batch.findMany({ where, include: { department: true }, orderBy: { archivedAt: "desc" }, skip: ((Number(req.query.page) || 1) - 1) * (Number(req.query.limit) || 20), take: Number(req.query.limit) || 20 });
  res.status(200).json({ data });
});

module.exports = { getEligible, getPreview, promote, getJob, getHistory, retry, approve, reject, getArchivedStudents, getPassoutRecordYears, reverse, getArchivedBatches, JOB_STATUS };
