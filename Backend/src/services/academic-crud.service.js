const { ApiError } = require("../utils/http");
const { getPagination } = require("../utils/pagination");
const { createAuditLog } = require("./audit.service");
const hierarchy = require("./academic-hierarchy.service");
const { resolveAcademicScope, sameId } = require("../utils/academic-scope");
const { invalidatePrincipalAuthCache } = require("./auth-revocation.service");

const audit = async (action, targetType, targetId, req, beforeState = null, afterState = null) => {
  let collegeId = req.body?.collegeId || req.params?.collegeId || req.query?.collegeId || null;
  if (!collegeId && beforeState?.collegeId) collegeId = beforeState.collegeId;
  if (!collegeId && afterState?.collegeId) collegeId = afterState.collegeId;
  if (!collegeId) {
    try {
      collegeId = resolveAcademicScope(req).collegeId;
    } catch (_error) {
      collegeId = null;
    }
  }
  await createAuditLog({
    action,
    targetType,
    targetId,
    collegeId,
    adminId: req.admin?.id || null,
    superAdminId: req.superAdmin?.id || null,
    beforeState,
    afterState,
  });
};

const buildPagination = (req) => {
  const { page, limit, skip } = getPagination(req.query, { maxLimit: 200 });
  return { page, limit, skip };
};

const scopedWhere = (req, extra = {}) => {
  const where = { ...extra };
  if (req.superAdmin) {
    if (req.query?.collegeId) where.collegeId = req.query.collegeId;
    return where;
  }
  const { collegeId, departmentId, isDeptAdmin } = resolveAcademicScope(req);
  where.collegeId = collegeId;
  if (isDeptAdmin && departmentId) where.departmentId = departmentId;
  return where;
};

// ---- Degree types (platform catalog) ----
const listDegreeTypes = async (req) => {
  const db = await hierarchy.getDb();
  const { page, limit, skip } = buildPagination(req);
  const search = String(req.query.search || "").trim();
  const where = {
    ...(search ? { OR: [{ name: { contains: search, mode: "insensitive" } }, { code: { contains: search, mode: "insensitive" } }] } : {}),
    ...(req.query.level ? { level: hierarchy.normalizeUpper(req.query.level) } : {}),
  };
  const [data, total] = await Promise.all([
    db.degreeType.findMany({ where, orderBy: [{ code: "asc" }], skip, take: limit }),
    db.degreeType.count({ where }),
  ]);
  return { data, pagination: { page, limit, total, pages: Math.ceil(total / limit) } };
};

const createDegreeType = async (req) => {
  const db = await hierarchy.getDb();
  const body = req.body;
  const code = hierarchy.normalizeUpper(body.code);
  await hierarchy.assertUniqueCode(db.degreeType, { code }, "Degree type code already exists");
  const created = await db.degreeType.create({
    data: {
      name: body.name,
      code,
      level: hierarchy.normalizeUpper(body.level || "UG"),
      defaultDurationMonths: Number(body.defaultDurationMonths ?? 48),
      defaultTermSystem: hierarchy.normalizeUpper(body.defaultTermSystem || "SEMESTER"),
      defaultTotalTerms: Number(body.defaultTotalTerms ?? 8),
      isSystem: false,
      isActive: body.isActive !== false,
    },
  });
  await audit("SUPER_ADMIN_CREATE_DEGREE_TYPE", "DEGREE_TYPE", created.id, req, null, created);
  return created;
};

const updateDegreeType = async (req) => {
  const db = await hierarchy.getDb();
  const existing = hierarchy.assertFound(await db.degreeType.findUnique({ where: { id: req.params.degreeTypeId } }), "Degree type");
  const body = req.body;
  const update = {};
  for (const key of ["name", "level", "defaultDurationMonths", "defaultTermSystem", "defaultTotalTerms", "isActive"]) {
    if (body[key] !== undefined) update[key] = body[key];
  }
  if (body.code !== undefined) {
    update.code = hierarchy.normalizeUpper(body.code);
    await hierarchy.assertUniqueCode(db.degreeType, { code: update.code }, "Degree type code already exists", existing.id);
  }
  if (update.level !== undefined) update.level = hierarchy.normalizeUpper(update.level);
  if (update.defaultTermSystem !== undefined) update.defaultTermSystem = hierarchy.normalizeUpper(update.defaultTermSystem);
  const updated = await db.degreeType.update({ where: { id: existing.id }, data: update });
  await audit("SUPER_ADMIN_UPDATE_DEGREE_TYPE", "DEGREE_TYPE", updated.id, req, existing, updated);
  return updated;
};

