const { ApiError } = require("../utils/http");
const hierarchy = require("./academic-hierarchy.service");
const { invalidatePrincipalAuthCache } = require("./auth-revocation.service");

const ENROLLMENT_STATUSES = hierarchy.ENROLLMENT_STATUSES;

const normalizeStatus = (status) => {
  const value = hierarchy.normalizeUpper(status || "ACTIVE");
  if (!ENROLLMENT_STATUSES.includes(value)) {
    throw new ApiError(422, "Invalid enrollment status");
  }
  return value;
};

const toLegacyYear = (termNumber, programme) => {
  if (!programme) return null;
  const totalTerms = Number(programme.totalTerms || 8);
  const termSystem = String(programme.termSystem || "SEMESTER").toUpperCase();
  const termsPerYear = termSystem === "ANNUAL" ? 1 : termSystem === "TRIMESTER" ? 3 : termSystem === "QUARTER" ? 4 : 2;
  if (termSystem === "ANNUAL") {
    return Math.min(4, Math.max(1, Math.ceil(Number(termNumber || 1) / termsPerYear)));
  }
  const derivedYears = Math.ceil(totalTerms / termsPerYear);
  const year = Math.ceil(Number(termNumber || 1) / termsPerYear);
  return Math.min(Math.max(year, 1), Math.max(derivedYears, 1));
};

const syncStudentLegacyPlacement = async (db, enrollment, student = null) => {
  const record = student || (await db.student.findUnique({ where: { id: enrollment.studentId } }));
  if (!record) return null;
  const programme = enrollment.programmeId
    ? await db.programme.findUnique({ where: { id: enrollment.programmeId } })
    : null;
  const batchIds = [...new Set([
    ...(Array.isArray(record.batchIds) ? record.batchIds.map(String) : []),
    ...(record.batchId ? [String(record.batchId)] : []),
    ...(enrollment.batchId ? [String(enrollment.batchId)] : []),
  ])];
  const legacyYear = toLegacyYear(enrollment.currentTermNumber, programme);
  const expectedPassoutYear = enrollment.expectedGraduationDate
    ? new Date(enrollment.expectedGraduationDate).getFullYear()
    : record.expectedPassoutYear || null;
  const isPassout = ["GRADUATED", "ALUMNI"].includes(enrollment.status);

  const updated = await db.student.update({
    where: { id: record.id },
    data: {
      primaryEnrollmentId: enrollment.id,
      departmentId: enrollment.departmentId,
      batchId: enrollment.batchId || null,
      batchIds,
      ...(legacyYear != null ? { year: legacyYear } : {}),
      ...(expectedPassoutYear != null ? { expectedPassoutYear } : {}),
      studentStatus: isPassout ? "PASSOUT" : "ACTIVE",
      isActive: !["DISCONTINUED", "TRANSFERRED"].includes(enrollment.status),
    },
  });
  await invalidatePrincipalAuthCache("student", record.id);
  return updated;
};

const recordStatusEvent = async (db, enrollment, { fromStatus, fromTermNumber, reason, actorId, actorType, toStatus, toTermNumber }) =>
  db.enrollmentStatusEvent.create({
    data: {
      collegeId: enrollment.collegeId,
      enrollmentId: enrollment.id,
      studentId: enrollment.studentId,
      fromStatus: fromStatus || null,
      toStatus: toStatus || enrollment.status,
      fromTermNumber: fromTermNumber || null,
      toTermNumber: toTermNumber || enrollment.currentTermNumber,
      reason: reason || null,
      actorId: actorId || null,
      actorType: actorType || "SYSTEM",
      metadata: null,
    },
  });

