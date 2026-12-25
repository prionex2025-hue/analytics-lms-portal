require("dotenv").config();
const mongoose = require("mongoose");

const env = require("../../src/config/env");

const createIndexes = async () => {
  if (!env.mongoUri) {
    throw new Error("MONGODB_URI is required");
  }

  await mongoose.connect(env.mongoUri, {
    dbName: env.mongoDbName || undefined,
  });

  const database = mongoose.connection.db;
  const isTextIndexSpec = (spec) => Object.values(spec || {}).some((value) => value === "text");
  const ensureIndex = async (collectionName, spec, options = {}) => {
    const collection = database.collection(collectionName);
    try {
      await collection.createIndex(spec, { background: true, ...options });
      return;
    } catch (error) {
      if (process.env.ALLOW_TEXT_INDEX_REPLACEMENT !== "true" || error?.code !== 85 || !isTextIndexSpec(spec)) {
        throw error;
      }

      const existingIndexes = await collection.indexes();
      const textIndexes = existingIndexes.filter((index) => index.key?._fts === "text");
      for (const index of textIndexes) {
        await collection.dropIndex(index.name);
        console.log(`Dropped legacy ${collectionName} text index ${index.name}`);
      }

      await collection.createIndex(spec, { background: true, ...options });
    }
  };

  const indexes = [
    ["testBatch", { batchId: 1, testId: 1 }],
    ["testBatch", { testId: 1, batchId: 1 }, { unique: true, name: "uniq_testBatch_test_batch" }],
    ["test", { collegeId: 1, status: 1 }],
    ["test", { collegeId: 1, assignmentMethod: 1, departmentId: 1 }],
    ["test", { collegeId: 1, departmentId: 1, status: 1 }],
    ["test", { collegeId: 1, batchId: 1 }],
    ["test", { collegeId: 1, createdAt: -1 }],
    ["test", { collegeId: 1, departmentId: 1, createdAt: -1 }],
    ["question", { testId: 1, order: 1 }],
    // MODULE_TEST module question fetch: filter by testId + category, ordered by order.
    ["question", { testId: 1, category: 1, order: 1 }],
    // Duplicate detection indexes
    ["question", { collegeId: 1, fingerprint: 1 }],
    ["question", { collegeId: 1, normalizedPrompt: 1 }],
    ["answer", { submissionId: 1, questionId: 1 }, { unique: true, name: "uniq_answer_submission_question" }],
    ["violation", { submissionId: 1, createdAt: -1 }],
    ["violation", { submissionId: 1, type: 1, eventId: 1 }, { unique: true, partialFilterExpression: { eventId: { $type: "string" } } }],
    ["violation", { submissionId: 1, type: 1, createdAt: -1 }],
    ["violation", { userId: 1, testId: 1 }],
    ["violation", { collegeId: 1, testId: 1, createdAt: -1 }],
    ["violation", { collegeId: 1, userId: 1, createdAt: -1 }],
    ["submission", { collegeId: 1, testId: 1, status: 1 }],
    ["submission", { status: 1, collegeId: 1 }],
    ["submission", { status: 1, completionLockAt: 1 }],
    ["submission", { testId: 1, status: 1 }],
    ["submission", { collegeId: 1, userId: 1, submittedAt: -1 }],
    ["submission", { collegeId: 1, testId: 1, userId: 1 }],
    ["submission", { userId: 1, testId: 1, attemptNumber: 1 }, { unique: true, name: "uniq_submission_user_test_attempt" }],
    ["submission", { collegeId: 1, status: 1, submittedAt: -1 }],
    ["submission", { collegeId: 1, passoutCohortId: 1, status: 1, submittedAt: -1 }],
    ["submission", { collegeId: 1, passoutYear: 1, status: 1, submittedAt: -1 }],
    ["submission", { collegeId: 1, status: 1, createdAt: -1 }],
    ["submission", { collegeId: 1, departmentId: 1, submittedAt: -1 }],
    ["submission", { collegeId: 1, batchId: 1, submittedAt: -1 }],
    // Attempt state snapshots — mirrors the index declarations in
    // src/models/attempt.schema.js (submissionId is schema-unique).
    ["attempt", { submissionId: 1 }, { unique: true, name: "uniq_attempt_submissionId" }],
    ["attempt", { userId: 1, testId: 1, status: 1 }],
    ["attempt", { testId: 1, status: 1, updatedAt: -1 }],
    ["attempt", { departmentId: 1, testId: 1 }],
    ["testSession", { userId: 1, testId: 1 }, { unique: true, name: "uniq_testSession_user_test" }],
    ["testSession", { submissionId: 1 }],
    ["testInstructionAgreement", { userId: 1, testId: 1 }, { unique: true, name: "uniq_testInstructionAgreement_user_test" }],
    ["studentRefreshToken", { tokenHash: 1 }, { unique: true, name: "uniq_studentRefreshToken_tokenHash", partialFilterExpression: { tokenHash: { $type: "string" } } }],
    ["studentRefreshToken", { token: 1 }, { unique: true, name: "uniq_studentRefreshToken_token", partialFilterExpression: { token: { $type: "string" } } }],
    ["studentRefreshToken", { userId: 1, revokedAt: 1, expiresAt: 1 }],
    ["adminRefreshToken", { tokenHash: 1 }, { unique: true, name: "uniq_adminRefreshToken_tokenHash", partialFilterExpression: { tokenHash: { $type: "string" } } }],
    ["adminRefreshToken", { token: 1 }, { unique: true, name: "uniq_adminRefreshToken_token", partialFilterExpression: { token: { $type: "string" } } }],
    ["adminRefreshToken", { adminId: 1, revokedAt: 1, expiresAt: 1 }],
    ["superAdminRefreshToken", { tokenHash: 1 }, { unique: true, name: "uniq_superAdminRefreshToken_tokenHash", partialFilterExpression: { tokenHash: { $type: "string" } } }],
    ["superAdminRefreshToken", { token: 1 }, { unique: true, name: "uniq_superAdminRefreshToken_token", partialFilterExpression: { token: { $type: "string" } } }],
    ["superAdminRefreshToken", { superAdminId: 1, revokedAt: 1, expiresAt: 1 }],
    ["superAdmin", { email: 1 }, { unique: true, name: "uniq_superAdmin_email", partialFilterExpression: { email: { $type: "string" } }, collation: { locale: "en", strength: 2 } }],
    ["superAdmin", { role: 1, isActive: 1 }],
    ["superAdmin", { createdAt: -1 }],
    ["passwordResetToken", { tokenHash: 1 }, { unique: true, name: "uniq_passwordResetToken_tokenHash" }],
    ["passwordResetToken", { scope: 1, principalId: 1, usedAt: 1, revokedAt: 1 }],
    ["passwordResetToken", { expiresAt: 1 }, { expireAfterSeconds: 0, name: "ttl_passwordResetToken_expiresAt" }],
    ["admin", { collegeId: 1, role: 1, isActive: 1 }],
    ["admin", { collegeId: 1, departmentId: 1, role: 1 }],
    ["admin", { collegeId: 1, role: 1, createdAt: -1 }],
    ["admin", { collegeId: 1, email: 1 }],
    ["admin", { collegeId: 1, employeeId: 1 }],
    ["student", { collegeId: 1, departmentId: 1, isActive: 1 }],
    ["student", { isActive: 1, collegeId: 1 }],
    ["student", { collegeId: 1, lifecycleStatus: 1, passoutYear: -1 }],
    ["student", { collegeId: 1, lifecycleStatus: 1, isActive: 1, createdAt: -1 }],
    ["student", { collegeId: 1, studentStatus: 1, expectedPassoutYear: 1, expectedPassoutMonth: 1 }],
    ["student", { collegeId: 1, studentStatus: 1, departmentId: 1, expectedPassoutYear: 1 }],
    ["student", { collegeId: 1, passoutCohortId: 1, departmentId: 1 }],
    ["student", { collegeId: 1, createdAt: -1 }],
    ["student", { collegeId: 1, departmentId: 1, year: 1, createdAt: -1 }],
    ["student", { collegeId: 1, batchId: 1, createdAt: -1 }],
    ["student", { collegeId: 1, batchIds: 1 }],
    ["student", { collegeId: 1, email: 1 }],
    ["student", { collegeId: 1, studentId: 1 }],
    ["student", { collegeId: 1, enrollNumber: 1 }],
    // Student login identifier lookup: an OR over studentId/enrollNumber/
    // enrollmentNumber with no collegeId prefix (Students/auth.controller.js),
    // plus the userId link used by the legacy user fallback.
    ["student", { userId: 1 }],
    ["student", { studentId: 1 }],
    ["student", { enrollNumber: 1 }],
    ["student", { enrollmentNumber: 1 }],
    ["studentStatusEvent", { studentId: 1, effectiveDate: -1 }],
    ["studentStatusEvent", { collegeId: 1, effectiveDate: -1 }],
    ["studentStatusEvent", { collegeId: 1, newStatus: 1, effectiveDate: -1 }],
    ["department", { collegeId: 1, name: 1 }],
    ["department", { collegeId: 1, isActive: 1, name: 1 }],
    ["batch", { collegeId: 1, departmentId: 1 }],
    ["batch", { collegeId: 1, departmentId: 1, year: 1, name: 1 }],
    ["batch", { collegeId: 1, year: 1, name: 1 }],
    ["batch", { collegeId: 1, status: 1, isArchived: 1 }],
    ["studentPassoutCohort", { collegeId: 1, passoutYear: -1, createdAt: -1 }],
    ["studentPassoutCohort", { collegeId: 1, status: 1, passoutYear: -1 }],
    ["passoutJob", { idempotencyKey: 1 }, { unique: true, name: "uniq_passoutJob_idempotencyKey" }],
    ["passoutJob", { collegeId: 1, passoutYear: 1, status: 1, createdAt: -1 }],
    ["passoutJob", { collegeId: 1, departmentId: 1, createdAt: -1 }],
    ["event", { collegeId: 1, startsAt: 1 }],
    ["event", { collegeId: 1, eventDate: 1 }],
    ["event", { collegeId: 1, isCancelled: 1, startsAt: 1 }],
    ["reportJob", { collegeId: 1, type: 1, status: 1, createdAt: -1 }],
    ["reportJob", { collegeId: 1, adminId: 1, createdAt: -1 }],
    ["superReportJob", { "filters.collegeId": 1, status: 1, createdAt: -1 }],
    ["superReportJob", { initiatedById: 1, createdAt: -1 }],
    ["questionBank", { collegeId: 1, subjectId: 1, createdByAdminId: 1 }],
    ["questionBank", { collegeId: 1, fingerprint: 1 }],
    ["questionBank", { collegeId: 1, normalizedPrompt: 1 }],
    ["resource", { collegeId: 1, subjectId: 1 }],
    ["resource", { title: "text", description: "text", tags: "text" }],
    ["resource", { tags: 1 }],
    ["resource", { visibilityScope: 1 }],
    ["resource", { collegeId: 1, visibilityScope: 1, isActive: 1, createdAt: -1 }],
    ["resourceView", { resourceId: 1, userId: 1 }],
    ["resourceView", { collegeId: 1, viewedAt: -1 }],
    ["resourceView", { departmentId: 1, viewedAt: -1 }],
    ["resourceDownload", { resourceId: 1, userId: 1 }],
    ["resourceDownload", { collegeId: 1, downloadedAt: -1 }],
    ["resourceDownload", { departmentId: 1, downloadedAt: -1 }],
    // Admin dashboard activity feed + super-admin anomaly escalation lookup:
    // { collegeId } ordered by newest first.
    ["auditLog", { collegeId: 1, createdAt: -1 }],

    // ---- Multi-tenant academic hierarchy (additive; no legacy index dropped) ----
    ["degreeType", { code: 1 }, { unique: true, name: "uniq_degreeType_code" }],
    ["programme", { collegeId: 1, code: 1 }, { unique: true, name: "uniq_programme_college_code" }],
    ["programme", { collegeId: 1, departmentId: 1, status: 1 }],
    ["curriculumVersion", { programmeId: 1, code: 1 }, { unique: true, name: "uniq_curriculumVersion_programme_code" }],
    ["curriculumVersion", { collegeId: 1, programmeId: 1, status: 1 }],
    ["academicYear", { collegeId: 1, name: 1 }, { unique: true, name: "uniq_academicYear_college_name" }],
    ["academicYear", { collegeId: 1, isCurrent: 1 }],
    ["academicTerm", { collegeId: 1, academicYearId: 1, termNumber: 1, programmeId: 1 }, { unique: true, name: "uniq_academicTerm_year_term_programme" }],
    ["section", { batchId: 1, name: 1 }, { unique: true, name: "uniq_section_batch_name" }],
    ["section", { collegeId: 1, programmeId: 1, batchId: 1 }],
    ["enrollment", { collegeId: 1, studentId: 1, isCurrent: 1 }],
    ["enrollment", { collegeId: 1, batchId: 1, status: 1 }],
    ["enrollment", { collegeId: 1, programmeId: 1, status: 1 }],
    ["enrollmentStatusEvent", { collegeId: 1, enrollmentId: 1, createdAt: -1 }],
    ["enrollmentStatusEvent", { collegeId: 1, studentId: 1, createdAt: -1 }],
    ["subscription", { collegeId: 1, status: 1, endAt: -1 }],
    ["subscription", { collegeId: 1, departmentId: 1, status: 1 }],
    ["roleAssignment", { collegeId: 1, principalType: 1, principalId: 1, role: 1 }],
    ["roleAssignment", { collegeId: 1, departmentId: 1, role: 1, status: 1 }],
    ["academicMigrationReview", { collegeId: 1, status: 1, issueCode: 1 }],
    ["academicMigrationReview", { collegeId: 1, entityType: 1, entityId: 1 }],
    ["college", { code: 1 }, { unique: true, name: "uniq_college_code" }],
    ["department", { collegeId: 1, code: 1 }, { unique: true, name: "uniq_department_college_code", partialFilterExpression: { code: { $type: "string" } } }],
    ["batch", { collegeId: 1, programmeId: 1, admissionYear: 1 }],
    ["student", { collegeId: 1, primaryEnrollmentId: 1 }],
    ["test", { collegeId: 1, programmeId: 1, academicTermId: 1 }],
    ["submission", { collegeId: 1, enrollmentId: 1, submittedAt: -1 }],
    ["attempt", { collegeId: 1, enrollmentId: 1 }],

    // Legacy `user` collection. `email` is required in user.schema.js and is the
    // login lookup key (User.findOne({ email })), so it must be unique. Kept
    // LAST on purpose: if historical duplicate emails exist, the unique build
    // fails for this entry only and can never block the indexes above.
    ["user", { email: 1 }, { unique: true, name: "uniq_user_email", partialFilterExpression: { email: { $type: "string" } } }],
  ];

  for (const [collectionName, spec, options = {}] of indexes) {
    await ensureIndex(collectionName, spec, options);
    console.log(`Ensured ${collectionName} index ${JSON.stringify(spec)} ${JSON.stringify(options)}`);
  }
};

createIndexes()
  .then(async () => {
    await mongoose.disconnect();
  })
  .catch(async (error) => {
    console.error("Index setup failed", error?.name, error?.code);
    await mongoose.disconnect();
    process.exitCode = 1;
  });