// ---- Programmes ----
const listProgrammes = async (req) => {
  const db = await hierarchy.getDb();
  const { page, limit, skip } = buildPagination(req);
  const where = scopedWhere(req, {
    ...(req.query.departmentId ? { departmentId: req.query.departmentId } : {}),
    ...(req.query.degreeTypeId ? { degreeTypeId: req.query.degreeTypeId } : {}),
    ...(req.query.status ? { status: hierarchy.normalizeUpper(req.query.status) } : {}),
    ...(req.query.search ? { OR: [{ name: { contains: req.query.search, mode: "insensitive" } }, { code: { contains: req.query.search, mode: "insensitive" } }] } : {}),
  });
  const [data, total] = await Promise.all([
    db.programme.findMany({ where, orderBy: [{ code: "asc" }], skip, take: limit, include: { department: true, degreeType: true } }),
    db.programme.count({ where }),
  ]);
  return { data, pagination: { page, limit, total, pages: Math.ceil(total / limit) } };
};

const getProgramme = async (req) => {
  const db = await hierarchy.getDb();
  const scope = resolveAcademicScope(req);
  const programme = hierarchy.assertFound(await db.programme.findUnique({ where: { id: req.params.programmeId } }), "Programme");
  if (!scope.isSuperAdmin && !sameId(programme.collegeId, scope.collegeId)) {
    throw new ApiError(403, "Cross-college access denied", null, "CROSS_TENANT_ACCESS_DENIED");
  }
  if (scope.isDeptAdmin && !sameId(programme.departmentId, scope.departmentId)) {
    throw new ApiError(403, "Cross-department access denied", null, "CROSS_DEPARTMENT_ACCESS_DENIED");
  }
  return programme;
};

const createProgramme = async (req) => {
  const db = await hierarchy.getDb();
  const scope = resolveAcademicScope(req);
  const body = req.body;
  const collegeId = scope.collegeId;
  const departmentId = body.departmentId || scope.departmentId;
  await hierarchy.assertCollege(db, collegeId);
  await hierarchy.assertDepartment(db, departmentId, collegeId);
  const degreeType = await hierarchy.assertDegreeType(db, body.degreeTypeId, { requireActive: true });
  const code = hierarchy.normalizeUpper(body.code);
  await hierarchy.assertUniqueCode(db.programme, { collegeId, code }, "Programme code already exists in this college");

  const durationMonths = Number(body.durationMonths ?? degreeType.defaultDurationMonths);
  const totalTerms = Number(body.totalTerms ?? degreeType.defaultTotalTerms);
  const termSystem = hierarchy.normalizeUpper(body.termSystem || degreeType.defaultTermSystem || "SEMESTER");
  if (!Number.isInteger(durationMonths) || durationMonths < 1 || durationMonths > 144) {
    throw new ApiError(422, "durationMonths must be between 1 and 144");
  }
  if (!Number.isInteger(totalTerms) || totalTerms < 1 || totalTerms > 24) {
    throw new ApiError(422, "totalTerms must be between 1 and 24");
  }
  if (!hierarchy.TERM_SYSTEMS.includes(termSystem)) {
    throw new ApiError(422, "Invalid termSystem");
  }

  const created = await db.programme.create({
    data: {
      collegeId,
      departmentId,
      degreeTypeId: degreeType.id,
      name: body.name,
      code,
      specialization: body.specialization || null,
      academicLevel: hierarchy.normalizeUpper(body.academicLevel || degreeType.level || "UG"),
      durationMonths,
      termSystem,
      totalTerms,
      intakeCapacity: body.intakeCapacity == null ? null : Number(body.intakeCapacity),
      lateralEntryAllowed: Boolean(body.lateralEntryAllowed),
      status: hierarchy.normalizeUpper(body.status || "ACTIVE"),
      admissionOpen: body.admissionOpen !== false,
    },
  });
  await audit("ACADEMIC_PROGRAMME_CREATED", "PROGRAMME", created.id, req, null, created);
  return created;
};