const createEnrollment = async (db, input = {}) => {
  const chain = await hierarchy.validateAcademicChain(db, input);
  const programme = chain.programme;
  const system = hierarchy.normalizeUpper(input.termSystem || programme?.termSystem || "SEMESTER");
  if (!hierarchy.TERM_SYSTEMS.includes(system)) {
    throw new ApiError(422, "Invalid academic term system");
  }
  const totalTerms = Number(programme?.totalTerms || input.totalTerms || 8);
  const termNumber = Number(input.currentTermNumber || 1);
  if (!Number.isInteger(termNumber) || termNumber < 1 || termNumber > totalTerms) {
    throw new ApiError(422, `currentTermNumber must be between 1 and ${totalTerms}`);
  }
  const status = normalizeStatus(input.status);
  const admissionDate = input.admissionDate
    ? hierarchy.toDate(input.admissionDate, { nullable: false })
    : new Date();
  const durationMonths = Number(programme?.durationMonths || input.durationMonths || 48);
  const expectedGraduationDate = input.expectedGraduationDate
    ? hierarchy.toDate(input.expectedGraduationDate)
    : hierarchy.computeExpectedGraduationDate(admissionDate, durationMonths);
  const lateralEntry = input.admissionType === "LATERAL_ENTRY";
  if (lateralEntry && programme && !programme.lateralEntryAllowed) {
    throw new ApiError(422, "Lateral entry is not allowed for this programme", null, "LATERAL_ENTRY_NOT_ALLOWED");
  }

  if (input.batchId) {
    const batchStudents = await db.enrollment.count({ where: { batchId: input.batchId, isCurrent: true, status: "ACTIVE" } });
    hierarchy.checkCapacity(batchStudents, input.batchCapacity || chain.batch?.maxStudents, "Batch");
  }
  if (input.sectionId) {
    const sectionStudents = await db.enrollment.count({ where: { sectionId: input.sectionId, isCurrent: true, status: "ACTIVE" } });
    hierarchy.checkCapacity(sectionStudents, chain.section?.capacity, "Section");
  }

  // Close any existing current enrollment for this student atomically with the
  // insert where transactions are supported.
  const previous = await db.enrollment.findMany({
    where: { collegeId: chain.college.id, studentId: input.studentId, isCurrent: true },
  });
  const created = await db.$transaction(async (tx) => {
    for (const old of previous) {
      await tx.enrollment.update({
        where: { id: old.id },
        data: { isCurrent: false, status: old.status === "ACTIVE" ? "TRANSFERRED" : old.status },
      });
      await tx.enrollmentStatusEvent.create({
        data: {
          collegeId: old.collegeId,
          enrollmentId: old.id,
          studentId: old.studentId,
          fromStatus: old.status,
          toStatus: old.status === "ACTIVE" ? "TRANSFERRED" : old.status,
          fromTermNumber: old.currentTermNumber,
          toTermNumber: old.currentTermNumber,
          reason: input.transferReason || "Replaced by a newer enrollment",
          actorId: input.actorId || null,
          actorType: input.actorType || "SYSTEM",
          metadata: null,
        },
      });
    }
    return tx.enrollment.create({
      data: {
        studentId: input.studentId,
        collegeId: chain.college.id,
        departmentId: chain.department.id,
        programmeId: programme?.id || null,
        curriculumVersionId: chain.curriculumVersion?.id || null,
        batchId: chain.batch?.id || null,
        sectionId: chain.section?.id || null,
        admissionType: hierarchy.normalizeUpper(input.admissionType || "REGULAR"),
        admissionDate,
        currentTermNumber: termNumber,
        currentAcademicYearId: input.currentAcademicYearId || null,
        expectedGraduationDate,
        actualGraduationDate: hierarchy.toDate(input.actualGraduationDate),
        status,
        isCurrent: true,
        migrationMeta: input.migrationMeta || null,
      },
    });
  });

  await recordStatusEvent(db, created, {
    fromStatus: null,
    fromTermNumber: null,
    toStatus: status,
    toTermNumber: termNumber,
    reason: input.reason || "ENROLLMENT_CREATED",
    actorId: input.actorId || null,
    actorType: input.actorType || "SYSTEM",
  });
  await syncStudentLegacyPlacement(db, created);
  return created;
};

const transitionEnrollment = async (db, enrollmentId, input = {}) => {
  const existing = hierarchy.assertFound(await db.enrollment.findUnique({ where: { id: enrollmentId } }), "Enrollment");
  const toStatus = input.toStatus ? normalizeStatus(input.toStatus) : existing.status;
  const toTermNumber = input.toTermNumber !== undefined ? Number(input.toTermNumber) : existing.currentTermNumber;
  const programme = existing.programmeId
    ? await db.programme.findUnique({ where: { id: existing.programmeId } })
    : null;
  const maxTerms = Number(programme?.totalTerms || 8);
  if (!Number.isInteger(toTermNumber) || toTermNumber < 1 || toTermNumber > maxTerms) {
    throw new ApiError(422, `toTermNumber must be between 1 and ${maxTerms}`);
  }
  if (input.sectionId) {
    await hierarchy.assertSection(db, input.sectionId, { collegeId: existing.collegeId, batchId: existing.batchId });
  }
  if (input.departmentId) {
    await hierarchy.assertDepartment(db, input.departmentId, existing.collegeId);
  }
  const update = {
    status: toStatus,
    currentTermNumber: toTermNumber,
    ...(input.sectionId !== undefined ? { sectionId: input.sectionId } : {}),
    ...(input.departmentId !== undefined ? { departmentId: input.departmentId } : {}),
    ...(input.batchId !== undefined ? { batchId: input.batchId } : {}),
    ...(input.actualGraduationDate !== undefined ? { actualGraduationDate: hierarchy.toDate(input.actualGraduationDate) } : {}),
    ...(input.expectedGraduationDate !== undefined ? { expectedGraduationDate: hierarchy.toDate(input.expectedGraduationDate) } : {}),
  };
  const updated = await db.enrollment.update({ where: { id: existing.id }, data: update });
  await recordStatusEvent(db, updated, {
    fromStatus: existing.status,
    fromTermNumber: existing.currentTermNumber,
    toStatus,
    toTermNumber,
    reason: input.reason || "ENROLLMENT_TRANSITION",
    actorId: input.actorId || null,
    actorType: input.actorType || "ADMIN",
  });
  await syncStudentLegacyPlacement(db, updated);
  return updated;
};

const buildAcademicSnapshot = (enrollment = {}) => ({
  enrollmentId: enrollment.id || null,
  collegeId: enrollment.collegeId || null,
  departmentId: enrollment.departmentId || null,
  programmeId: enrollment.programmeId || null,
  curriculumVersionId: enrollment.curriculumVersionId || null,
  batchId: enrollment.batchId || null,
  sectionId: enrollment.sectionId || null,
  termNumber: enrollment.currentTermNumber || null,
  status: enrollment.status || null,
});

module.exports = {
  ENROLLMENT_STATUSES,
  normalizeStatus,
  toLegacyYear,
  syncStudentLegacyPlacement,
  recordStatusEvent,
  createEnrollment,
  transitionEnrollment,
  buildAcademicSnapshot,
};
