const { ApiError } = require("../utils/http");
const hierarchy = require("./academic-hierarchy.service");
const enrollmentService = require("./enrollment.service");
const { createAuditLog } = require("./audit.service");

/**
 * Manual/admin-driven term promotion for a single current enrollment.
 * Date arrival alone never advances a student; an authorized administrator must
 * invoke this transition, which is recorded as an immutable status event.
 */
const promoteEnrollmentTerm = async ({ db, enrollmentId, collegeId, actorId, actorType = "ADMIN", reason = "TERM_PROMOTION" }) => {
  const enrollment = hierarchy.assertFound(
    await db.enrollment.findUnique({ where: { id: enrollmentId } }),
    "Enrollment"
  );
  if (collegeId && !hierarchy.sameId(enrollment.collegeId, collegeId)) {
    throw new ApiError(403, "Cross-college access denied", null, "CROSS_TENANT_ACCESS_DENIED");
  }
  if (!enrollment.isCurrent || ["DISCONTINUED", "TRANSFERRED", "ALUMNI", "GRADUATED"].includes(enrollment.status)) {
    throw new ApiError(409, "Enrollment is not eligible for term promotion", null, "INVALID_ENROLLMENT_STATE");
  }
  const programme = enrollment.programmeId
    ? await db.programme.findUnique({ where: { id: enrollment.programmeId } })
    : null;
  const totalTerms = Number(programme?.totalTerms || 8);
  if (Number(enrollment.currentTermNumber) >= totalTerms) {
    throw new ApiError(409, "Student is already in the final term; graduate explicitly instead", null, "FINAL_TERM_REACHED");
  }
  const updated = await enrollmentService.transitionEnrollment(db, enrollment.id, {
    toTermNumber: Number(enrollment.currentTermNumber) + 1,
    reason,
    actorId,
    actorType,
  });
  await createAuditLog({
    action: "ACADEMIC_ENROLLMENT_TERM_PROMOTION",
    targetType: "ENROLLMENT",
    targetId: updated.id,
    collegeId: updated.collegeId,
    adminId: actorType === "ADMIN" ? actorId : null,
    beforeState: enrollment,
    afterState: updated,
  });
  return updated;
};

/**
 * Graduate a current enrollment into its terminal ALUMNI state without
 * deleting historical exams, submissions, results or status events.
 */
const graduateEnrollment = async ({ db, enrollmentId, collegeId, actorId, actorType = "ADMIN", reason = "GRADUATION" }) => {
  const enrollment = hierarchy.assertFound(
    await db.enrollment.findUnique({ where: { id: enrollmentId } }),
    "Enrollment"
  );
  if (collegeId && !hierarchy.sameId(enrollment.collegeId, collegeId)) {
    throw new ApiError(403, "Cross-college access denied", null, "CROSS_TENANT_ACCESS_DENIED");
  }
  if (!enrollment.isCurrent || ["ALUMNI", "GRADUATED", "DISCONTINUED", "TRANSFERRED"].includes(enrollment.status)) {
    throw new ApiError(409, "Enrollment is not eligible for graduation", null, "INVALID_ENROLLMENT_STATE");
  }
  const updated = await enrollmentService.transitionEnrollment(db, enrollment.id, {
    toStatus: "ALUMNI",
    actualGraduationDate: new Date(),
    reason,
    actorId,
    actorType,
  });
  await createAuditLog({
    action: "ACADEMIC_ENROLLMENT_GRADUATED",
    targetType: "ENROLLMENT",
    targetId: updated.id,
    collegeId: updated.collegeId,
    adminId: actorType === "ADMIN" ? actorId : null,
    beforeState: enrollment,
    afterState: updated,
  });
  return updated;
};

module.exports = {
  promoteEnrollmentTerm,
  graduateEnrollment,
};