const updateProgramme = async (req) => {
  const db = await hierarchy.getDb();
  const existing = await getProgramme(req);
  const body = req.body;
  const update = {};
  for (const key of ["name", "specialization", "academicLevel", "durationMonths", "termSystem", "totalTerms", "intakeCapacity", "lateralEntryAllowed", "status", "admissionOpen"]) {
    if (body[key] !== undefined) update[key] = body[key];
  }
  if (body.code !== undefined) {
    update.code = hierarchy.normalizeUpper(body.code);
    await hierarchy.assertUniqueCode(db.programme, { collegeId: existing.collegeId, code: update.code }, "Programme code already exists in this college", existing.id);
  }
  if (body.departmentId !== undefined) {
    await hierarchy.assertDepartment(db, body.departmentId, existing.collegeId);
    update.departmentId = body.departmentId;
  }
  if (body.degreeTypeId !== undefined) {
    await hierarchy.assertDegreeType(db, body.degreeTypeId);
    update.degreeTypeId = body.degreeTypeId;
  }
  if (update.academicLevel !== undefined) update.academicLevel = hierarchy.normalizeUpper(update.academicLevel);
  if (update.termSystem !== undefined) update.termSystem = hierarchy.normalizeUpper(update.termSystem);
  if (update.status !== undefined) update.status = hierarchy.normalizeUpper(update.status);
  const updated = await db.programme.update({ where: { id: existing.id }, data: update });
  await audit("ACADEMIC_PROGRAMME_UPDATED", "PROGRAMME", updated.id, req, existing, updated);
  return updated;
};

// ---- Curriculum versions ----
const listCurriculumVersions = async (req) => {
  const db = await hierarchy.getDb();
  const { page, limit, skip } = buildPagination(req);
  const where = scopedWhere(req, {
    ...(req.query.programmeId ? { programmeId: req.query.programmeId } : {}),
    ...(req.query.status ? { status: hierarchy.normalizeUpper(req.query.status) } : {}),
  });
  const [data, total] = await Promise.all([
    db.curriculumVersion.findMany({ where, orderBy: [{ createdAt: "desc" }], skip, take: limit, include: { programme: true } }),
    db.curriculumVersion.count({ where }),
  ]);
  return { data, pagination: { page, limit, total, pages: Math.ceil(total / limit) } };
};

const createCurriculumVersion = async (req) => {
  const db = await hierarchy.getDb();
  const scope = resolveAcademicScope(req);
  const body = req.body;
  const programme = await hierarchy.assertProgramme(db, body.programmeId, { collegeId: scope.collegeId });
  const code = hierarchy.normalizeUpper(body.code);
  await hierarchy.assertUniqueCode(db.curriculumVersion, { programmeId: programme.id, code }, "Curriculum version code already exists for this programme");
  const created = await db.curriculumVersion.create({
    data: {
      collegeId: scope.collegeId,
      programmeId: programme.id,
      name: body.name,
      code,
      regulationYear: body.regulationYear == null ? null : Number(body.regulationYear),
      totalTerms: body.totalTerms == null ? programme.totalTerms : Number(body.totalTerms),
      durationMonths: body.durationMonths == null ? programme.durationMonths : Number(body.durationMonths),
      status: hierarchy.normalizeUpper(body.status || "ACTIVE"),
      effectiveFrom: hierarchy.toDate(body.effectiveFrom),
      effectiveTo: hierarchy.toDate(body.effectiveTo),
    },
  });
  await audit("ACADEMIC_CURRICULUM_VERSION_CREATED", "CURRICULUM_VERSION", created.id, req, null, created);
  return created;
};

const updateCurriculumVersion = async (req) => {
  const db = await hierarchy.getDb();
  const scope = resolveAcademicScope(req);
  const existing = hierarchy.assertFound(await db.curriculumVersion.findUnique({ where: { id: req.params.curriculumVersionId } }), "Curriculum version");
  if (!scope.isSuperAdmin && !sameId(existing.collegeId, scope.collegeId)) {
    throw new ApiError(403, "Cross-college access denied", null, "CROSS_TENANT_ACCESS_DENIED");
  }
  const update = {};
  for (const key of ["name", "code", "regulationYear", "totalTerms", "durationMonths", "status", "effectiveFrom", "effectiveTo"]) {
    if (req.body[key] !== undefined) update[key] = req.body[key];
  }
  if (update.code) update.code = hierarchy.normalizeUpper(update.code);
  if (update.status) update.status = hierarchy.normalizeUpper(update.status);
  if (update.effectiveFrom !== undefined) update.effectiveFrom = hierarchy.toDate(update.effectiveFrom);
  if (update.effectiveTo !== undefined) update.effectiveTo = hierarchy.toDate(update.effectiveTo);
  const updated = await db.curriculumVersion.update({ where: { id: existing.id }, data: update });
  await audit("ACADEMIC_CURRICULUM_VERSION_UPDATED", "CURRICULUM_VERSION", updated.id, req, existing, updated);
  return updated;
};

