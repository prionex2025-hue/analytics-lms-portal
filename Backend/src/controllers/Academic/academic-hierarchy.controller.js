const { asyncHandler, ApiError } = require("../../utils/http");
const hierarchy = require("../../services/academic-hierarchy.service");
const crud = require("../../services/academic-crud.service");
const enrollmentService = require("../../services/enrollment.service");
const academicPromotion = require("../../services/academic-promotion.service");
const { resolveAcademicScope, sameId } = require("../../utils/academic-scope");
const { getPagination } = require("../../utils/pagination");

const send = (res, result, status = 200) => {
  if (result && result.pagination) return res.status(status).json(result);
  return res.status(status).json({ data: result });
};

const listDegreeTypes = asyncHandler(async (req, res) => send(res, await crud.listDegreeTypes(req)));
const createDegreeType = asyncHandler(async (req, res) => send(res, await crud.createDegreeType(req), 201));
const updateDegreeType = asyncHandler(async (req, res) => send(res, await crud.updateDegreeType(req)));

const listProgrammes = asyncHandler(async (req, res) => send(res, await crud.listProgrammes(req)));
const getProgramme = asyncHandler(async (req, res) => send(res, await crud.getProgramme(req)));
const createProgramme = asyncHandler(async (req, res) => send(res, await crud.createProgramme(req), 201));
const updateProgramme = asyncHandler(async (req, res) => send(res, await crud.updateProgramme(req)));

const listCurriculumVersions = asyncHandler(async (req, res) => send(res, await crud.listCurriculumVersions(req)));
const createCurriculumVersion = asyncHandler(async (req, res) => send(res, await crud.createCurriculumVersion(req), 201));
const updateCurriculumVersion = asyncHandler(async (req, res) => send(res, await crud.updateCurriculumVersion(req)));

const listAcademicYears = asyncHandler(async (req, res) => send(res, await crud.listAcademicYears(req)));
const createAcademicYear = asyncHandler(async (req, res) => send(res, await crud.createAcademicYear(req), 201));
const updateAcademicYear = asyncHandler(async (req, res) => send(res, await crud.updateAcademicYear(req)));

const listAcademicTerms = asyncHandler(async (req, res) => send(res, await crud.listAcademicTerms(req)));
const createAcademicTerm = asyncHandler(async (req, res) => send(res, await crud.createAcademicTerm(req), 201));
const updateAcademicTerm = asyncHandler(async (req, res) => send(res, await crud.updateAcademicTerm(req)));

const listSections = asyncHandler(async (req, res) => send(res, await crud.listSections(req)));
const createSection = asyncHandler(async (req, res) => send(res, await crud.createSection(req), 201));
const updateSection = asyncHandler(async (req, res) => send(res, await crud.updateSection(req)));

const listEnrollments = asyncHandler(async (req, res) => {
  const db = await hierarchy.getDb();
  const { page, limit, skip } = getPagination(req.query, { maxLimit: 200 });
  const where = crud.scopedWhere(req, {
    ...(req.query.studentId ? { studentId: req.query.studentId } : {}),
    ...(req.query.batchId ? { batchId: req.query.batchId } : {}),
    ...(req.query.programmeId ? { programmeId: req.query.programmeId } : {}),
    ...(req.query.sectionId ? { sectionId: req.query.sectionId } : {}),
    ...(req.query.status ? { status: hierarchy.normalizeUpper(req.query.status) } : {}),
    ...(req.query.isCurrent !== undefined ? { isCurrent: req.query.isCurrent === "true" } : {}),
  });
  const [data, total] = await Promise.all([
    db.enrollment.findMany({ where, orderBy: [{ isCurrent: "desc" }, { createdAt: "desc" }], skip, take: limit }),
    db.enrollment.count({ where }),
  ]);
  return res.status(200).json({ data, pagination: { page, limit, total, pages: Math.ceil(total / limit) } });
});

const getEnrollment = asyncHandler(async (req, res) => {
  const db = await hierarchy.getDb();
  const scope = resolveAcademicScope(req);
  const enrollment = hierarchy.assertFound(
    await db.enrollment.findUnique({ where: { id: req.params.enrollmentId } }),
    "Enrollment"
  );
  if (!scope.isSuperAdmin && !sameId(enrollment.collegeId, scope.collegeId)) {
    throw new ApiError(403, "Cross-college access denied", null, "CROSS_TENANT_ACCESS_DENIED");
  }
  if (scope.isDeptAdmin && !sameId(enrollment.departmentId, scope.departmentId)) {
    throw new ApiError(403, "Cross-department access denied", null, "CROSS_DEPARTMENT_ACCESS_DENIED");
  }
  return send(res, enrollment);
});

