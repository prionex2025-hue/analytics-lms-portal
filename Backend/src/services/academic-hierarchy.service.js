const { ApiError } = require("../utils/http");
const models = require("../models");

const TERM_SYSTEMS = Object.freeze(["ANNUAL", "SEMESTER", "TRIMESTER", "QUARTER", "CUSTOM"]);
const ACADEMIC_LEVELS = Object.freeze(["UG", "PG", "DIPLOMA", "DOCTORAL", "OTHER"]);
const DEPARTMENT_STATUSES = Object.freeze(["ACTIVE", "INACTIVE", "ARCHIVED"]);
const PROGRAMME_STATUSES = Object.freeze(["ACTIVE", "INACTIVE", "ARCHIVED"]);
const COLLEGE_STATUSES = Object.freeze(["ACTIVE", "INACTIVE", "SUSPENDED", "EXPIRED", "ARCHIVED"]);
const ENROLLMENT_STATUSES = Object.freeze([
  "ACTIVE", "ON_BREAK", "DETAINED", "DISCONTINUED", "TRANSFERRED", "GRADUATED", "ALUMNI", "READMITTED",
]);

const normalizeUpper = (value) => (value == null ? null : String(value).trim().toUpperCase());
const sameId = (a, b) => Boolean(a && b && String(a) === String(b));

// The custom dbClient stores values verbatim; controllers/Zod receive ISO date
// strings, so convert date fields to real BSON Dates before persistence.
const toDate = (value, { nullable = true } = {}) => {
  if (value == null || value === "") {
    if (nullable) return null;
    throw new ApiError(422, "A valid date is required");
  }
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) {
    throw new ApiError(422, "Invalid date value");
  }
  return date;
};

const assertFound = (doc, label) => {
  if (!doc) throw new ApiError(404, `${label} not found`);
  return doc;
};

const getDb = async () => (await models.init()).dbClient;

const assertCollege = async (db, collegeId, { requireActive = false } = {}) => {
  if (!collegeId) throw new ApiError(422, "collegeId is required");
  const college = assertFound(await db.college.findUnique({ where: { id: collegeId } }), "College");
  if (requireActive && college.isActive === false) {
    throw new ApiError(403, "College is inactive", null, "COLLEGE_INACTIVE");
  }
  return college;
};

const assertDepartment = async (db, departmentId, collegeId, { requireActive = false } = {}) => {
  if (!departmentId) throw new ApiError(422, "departmentId is required");
  const department = assertFound(await db.department.findUnique({ where: { id: departmentId } }), "Department");
  if (collegeId && !sameId(department.collegeId, collegeId)) {
    throw new ApiError(422, "Department does not belong to the selected college", null, "INVALID_ACADEMIC_RELATIONSHIP");
  }
  if (requireActive && department.isActive === false) {
    throw new ApiError(403, "Department is inactive", null, "DEPARTMENT_INACTIVE");
  }
  return department;
};

const assertDegreeType = async (db, degreeTypeId, { requireActive = false } = {}) => {
  if (!degreeTypeId) throw new ApiError(422, "degreeTypeId is required");
  const degreeType = assertFound(await db.degreeType.findUnique({ where: { id: degreeTypeId } }), "Degree type");
  if (requireActive && degreeType.isActive === false) {
    throw new ApiError(422, "Degree type is inactive");
  }
  return degreeType;
};

const assertProgramme = async (db, programmeId, { collegeId = null, departmentId = null } = {}) => {
  if (!programmeId) throw new ApiError(422, "programmeId is required");
  const programme = assertFound(await db.programme.findUnique({ where: { id: programmeId } }), "Programme");
  if (collegeId && !sameId(programme.collegeId, collegeId)) {
    throw new ApiError(422, "Programme does not belong to the selected college", null, "INVALID_ACADEMIC_RELATIONSHIP");
  }
  if (departmentId && !sameId(programme.departmentId, departmentId)) {
    throw new ApiError(422, "Programme does not belong to the selected department", null, "INVALID_ACADEMIC_RELATIONSHIP");
  }
  return programme;
};

const assertCurriculumVersion = async (db, curriculumVersionId, { programmeId = null, collegeId = null } = {}) => {
  if (!curriculumVersionId) return null;
  const version = assertFound(
    await db.curriculumVersion.findUnique({ where: { id: curriculumVersionId } }),
    "Curriculum version"
  );
  if (collegeId && !sameId(version.collegeId, collegeId)) {
    throw new ApiError(422, "Curriculum version does not belong to the selected college", null, "INVALID_ACADEMIC_RELATIONSHIP");
  }
  if (programmeId && !sameId(version.programmeId, programmeId)) {
    throw new ApiError(422, "Curriculum version does not belong to the selected programme", null, "INVALID_ACADEMIC_RELATIONSHIP");
  }
  return version;
};