// ---- Academic years / terms ----
const listAcademicYears = async (req) => {
  const db = await hierarchy.getDb();
  const { page, limit, skip } = buildPagination(req);
  const where = scopedWhere(req, req.query.status ? { status: hierarchy.normalizeUpper(req.query.status) } : {});
  const [data, total] = await Promise.all([
    db.academicYear.findMany({ where, orderBy: [{ startDate: "desc" }, { name: "desc" }], skip, take: limit }),
    db.academicYear.count({ where }),
  ]);
  return { data, pagination: { page, limit, total, pages: Math.ceil(total / limit) } };
};

const createAcademicYear = async (req) => {
  const db = await hierarchy.getDb();
  const scope = resolveAcademicScope(req);
  await hierarchy.assertCollege(db, scope.collegeId);
  const name = String(req.body.name || "").trim();
  await hierarchy.assertUniqueCode(db.academicYear, { collegeId: scope.collegeId, name }, "Academic year already exists");
  const created = await db.academicYear.create({
    data: {
      collegeId: scope.collegeId,
      name,
      startDate: hierarchy.toDate(req.body.startDate),
      endDate: hierarchy.toDate(req.body.endDate),
      isCurrent: Boolean(req.body.isCurrent),
      status: hierarchy.normalizeUpper(req.body.status || "ACTIVE"),
    },
  });
  if (created.isCurrent) {
    await db.academicYear.updateMany({ where: { collegeId: scope.collegeId, id: { not: created.id }, isCurrent: true }, data: { isCurrent: false } });
  }
  await audit("ACADEMIC_YEAR_CREATED", "ACADEMIC_YEAR", created.id, req, null, created);
  return created;
};

const updateAcademicYear = async (req) => {
  const db = await hierarchy.getDb();
  const scope = resolveAcademicScope(req);
  const existing = hierarchy.assertFound(await db.academicYear.findUnique({ where: { id: req.params.academicYearId } }), "Academic year");
  if (!scope.isSuperAdmin && !sameId(existing.collegeId, scope.collegeId)) {
    throw new ApiError(403, "Cross-college access denied", null, "CROSS_TENANT_ACCESS_DENIED");
  }
  const update = {};
  for (const key of ["name", "startDate", "endDate", "isCurrent", "status"]) {
    if (req.body[key] !== undefined) update[key] = req.body[key];
  }
  if (update.status) update.status = hierarchy.normalizeUpper(update.status);
  if (update.startDate !== undefined) update.startDate = hierarchy.toDate(update.startDate);
  if (update.endDate !== undefined) update.endDate = hierarchy.toDate(update.endDate);
  const updated = await db.academicYear.update({ where: { id: existing.id }, data: update });
  if (updated.isCurrent) {
    await db.academicYear.updateMany({ where: { collegeId: updated.collegeId, id: { not: updated.id }, isCurrent: true }, data: { isCurrent: false } });
  }
  await audit("ACADEMIC_YEAR_UPDATED", "ACADEMIC_YEAR", updated.id, req, existing, updated);
  return updated;
};

const listAcademicTerms = async (req) => {
  const db = await hierarchy.getDb();
  const { page, limit, skip } = buildPagination(req);
  const where = scopedWhere(req, {
    ...(req.query.academicYearId ? { academicYearId: req.query.academicYearId } : {}),
    ...(req.query.programmeId ? { OR: [{ programmeId: req.query.programmeId }, { programmeId: null }] } : {}),
  });
  const [data, total] = await Promise.all([
    db.academicTerm.findMany({ where, orderBy: [{ termNumber: "asc" }], skip, take: limit, include: { academicYear: true } }),
    db.academicTerm.count({ where }),
  ]);
  return { data, pagination: { page, limit, total, pages: Math.ceil(total / limit) } };
};

const createAcademicTerm = async (req) => {
  const db = await hierarchy.getDb();
  const scope = resolveAcademicScope(req);
  const body = req.body;
  const academicYear = hierarchy.assertFound(await db.academicYear.findUnique({ where: { id: body.academicYearId } }), "Academic year");
  if (!sameId(academicYear.collegeId, scope.collegeId)) {
    throw new ApiError(422, "Academic year does not belong to the selected college", null, "INVALID_ACADEMIC_RELATIONSHIP");
  }
  if (body.programmeId) {
    await hierarchy.assertProgramme(db, body.programmeId, { collegeId: scope.collegeId });
  }
  const created = await db.academicTerm.create({
    data: {
      collegeId: scope.collegeId,
      academicYearId: academicYear.id,
      programmeId: body.programmeId || null,
      name: body.name,
      termNumber: Number(body.termNumber),
      startDate: hierarchy.toDate(body.startDate),
      endDate: hierarchy.toDate(body.endDate),
      examStartDate: hierarchy.toDate(body.examStartDate),
      examEndDate: hierarchy.toDate(body.examEndDate),
      status: hierarchy.normalizeUpper(body.status || "PLANNED"),
    },
  });
  await audit("ACADEMIC_TERM_CREATED", "ACADEMIC_TERM", created.id, req, null, created);
  return created;
};

