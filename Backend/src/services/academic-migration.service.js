const { getDb } = require("../config/db");
const hierarchy = require("./academic-hierarchy.service");

const DEFAULT_DEGREE_TYPES = Object.freeze([
  { code: "UG_GENERIC", name: "Undergraduate (Generic)", level: "UG", defaultDurationMonths: 48, defaultTermSystem: "SEMESTER", defaultTotalTerms: 8, isSystem: true },
  { code: "PG_GENERIC", name: "Postgraduate (Generic)", level: "PG", defaultDurationMonths: 24, defaultTermSystem: "SEMESTER", defaultTotalTerms: 4, isSystem: true },
  { code: "DIPLOMA_GENERIC", name: "Diploma (Generic)", level: "DIPLOMA", defaultDurationMonths: 36, defaultTermSystem: "SEMESTER", defaultTotalTerms: 6, isSystem: true },
  { code: "DOCTORAL_GENERIC", name: "Doctoral (Generic)", level: "DOCTORAL", defaultDurationMonths: 60, defaultTermSystem: "SEMESTER", defaultTotalTerms: 10, isSystem: true },
]);

const abbreviation = (name = "") => {
  const words = String(name)
    .toUpperCase()
    .replace(/[^A-Z0-9\s]/g, " ")
    .split(/\s+/)
    .filter(Boolean);
  if (words.length === 0) return "DEPT";
  if (words.length === 1) return words[0].slice(0, 12);
  return words.map((w) => w[0]).join("").slice(0, 12);
};

const termsPerYear = (termSystem) => {
  const system = String(termSystem || "SEMESTER").toUpperCase();
  if (system === "ANNUAL") return 1;
  if (system === "TRIMESTER") return 3;
  if (system === "QUARTER") return 4;
  return 2;
};

const statusToEnrollment = (student) => {
  const legacy = String(student.studentStatus || student.lifecycleStatus || "ACTIVE").toUpperCase();
  if (["PASSOUT", "ALUMNI", "GRADUATED"].includes(legacy)) return "ALUMNI";
  if (["DROPPED", "BLOCKED"].includes(legacy)) return "DISCONTINUED";
  if (["SUSPENDED"].includes(legacy)) return "ON_BREAK";
  return student.isActive === false ? "ON_BREAK" : "ACTIVE";
};

/**
 * Idempotent, additive migration from the legacy flat academic model into the
 * configurable multi-tenant hierarchy. Runs in dry-run mode by default.
 *
 * Guarantees:
 *  - Never deletes or overwrites existing academic/student/exam/result records.
 *  - Writes only missing relationship fields and additive identity links.
 *  - Records ambiguous or unresolvable legacy mappings in academicMigrationReview
 *    for human resolution instead of fabricating exact academic structures.
 */
