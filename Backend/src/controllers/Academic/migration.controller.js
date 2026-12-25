const { asyncHandler, ApiError } = require("../../utils/http");
const { getPagination } = require("../../utils/pagination");
const hierarchy = require("../../services/academic-hierarchy.service");
const migration = require("../../services/academic-migration.service");
const { createAuditLog } = require("../../services/audit.service");

const listMigrationReviews = asyncHandler(async (req, res) => {
  const db = await hierarchy.getDb();
  const { page, limit, skip } = getPagination(req.query, { maxLimit: 200 });
  const where = {
    ...(req.query.collegeId ? { collegeId: req.query.collegeId } : {}),
    ...(req.query.status ? { status: hierarchy.normalizeUpper(req.query.status) } : {}),
    ...(req.query.issueCode ? { issueCode: hierarchy.normalizeUpper(req.query.issueCode) } : {}),
    ...(req.query.entityType ? { entityType: hierarchy.normalizeUpper(req.query.entityType) } : {}),
  };
  const [data, total] = await Promise.all([
    db.academicMigrationReview.findMany({ where, orderBy: [{ createdAt: "desc" }], skip, take: limit }),
    db.academicMigrationReview.count({ where }),
  ]);
  return res.status(200).json({ data, pagination: { page, limit, total, pages: Math.ceil(total / limit) } });
});

const resolveMigrationReview = asyncHandler(async (req, res) => {
  const db = await hierarchy.getDb();
  const existing = hierarchy.assertFound(
    await db.academicMigrationReview.findUnique({ where: { id: req.params.reviewId } }),
    "Migration review"
  );
  const updated = await db.academicMigrationReview.update({
    where: { id: existing.id },
    data: {
      status: hierarchy.normalizeUpper(req.body.status),
      resolutionNotes: req.body.resolutionNotes || null,
      resolvedBy: req.superAdmin?.id || null,
      resolvedAt: new Date(),
    },
  });
  await createAuditLog({
    action: "ACADEMIC_MIGRATION_REVIEW_RESOLVED",
    targetType: "ACADEMIC_MIGRATION_REVIEW",
    targetId: updated.id,
    collegeId: existing.collegeId,
    superAdminId: req.superAdmin?.id || null,
    beforeState: existing,
    afterState: updated,
  });
  return res.status(200).json({ data: updated });
});

const previewMigration = asyncHandler(async (req, res) => {
  const db = await hierarchy.getDb();
  const report = await migration.runAcademicMigration({
    db,
    apply: false,
    collegeId: req.query.collegeId || null,
  });
  return res.status(200).json({ data: report });
});

const applyMigration = asyncHandler(async (req, res) => {
  if (req.body?.confirmationText !== "APPLY_ACADEMIC_MIGRATION") {
    throw new ApiError(400, "Typed acknowledgment mismatch. Expected: APPLY_ACADEMIC_MIGRATION");
  }
  const db = await hierarchy.getDb();
  const report = await migration.runAcademicMigration({
    db,
    apply: true,
    collegeId: req.body.collegeId || null,
  });
  await createAuditLog({
    action: "ACADEMIC_MIGRATION_APPLIED",
    targetType: "ACADEMIC_MIGRATION",
    targetId: null,
    collegeId: req.body.collegeId || null,
    superAdminId: req.superAdmin?.id || null,
    afterState: report,
  });
  return res.status(200).json({ data: report });
});

module.exports = {
  listMigrationReviews,
  resolveMigrationReview,
  previewMigration,
  applyMigration,
};