const updateAcademicTerm = async (req) => {
  const db = await hierarchy.getDb();
  const scope = resolveAcademicScope(req);
  const existing = hierarchy.assertFound(await db.academicTerm.findUnique({ where: { id: req.params.academicTermId } }), "Academic term");
  if (!scope.isSuperAdmin && !sameId(existing.collegeId, scope.collegeId)) {
    throw new ApiError(403, "Cross-college access denied", null, "CROSS_TENANT_ACCESS_DENIED");
  }
  const update = {};
  for (const key of ["name", "termNumber", "startDate", "endDate", "examStartDate", "examEndDate", "status"]) {
    if (req.body[key] !== undefined) update[key] = req.body[key];
  }
  if (update.status) update.status = hierarchy.normalizeUpper(update.status);
  for (const key of ["startDate", "endDate", "examStartDate", "examEndDate"]) {
    if (update[key] !== undefined) update[key] = hierarchy.toDate(update[key]);
  }
  const updated = await db.academicTerm.update({ where: { id: existing.id }, data: update });
  await audit("ACADEMIC_TERM_UPDATED", "ACADEMIC_TERM", updated.id, req, existing, updated);
  return updated;
};

// ---- Sections ----
const listSections = async (req) => {
  const db = await hierarchy.getDb();
  const { page, limit, skip } = buildPagination(req);
  const where = scopedWhere(req, {
    ...(req.query.batchId ? { batchId: req.query.batchId } : {}),
    ...(req.query.programmeId ? { programmeId: req.query.programmeId } : {}),
  });
  const [data, total] = await Promise.all([
    db.section.findMany({ where, orderBy: [{ name: "asc" }], skip, take: limit, include: { batch: true, programme: true } }),
    db.section.count({ where }),
  ]);
  return { data, pagination: { page, limit, total, pages: Math.ceil(total / limit) } };
};

const createSection = async (req) => {
  const db = await hierarchy.getDb();
  const scope = resolveAcademicScope(req);
  const body = req.body;
  const chain = await hierarchy.validateAcademicChain(db, { ...body, collegeId: scope.collegeId });
  if (!chain.batch || !chain.programme) {
    throw new ApiError(422, "programmeId and batchId are required for a section");
  }
  const name = String(body.name || "").trim().toUpperCase();
  await hierarchy.assertUniqueCode(db.section, { batchId: chain.batch.id, name }, "Section already exists for this batch");
  const created = await db.section.create({
    data: {
      collegeId: scope.collegeId,
      departmentId: chain.department.id,
      programmeId: chain.programme.id,
      batchId: chain.batch.id,
      name,
      capacity: body.capacity == null ? null : Number(body.capacity),
      status: hierarchy.normalizeUpper(body.status || "ACTIVE"),
    },
  });
  await audit("ACADEMIC_SECTION_CREATED", "SECTION", created.id, req, null, created);
  return created;
};

const updateSection = async (req) => {
  const db = await hierarchy.getDb();
  const scope = resolveAcademicScope(req);
  const existing = hierarchy.assertFound(await db.section.findUnique({ where: { id: req.params.sectionId } }), "Section");
  if (!scope.isSuperAdmin && !sameId(existing.collegeId, scope.collegeId)) {
    throw new ApiError(403, "Cross-college access denied", null, "CROSS_TENANT_ACCESS_DENIED");
  }
  const update = {};
  for (const key of ["name", "capacity", "status"]) {
    if (req.body[key] !== undefined) update[key] = req.body[key];
  }
  if (update.name) update.name = String(update.name).trim().toUpperCase();
  if (update.status) update.status = hierarchy.normalizeUpper(update.status);
  const updated = await db.section.update({ where: { id: existing.id }, data: update });
  await audit("ACADEMIC_SECTION_UPDATED", "SECTION", updated.id, req, existing, updated);
  return updated;
};

module.exports = {
  audit,
  buildPagination,
  scopedWhere,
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
};