const assertBatch = async (db, batchId, { collegeId = null, programmeId = null, departmentId = null } = {}) => {
  if (!batchId) return null;
  const batch = assertFound(await db.batch.findUnique({ where: { id: batchId } }), "Batch");
  if (collegeId && !sameId(batch.collegeId, collegeId)) {
    throw new ApiError(422, "Batch does not belong to the selected college", null, "INVALID_ACADEMIC_RELATIONSHIP");
  }
  if (programmeId && !sameId(batch.programmeId, programmeId)) {
    throw new ApiError(422, "Batch does not belong to the selected programme", null, "INVALID_ACADEMIC_RELATIONSHIP");
  }
  if (departmentId && !sameId(batch.departmentId, departmentId)) {
    throw new ApiError(422, "Batch does not belong to the selected department", null, "INVALID_ACADEMIC_RELATIONSHIP");
  }
  return batch;
};

const assertSection = async (db, sectionId, { collegeId = null, batchId = null, programmeId = null } = {}) => {
  if (!sectionId) return null;
  const section = assertFound(await db.section.findUnique({ where: { id: sectionId } }), "Section");
  if (collegeId && !sameId(section.collegeId, collegeId)) {
    throw new ApiError(422, "Section does not belong to the selected college", null, "INVALID_ACADEMIC_RELATIONSHIP");
  }
  if (batchId && !sameId(section.batchId, batchId)) {
    throw new ApiError(422, "Section does not belong to the selected batch", null, "INVALID_ACADEMIC_RELATIONSHIP");
  }
  if (programmeId && !sameId(section.programmeId, programmeId)) {
    throw new ApiError(422, "Section does not belong to the selected programme", null, "INVALID_ACADEMIC_RELATIONSHIP");
  }
  return section;
};

const validateAcademicChain = async (db, input = {}) => {
  const college = await assertCollege(db, input.collegeId);
  const department = await assertDepartment(db, input.departmentId, college.id);
  const degreeType = input.degreeTypeId ? await assertDegreeType(db, input.degreeTypeId) : null;
  const programme = input.programmeId
    ? await assertProgramme(db, input.programmeId, { collegeId: college.id, departmentId: department.id })
    : null;
  const curriculumVersion = await assertCurriculumVersion(db, input.curriculumVersionId, {
    programmeId: programme?.id || null,
    collegeId: college.id,
  });
  const batch = await assertBatch(db, input.batchId, {
    collegeId: college.id,
    programmeId: programme?.id || null,
    departmentId: department.id,
  });
  const section = await assertSection(db, input.sectionId, {
    collegeId: college.id,
    batchId: batch?.id || null,
    programmeId: programme?.id || null,
  });
  return { college, department, degreeType, programme, curriculumVersion, batch, section };
};

const computeExpectedGraduationDate = (admissionDate, durationMonths) => {
  if (!admissionDate) return null;
  const start = new Date(admissionDate);
  if (Number.isNaN(start.getTime())) return null;
  const end = new Date(start);
  end.setMonth(end.getMonth() + Number(durationMonths || 0));
  return end;
};

const checkCapacity = (currentCount, capacity, label) => {
  if (capacity == null || capacity <= 0) return;
  if (Number(currentCount) >= Number(capacity)) {
    throw new ApiError(409, `${label} capacity has been reached`, null, "CAPACITY_EXCEEDED");
  }
};

const assertUniqueCode = async (model, where, message, excludeId = null) => {
  const existing = await model.findFirst({
    where: { ...where, ...(excludeId ? { id: { not: excludeId } } : {}) },
    select: { id: true },
  });
  if (existing) throw new ApiError(409, message, null, "DUPLICATE_CODE");
};

module.exports = {
  TERM_SYSTEMS,
  ACADEMIC_LEVELS,
  DEPARTMENT_STATUSES,
  PROGRAMME_STATUSES,
  COLLEGE_STATUSES,
  ENROLLMENT_STATUSES,
  normalizeUpper,
  sameId,
  toDate,
  assertFound,
  getDb,
  assertCollege,
  assertDepartment,
  assertDegreeType,
  assertProgramme,
  assertCurriculumVersion,
  assertBatch,
  assertSection,
  validateAcademicChain,
  computeExpectedGraduationDate,
  checkCapacity,
  assertUniqueCode,
};
