/**
 * Single authoritative audience resolution for assessment creation, publish
 * previews, lists and reports.
 *
 * Assessment audiences are DYNAMICALLY resolved from persisted assignment
 * criteria (colleges, departments, batches, years and academic targeting)
 * against current ACTIVE student records. There is no frozen student-id
 * snapshot: a student who joins, transfers or becomes inactive is reflected
 * consistently in student visibility, previews and report participation.
 */

const { isStudentAssignedToTest, getStudentBatchIds } = require("./student-test-assignment.service");
const { isCurrentStudent } = require("./student-lifecycle.service");

const normalizeIdList = (values = []) =>
  [...new Set((Array.isArray(values) ? values : []).filter(Boolean).map((value) => String(value)))];

const normalizeYears = (values = []) =>
  [...new Set((Array.isArray(values) ? values : [])
    .map((value) => Number(value))
    .filter((value) => Number.isInteger(value) && value >= 1 && value <= 24))];

const normalizeAudienceCriteria = (input = {}) => {
  const assignmentMethod = String(input.assignmentMethod || "department_wise").trim().toLowerCase();
  return {
    assignmentMethod: ["everyone", "department_wise", "batch_wise"].includes(assignmentMethod)
      ? assignmentMethod
      : "department_wise",
    collegeIds: normalizeIdList(input.collegeIds),
    departmentIds: normalizeIdList(input.departmentIds ?? (input.departmentId ? [input.departmentId] : [])),
    batchIds: normalizeIdList(input.batchIds ?? (input.batchId ? [input.batchId] : [])),
    years: normalizeYears(input.years),
    programmeId: input.programmeId || null,
    curriculumVersionId: input.curriculumVersionId || null,
    sectionIds: normalizeIdList(input.sectionIds),
    academicTargeting: input.academicTargeting || null,
    scopeDepartmentId: input.scopeDepartmentId || null,
  };
};

/**
 * Pure predicate — identical to the one used by student test visibility and
 * admin report participation counts.
 */
const isStudentInTestAudience = ({ student, criteria: rawCriteria }) => {
  if (!student || !isCurrentStudent(student)) return false;
  const criteria = normalizeAudienceCriteria(rawCriteria);
  const studentCollegeId = String(student.collegeId || "");
  if (!studentCollegeId) return false;
  if (criteria.collegeIds.length > 0 && !criteria.collegeIds.includes(studentCollegeId)) return false;
  if (criteria.scopeDepartmentId && String(student.departmentId || "") !== String(criteria.scopeDepartmentId)) {
    return false;
  }

  const studentBatchIds = getStudentBatchIds(student);
  const hasBatchAssignment = criteria.batchIds.length > 0
    && studentBatchIds.some((batchId) => criteria.batchIds.includes(batchId));

  const test = {
    id: "__audience_preview__",
    collegeId: studentCollegeId,
    assignmentMethod: criteria.assignmentMethod,
    departmentId: criteria.assignmentMethod === "department_wise" ? criteria.departmentIds[0] || null : null,
    assignedTo: criteria.departmentIds,
    batchId: criteria.batchIds[0] || null,
    batchAssignments: criteria.batchIds.map((batchId) => ({ batchId })),
    years: criteria.years,
    programmeId: criteria.programmeId,
    curriculumVersionId: criteria.curriculumVersionId,
    sectionIds: criteria.sectionIds.length > 0 ? criteria.sectionIds : null,
    academicTargeting: criteria.academicTargeting,
  };

  return isStudentAssignedToTest({ test, student, hasBatchAssignment });
};

const describeTestAudience = (rawCriteria) => {
  const criteria = normalizeAudienceCriteria(rawCriteria);
  const yearPart = criteria.years.length > 0
    ? `Year ${criteria.years.join(", ")}`
    : "All years";
  if (criteria.assignmentMethod === "everyone") return `Everyone · ${yearPart}`;
  if (criteria.assignmentMethod === "batch_wise") {
    return criteria.batchIds.length > 0
      ? `${criteria.batchIds.length} batch${criteria.batchIds.length === 1 ? "" : "es"} · ${yearPart}`
      : `No batches selected · ${yearPart}`;
  }
  return criteria.departmentIds.length > 0
    ? `${criteria.departmentIds.length} department${criteria.departmentIds.length === 1 ? "" : "s"} · ${yearPart}`
    : "Department not selected";
};

/**
 * Resolves the exact eligible audience from the database, deduplicating students
 * and excluding inactive / passout / cross-college records.
 */
const resolveTestAudience = async ({ db, criteria: rawCriteria }) => {
  const criteria = normalizeAudienceCriteria(rawCriteria);
  if (criteria.collegeIds.length === 0) {
    return {
      criteria,
      audienceSummary: describeTestAudience(criteria),
      eligibleStudentIds: [],
      eligibleStudentsCount: 0,
    };
  }

  const studentWhere = {
    collegeId: { in: criteria.collegeIds },
    studentStatus: "ACTIVE",
    isActive: true,
  };
  if (criteria.scopeDepartmentId) {
    studentWhere.departmentId = String(criteria.scopeDepartmentId);
  }

  const candidates = await db.student.findMany({
    where: studentWhere,
    select: {
      id: true,
      collegeId: true,
      departmentId: true,
      batchId: true,
      batchIds: true,
      year: true,
      studentStatus: true,
      isActive: true,
      primaryEnrollment: true,
      currentEnrollment: true,
      programmeId: true,
      curriculumVersionId: true,
      sectionId: true,
      currentTermNumber: true,
    },
  });

  const eligibleStudentIds = [];
  const seen = new Set();
  for (const student of Array.isArray(candidates) ? candidates : []) {
    if (!student?.id || seen.has(String(student.id))) continue;
    seen.add(String(student.id));
    if (isStudentInTestAudience({ student, criteria })) {
      eligibleStudentIds.push(String(student.id));
    }
  }

  return {
    criteria,
    audienceSummary: describeTestAudience(criteria),
    eligibleStudentIds,
    eligibleStudentsCount: eligibleStudentIds.length,
  };
};

module.exports = {
  normalizeAudienceCriteria,
  isStudentInTestAudience,
  describeTestAudience,
  resolveTestAudience,
};