const createEnrollment = asyncHandler(async (req, res) => {
  const db = await hierarchy.getDb();
  const scope = resolveAcademicScope(req);
  const student = hierarchy.assertFound(
    await db.student.findUnique({ where: { id: req.body.studentId } }),
    "Student"
  );
  if (!scope.isSuperAdmin && !sameId(student.collegeId, scope.collegeId)) {
    throw new ApiError(403, "Cross-college access denied", null, "CROSS_TENANT_ACCESS_DENIED");
  }
  const created = await enrollmentService.createEnrollment(db, {
    ...req.body,
    collegeId: student.collegeId || scope.collegeId,
    actorId: req.admin?.id || req.superAdmin?.id || null,
    actorType: req.superAdmin ? "SUPER_ADMIN" : "ADMIN",
  });
  await crud.audit("ACADEMIC_ENROLLMENT_CREATED", "ENROLLMENT", created.id, req, null, created);
  return send(res, created, 201);
});

const transitionEnrollment = asyncHandler(async (req, res) => {
  const db = await hierarchy.getDb();
  const scope = resolveAcademicScope(req);
  const existing = hierarchy.assertFound(
    await db.enrollment.findUnique({ where: { id: req.params.enrollmentId } }),
    "Enrollment"
  );
  if (!scope.isSuperAdmin && !sameId(existing.collegeId, scope.collegeId)) {
    throw new ApiError(403, "Cross-college access denied", null, "CROSS_TENANT_ACCESS_DENIED");
  }
  if (scope.isDeptAdmin && !sameId(existing.departmentId, scope.departmentId)) {
    throw new ApiError(403, "Cross-department access denied", null, "CROSS_DEPARTMENT_ACCESS_DENIED");
  }
  const updated = await enrollmentService.transitionEnrollment(db, existing.id, {
    ...req.body,
    actorId: req.admin?.id || req.superAdmin?.id || null,
    actorType: req.superAdmin ? "SUPER_ADMIN" : "ADMIN",
  });
  await crud.audit("ACADEMIC_ENROLLMENT_TRANSITIONED", "ENROLLMENT", updated.id, req, existing, updated);
  return send(res, updated);
});

const promoteEnrollmentTerm = asyncHandler(async (req, res) => {
  const db = await hierarchy.getDb();
  const scope = resolveAcademicScope(req);
  const updated = await academicPromotion.promoteEnrollmentTerm({
    db,
    enrollmentId: req.params.enrollmentId,
    collegeId: scope.isSuperAdmin ? null : scope.collegeId,
    actorId: req.admin?.id || req.superAdmin?.id || null,
    actorType: req.superAdmin ? "SUPER_ADMIN" : "ADMIN",
    reason: req.body.reason || "TERM_PROMOTION",
  });
  return send(res, updated);
});

const graduateEnrollment = asyncHandler(async (req, res) => {
  const db = await hierarchy.getDb();
  const scope = resolveAcademicScope(req);
  const updated = await academicPromotion.graduateEnrollment({
    db,
    enrollmentId: req.params.enrollmentId,
    collegeId: scope.isSuperAdmin ? null : scope.collegeId,
    actorId: req.admin?.id || req.superAdmin?.id || null,
    actorType: req.superAdmin ? "SUPER_ADMIN" : "ADMIN",
    reason: req.body.reason || "GRADUATION",
  });
  return send(res, updated);
});

const listEnrollmentStatusEvents = asyncHandler(async (req, res) => {
  const db = await hierarchy.getDb();
  const { page, limit, skip } = getPagination(req.query, { maxLimit: 200 });
  const where = crud.scopedWhere(req, req.query.enrollmentId ? { enrollmentId: req.query.enrollmentId } : {});
  const [data, total] = await Promise.all([
    db.enrollmentStatusEvent.findMany({ where, orderBy: [{ createdAt: "desc" }], skip, take: limit }),
    db.enrollmentStatusEvent.count({ where }),
  ]);
  return res.status(200).json({ data, pagination: { page, limit, total, pages: Math.ceil(total / limit) } });
});

module.exports = {
  listDegreeTypes,
  createDegreeType,
  updateDegreeType,
  listProgrammes,
  getProgramme,
  createProgramme,
  updateProgramme,
  listCurriculumVersions,
  createCurriculumVersion,
  updateCurriculumVersion,
  listAcademicYears,
  createAcademicYear,
  updateAcademicYear,
  listAcademicTerms,
  createAcademicTerm,
  updateAcademicTerm,
  listSections,
  createSection,
  updateSection,
  listEnrollments,
  getEnrollment,
  createEnrollment,
  transitionEnrollment,
  promoteEnrollmentTerm,
  graduateEnrollment,
  listEnrollmentStatusEvents,
};
