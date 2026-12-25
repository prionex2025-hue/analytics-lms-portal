const { asyncHandler, ApiError } = require("../../utils/http");
const { getPagination } = require("../../utils/pagination");
const hierarchy = require("../../services/academic-hierarchy.service");
const tenantAccess = require("../../services/tenant-access.service");
const { createAuditLog } = require("../../services/audit.service");
const { resolveAcademicScope, sameId } = require("../../utils/academic-scope");

const listSubscriptions = asyncHandler(async (req, res) => {
  const db = await hierarchy.getDb();
  const { page, limit, skip } = getPagination(req.query, { maxLimit: 200 });
  const where = req.superAdmin
    ? {
      ...(req.query.collegeId ? { collegeId: req.query.collegeId } : {}),
      ...(req.query.status ? { status: hierarchy.normalizeUpper(req.query.status) } : {}),
    }
    : { collegeId: req.collegeId || req.admin?.collegeId };

  const [data, total] = await Promise.all([
    db.subscription.findMany({ where, orderBy: [{ createdAt: "desc" }], skip, take: limit }),
    db.subscription.count({ where }),
  ]);
  return res.status(200).json({ data, pagination: { page, limit, total, pages: Math.ceil(total / limit) } });
});

const getSubscription = asyncHandler(async (req, res) => {
  const db = await hierarchy.getDb();
  const subscription = hierarchy.assertFound(
    await db.subscription.findUnique({ where: { id: req.params.subscriptionId } }),
    "Subscription"
  );
  if (!req.superAdmin && !sameId(subscription.collegeId, req.collegeId)) {
    throw new ApiError(403, "Cross-college access denied", null, "CROSS_TENANT_ACCESS_DENIED");
  }
  return res.status(200).json({ data: subscription });
});

const createSubscription = asyncHandler(async (req, res) => {
  const db = await hierarchy.getDb();
  const scope = resolveAcademicScope(req);
  const college = await hierarchy.assertCollege(db, scope.collegeId);
  if (req.body.departmentId) {
    await hierarchy.assertDepartment(db, req.body.departmentId, college.id);
  }
  if (req.body.renewedFromId) {
    await hierarchy.assertFound(
      await db.subscription.findUnique({ where: { id: req.body.renewedFromId } }),
      "Previous subscription"
    );
  }
  const startAt = hierarchy.toDate(req.body.startAt, { nullable: false });
  const endAt = hierarchy.toDate(req.body.endAt, { nullable: false });
  const graceUntil = hierarchy.toDate(req.body.graceUntil);
  if (endAt.getTime() <= startAt.getTime()) {
    throw new ApiError(422, "endAt must be after startAt");
  }
  if (graceUntil && graceUntil.getTime() < endAt.getTime()) {
    throw new ApiError(422, "graceUntil cannot precede endAt");
  }

  const created = await db.subscription.create({
    data: {
      collegeId: college.id,
      departmentId: req.body.departmentId || null,
      planCode: req.body.planCode,
      planName: req.body.planName || null,
      startAt,
      endAt,
      graceUntil,
      maxStudents: req.body.maxStudents == null ? null : Number(req.body.maxStudents),
      features: req.body.features || {},
      status: hierarchy.normalizeUpper(req.body.status || "ACTIVE"),
      renewedFromId: req.body.renewedFromId || null,
      notes: req.body.notes || null,
      createdBy: req.superAdmin?.id || null,
    },
  });

  await db.college.update({
    where: { id: college.id },
    data: { subscriptionId: created.id },
  });
  await tenantAccess.invalidateTenantAccessCache(college.id, created.departmentId);
  await createAuditLog({
    action: "ACADEMIC_SUBSCRIPTION_CREATED",
    targetType: "SUBSCRIPTION",
    targetId: created.id,
    collegeId: college.id,
    superAdminId: req.superAdmin?.id || null,
    afterState: created,
  });
  return res.status(201).json({ data: created });
});

const updateSubscription = asyncHandler(async (req, res) => {
  const db = await hierarchy.getDb();
  const existing = hierarchy.assertFound(
    await db.subscription.findUnique({ where: { id: req.params.subscriptionId } }),
    "Subscription"
  );
  const update = {};
  for (const key of ["planCode", "planName", "maxStudents", "features", "notes", "renewedFromId"]) {
    if (req.body[key] !== undefined) update[key] = req.body[key];
  }
  for (const key of ["startAt", "endAt", "graceUntil"]) {
    if (req.body[key] !== undefined) update[key] = hierarchy.toDate(req.body[key]);
  }
  if (req.body.status !== undefined) update.status = hierarchy.normalizeUpper(req.body.status);
  if (req.body.departmentId !== undefined) {
    update.departmentId = req.body.departmentId;
    if (req.body.departmentId) await hierarchy.assertDepartment(db, req.body.departmentId, existing.collegeId);
  }
  const startAt = update.startAt || existing.startAt;
  const endAt = update.endAt || existing.endAt;
  if (new Date(endAt).getTime() <= new Date(startAt).getTime()) {
    throw new ApiError(422, "endAt must be after startAt");
  }
  const updated = await db.subscription.update({ where: { id: existing.id }, data: update });
  await tenantAccess.invalidateTenantAccessCache(existing.collegeId, existing.departmentId);
  await tenantAccess.invalidateTenantAccessCache(existing.collegeId, updated.departmentId);
  await createAuditLog({
    action: "ACADEMIC_SUBSCRIPTION_UPDATED",
    targetType: "SUBSCRIPTION",
    targetId: updated.id,
    collegeId: existing.collegeId,
    superAdminId: req.superAdmin?.id || null,
    beforeState: existing,
    afterState: updated,
  });
  return res.status(200).json({ data: updated });
});

const getAccessStatus = asyncHandler(async (req, res) => {
  const db = await hierarchy.getDb();
  const collegeId = req.superAdmin
    ? (req.query.collegeId || null)
    : (req.collegeId || req.admin?.collegeId || req.user?.collegeId || null);
  if (!collegeId) return res.status(200).json({ data: { status: "PLATFORM", mode: "FULL", allowed: true } });
  const departmentId = req.superAdmin ? null : (req.admin?.departmentId || null);
  const evaluation = await tenantAccess.evaluateTenantAccess({
    db,
    collegeId,
    departmentId,
    principalType: req.superAdmin ? "SUPER_ADMIN" : (req.admin ? "ADMIN" : "STUDENT"),
    action: tenantAccess.ACTIONS.READ,
  });
  return res.status(200).json({ data: evaluation });
});

module.exports = {
  listSubscriptions,
  getSubscription,
  createSubscription,
  updateSubscription,
  getAccessStatus,
};