const runAcademicMigration = async ({
  db: providedDb = null,
  apply = false,
  collegeId = null,
  seedDegreeTypes = true,
  now = new Date(),
} = {}) => {
  const db = providedDb || await getDb();
  const report = {
    mode: apply ? "APPLY" : "DRY_RUN",
    startedAt: now.toISOString(),
    degreeTypesCreated: 0,
    collegesProcessed: 0,
    departmentsNormalized: 0,
    programmesCreated: 0,
    curriculumVersionsCreated: 0,
    batchesLinked: 0,
    sectionsCreated: 0,
    enrollmentsCreated: 0,
    studentsLinked: 0,
    snapshotsBackfilled: 0,
    reviewIssuesCreated: 0,
    reviewIssues: [],
  };

  const write = (fn) => (apply ? fn() : null);

  const queueReview = async ({ collegeId: cid, entityType, entityId, issueCode, message, payload = null }) => {
    const entry = { collegeId: cid, entityType, entityId, issueCode, message, payload };
    report.reviewIssues.push(entry);
    if (!apply) return;
    const existing = await db.academicMigrationReview.findFirst({
      where: { collegeId: cid, entityType, entityId, issueCode },
      select: { id: true },
    });
    if (!existing) {
      await db.academicMigrationReview.create({
        data: { ...entry, status: "PENDING", payload },
      });
      report.reviewIssuesCreated += 1;
    }
  };

  // 1. Platform degree type catalog (configurable, not institution-specific data).
  if (seedDegreeTypes) {
    for (const degree of DEFAULT_DEGREE_TYPES) {
      const existing = await db.degreeType.findFirst({ where: { code: degree.code }, select: { id: true } });
      if (!existing) {
        await write(() => db.degreeType.create({ data: degree }));
        report.degreeTypesCreated += 1;
      }
    }
  }
  const ugDegree = await db.degreeType.findFirst({ where: { code: "UG_GENERIC" } });
  const pgDegree = await db.degreeType.findFirst({ where: { code: "PG_GENERIC" } });

  const colleges = await db.college.findMany({
    where: collegeId ? { id: collegeId } : {},
    orderBy: [{ createdAt: "asc" }],
  });

  for (const college of colleges) {
    report.collegesProcessed += 1;

    if (!college.status) {
      await write(() => db.college.update({
        where: { id: college.id },
        data: { status: college.isActive === false ? "INACTIVE" : "ACTIVE" },
      }));
    }

    const departments = await db.department.findMany({ where: { collegeId: college.id } });
    const deptByCode = new Map();
    const programmeByDepartment = new Map();

    for (const dept of departments) {
      let code = dept.code ? String(dept.code).trim().toUpperCase() : abbreviation(dept.name);
      const collision = await db.department.findFirst({
        where: { collegeId: college.id, code, NOT: { id: dept.id } },
        select: { id: true },
      });
      if (collision) {
        code = `${code}_${String(dept.id).slice(-4).toUpperCase()}`;
        await queueReview({
          collegeId: college.id,
          entityType: "DEPARTMENT",
          entityId: dept.id,
          issueCode: "DEPARTMENT_CODE_COLLISION",
          message: `Duplicate department code resolved to ${code}; verify before publishing`,
          payload: { originalName: dept.name, collisionWith: collision.id },
        });
      }
      if (!dept.code || dept.status == null) {
        await write(() => db.department.update({
          where: { id: dept.id },
          data: {
            ...(!dept.code ? { code } : {}),
            ...(dept.status == null ? { status: dept.isActive === false ? "INACTIVE" : "ACTIVE" } : {}),
          },
        }));
        report.departmentsNormalized += 1;
      }
      deptByCode.set(String(dept.id), { ...dept, code });

      // Derive a single legacy programme per department with an explicit review flag:
      // the hierarchy cannot infer exact degrees/specializations from legacy data.
      let programme = await db.programme.findFirst({ where: { collegeId: college.id, departmentId: dept.id } });
      if (!programme) {
        const degree = /ph\.?d|doctor/i.test(dept.name)
          ? await db.degreeType.findFirst({ where: { code: "DOCTORAL_GENERIC" } })
          : /m\.?tech|m\.?e|mba|m\.?sc|master|postgraduate/i.test(dept.name)
            ? pgDegree
            : ugDegree;
        if (!degree) {
          await queueReview({
            collegeId: college.id,
            entityType: "DEPARTMENT",
            entityId: dept.id,
            issueCode: "MISSING_DEGREE_TYPE_CATALOG",
            message: "Run migration with seedDegreeTypes enabled before mapping programmes",
          });
          continue;
        }
        const programmeCode = `${code}_LEGACY`.slice(0, 32);
        programme = await write(() => db.programme.create({
          data: {
            collegeId: college.id,
            departmentId: dept.id,
            degreeTypeId: degree.id,
            code: programmeCode,
            name: `${dept.name} (Legacy Programme)`,
            academicLevel: degree.level,
            durationMonths: degree.defaultDurationMonths,
            termSystem: degree.defaultTermSystem,
            totalTerms: degree.defaultTotalTerms,
            status: "ACTIVE",
            admissionOpen: true,
            migrationMeta: { inferred: true, source: "LEGACY_DEPARTMENT", migratedAt: now.toISOString() },
          },
        }));
        if (programme) report.programmesCreated += 1;
        await queueReview({
          collegeId: college.id,
          entityType: "DEPARTMENT",
          entityId: dept.id,
          issueCode: "INFERRED_PROGRAMME",
          message: `Created inferred legacy programme ${programmeCode}; configure exact degree, duration and terms before enrolling new cohorts`,
          payload: { programmeId: programme?.id || null, degreeTypeId: degree.id, programmeCode },
        });
      }
      if (programme) {
        programmeByDepartment.set(String(dept.id), programme);
        let curriculum = await db.curriculumVersion.findFirst({ where: { programmeId: programme.id, code: "LEGACY" } });
        if (!curriculum) {
          curriculum = await write(() => db.curriculumVersion.create({
            data: {
              collegeId: college.id,
              programmeId: programme.id,
              code: "LEGACY",
              name: `${programme.name} - Legacy Curriculum`,
              totalTerms: programme.totalTerms,
              durationMonths: programme.durationMonths,
              status: "ACTIVE",
              migrationMeta: { inferred: true, source: "LEGACY_MIGRATION" },
            },
          }));
          if (curriculum) report.curriculumVersionsCreated += 1;
        }
      }
    }

    const batches = await db.batch.findMany({ where: { collegeId: college.id } });
    const batchById = new Map();
    for (const batch of batches) {
      const dept = deptByCode.get(String(batch.departmentId));
      const programme = programmeByDepartment.get(String(batch.departmentId)) || null;
      const curriculum = programme
        ? await db.curriculumVersion.findFirst({ where: { programmeId: programme.id, code: "LEGACY" } })
        : null;
      const admissionYear = batch.admissionYear
        || (Number.isInteger(Number(batch.academicYear)) ? Number(batch.academicYear) : null);
      const expectedGraduationYear = batch.expectedGraduationYear
        || (admissionYear && programme ? admissionYear + Math.ceil(Number(programme.durationMonths || 48) / 12) : null);

      if (!batch.programmeId || !batch.curriculumVersionId || !batch.admissionYear || !batch.maxStudents) {
        await write(() => db.batch.update({
          where: { id: batch.id },
          data: {
            ...(!batch.programmeId && programme ? { programmeId: programme.id } : {}),
            ...(!batch.curriculumVersionId && curriculum ? { curriculumVersionId: curriculum.id } : {}),
            ...(!batch.admissionYear && admissionYear ? { admissionYear } : {}),
            ...(!batch.expectedGraduationYear && expectedGraduationYear ? { expectedGraduationYear } : {}),
            ...(!batch.maxStudents && batch.capacity ? { maxStudents: batch.capacity } : {}),
          },
        }));
        report.batchesLinked += 1;
      }
      if (!programme) {
        await queueReview({
          collegeId: college.id,
          entityType: "BATCH",
          entityId: batch.id,
          issueCode: "UNRESOLVED_PROGRAMME",
          message: "Batch has no mapped programme; assign programme before enrolling students",
          payload: { departmentId: batch.departmentId, batchName: batch.name },
        });
      }
      const resolvedBatch = { ...batch, programmeId: batch.programmeId || programme?.id || null };
      batchById.set(String(batch.id), resolvedBatch);

      if (batch.section && String(batch.section).trim()) {
        const sectionName = String(batch.section).trim().toUpperCase();
        const existingSection = await db.section.findFirst({ where: { batchId: batch.id, name: sectionName } });
        if (!existingSection && programme) {
          await write(() => db.section.create({
            data: {
              collegeId: college.id,
              departmentId: batch.departmentId,
              programmeId: programme.id,
              batchId: batch.id,
              name: sectionName,
              capacity: null,
              status: "ACTIVE",
              migrationMeta: { inferred: true, source: "LEGACY_BATCH_SECTION" },
            },
          }));
          report.sectionsCreated += 1;
        }
      }
    }

    const students = await db.student.findMany({
      where: { collegeId: college.id },
      orderBy: [{ createdAt: "asc" }],
    });

    for (const student of students) {
      const dept = deptByCode.get(String(student.departmentId));
      const programme = programmeByDepartment.get(String(student.departmentId)) || null;
      const curriculum = programme
        ? await db.curriculumVersion.findFirst({ where: { programmeId: programme.id, code: "LEGACY" } })
        : null;
      const batchId = student.batchId || (Array.isArray(student.batchIds) ? student.batchIds[0] : null) || null;
      const batch = batchId ? batchById.get(String(batchId)) : null;
      const section = batch?.section
        ? await db.section.findFirst({ where: { batchId: batch.id, name: String(batch.section).trim().toUpperCase() } })
        : null;
      const existingCurrent = await db.enrollment.findFirst({
        where: { collegeId: college.id, studentId: student.id, isCurrent: true },
      });

      const perYear = termsPerYear(programme?.termSystem);
      const totalTerms = Number(programme?.totalTerms || 8);
      const legacyYear = Number(student.year || 1);
      const currentTermNumber = Math.min(totalTerms, Math.max(1, (legacyYear - 1) * perYear + 1));
      const expectedGraduationDate = student.expectedPassoutYear
        ? new Date(Date.UTC(Number(student.expectedPassoutYear), Number(student.expectedPassoutMonth || 3) - 1, 1))
        : null;
      const status = statusToEnrollment(student);

      if (!existingCurrent) {
        const enrollment = await write(() => db.enrollment.create({
          data: {
            studentId: student.id,
            collegeId: college.id,
            departmentId: student.departmentId,
            programmeId: programme?.id || null,
            curriculumVersionId: curriculum?.id || null,
            batchId: batch?.id || null,
            sectionId: section?.id || null,
            admissionType: "REGULAR",
            admissionDate: student.createdAt || now,
            currentTermNumber,
            expectedGraduationDate,
            status,
            isCurrent: true,
            migrationMeta: {
              inferred: true,
              source: "LEGACY_STUDENT",
              legacyYear: student.year ?? null,
              confidence: programme && batch ? "MEDIUM" : "LOW",
              migratedAt: now.toISOString(),
            },
          },
        }));
        if (enrollment) {
          report.enrollmentsCreated += 1;
          await write(() => db.enrollmentStatusEvent.create({
            data: {
              collegeId: college.id,
              enrollmentId: enrollment.id,
              studentId: student.id,
              fromStatus: null,
              toStatus: status,
              fromTermNumber: null,
              toTermNumber: currentTermNumber,
              reason: "MIGRATION_BACKFILL",
              actorType: "SYSTEM",
              metadata: { confidence: "MEDIUM" },
            },
          }));
          if (!student.primaryEnrollmentId) {
            await write(() => db.student.update({
              where: { id: student.id },
              data: { primaryEnrollmentId: enrollment.id },
            }));
            report.studentsLinked += 1;
          }
        }
      }

      if (!dept || !programme) {
        await queueReview({
          collegeId: college.id,
          entityType: "STUDENT",
          entityId: student.id,
          issueCode: "UNRESOLVED_ACADEMIC_PLACEMENT",
          message: "Student could not be mapped to a programme; review manual placement",
          payload: { departmentId: student.departmentId, batchId, legacyYear },
        });
      }
      if (Number.isInteger(legacyYear) && programme && legacyYear > Math.ceil(totalTerms / perYear)) {
        await queueReview({
          collegeId: college.id,
          entityType: "STUDENT",
          entityId: student.id,
          issueCode: "LEGACY_YEAR_EXCEEDS_PROGRAMME",
          message: `Legacy year ${legacyYear} exceeds inferred programme duration; review before promotion`,
          payload: { legacyYear, programmeId: programme.id, totalTerms },
        });
      }
    }

    // Backfill academic snapshots on historical submissions/attempts without
    // mutating any score, status, answer or timestamp field.
    if (apply) {
      const submissions = await db.submission.findMany({
        where: { collegeId: college.id, academicSnapshot: null },
        take: 5000,
        select: { id: true, userId: true },
      });
      for (const submission of submissions) {
        const enrollment = await db.enrollment.findFirst({
          where: { collegeId: college.id, studentId: submission.userId, isCurrent: true },
        });
        if (!enrollment) continue;
        await db.submission.update({
          where: { id: submission.id },
          data: { academicSnapshot: require("./enrollment.service").buildAcademicSnapshot(enrollment) },
        });
        report.snapshotsBackfilled += 1;
      }
    }
  }

  report.completedAt = new Date().toISOString();
  return report;
};

module.exports = {
  DEFAULT_DEGREE_TYPES,
  runAcademicMigration,
  abbreviation,
  termsPerYear,
};
