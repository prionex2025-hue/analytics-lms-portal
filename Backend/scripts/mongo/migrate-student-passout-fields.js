require("dotenv").config();
const mongoose = require("mongoose");
const env = require("../../src/config/env");
const {
  STUDENT_STATUS,
  resolveCanonicalStudentStatus,
  resolveAuthoritativePassoutYear,
  summarizeLegacyStatusCombinations,
} = require("../../src/services/student-status-migration.service");

/**
 * Canonical legacy migration for the two-status student contract.
 *
 * The reporting contract recognizes exactly two authoritative statuses:
 *   studentStatus: "ACTIVE" | "PASSOUT"
 *
 * This script is:
 *   - dry-run by default (writes only with --apply);
 *   - non-destructive (never deletes, never rewrites unrelated fields);
 *   - non-fabricating (it never invents a passout year; only copies a year that
 *     already exists on the record);
 *   - reviewable (it prints every legacy combination count and every
 *     contradictory record before writing).
 *
 * Usage:
 *   node scripts/mongo/migrate-student-passout-fields.js              # dry run
 *   node scripts/mongo/migrate-student-passout-fields.js --apply      # write
 *   node scripts/mongo/migrate-student-passout-fields.js --apply --allow-production
 *
 * Writing to NODE_ENV=production additionally requires --allow-production, so a
 * production migration can never happen by accident.
 */

const ARGS = new Set(process.argv.slice(2));
const APPLY = ARGS.has("--apply");
const ALLOW_PRODUCTION = ARGS.has("--allow-production");
const IS_PRODUCTION = String(env.nodeEnv || process.env.NODE_ENV || "").toLowerCase() === "production";

const run = async () => {
  if (!env.mongoUri) {
    throw new Error("MONGODB_URI is required");
  }

  if (APPLY && IS_PRODUCTION && !ALLOW_PRODUCTION) {
    throw new Error(
      "Refusing to write to a production database without --allow-production. Run the dry run first and get authorization."
    );
  }

  await mongoose.connect(env.mongoUri, { dbName: env.mongoDbName || undefined });
  const students = mongoose.connection.db.collection("student");

  const all = await students
    .find(
      {},
      {
        projection: {
          studentStatus: 1,
          lifecycleStatus: 1,
          isActive: 1,
          disabledReason: 1,
          passoutYear: 1,
          graduationYear: 1,
          passedOutYear: 1,
          passoutCohortId: 1,
          collegeId: 1,
          passoutAt: 1,
          passoutReason: 1,
          archivedAt: 1,
          disabledAt: 1,
          disabledReason: 1,
        },
      }
    )
    .toArray();

  const combinationSummary = summarizeLegacyStatusCombinations(all);

  const plan = {
    toSetPassout: 0,
    toSetActive: 0,
    unclassified: 0,
    yearBackfills: 0,
  };
  const operations = [];

  for (const student of all) {
    const canonical = resolveCanonicalStudentStatus(student);
    if (canonical == null) {
      plan.unclassified += 1;
      continue;
    }

    const set = {};
    const current = String(student.studentStatus || "").trim().toUpperCase();
    if (current !== canonical) {
      set.studentStatus = canonical;
      if (canonical === STUDENT_STATUS.PASSOUT) plan.toSetPassout += 1;
      else plan.toSetActive += 1;
    }

    if (canonical === STUDENT_STATUS.PASSOUT) {
      const year = resolveAuthoritativePassoutYear(student);
      if (year != null && Number(student.passoutYear) !== year) {
        set.passoutYear = year;
        plan.yearBackfills += 1;
      }

      // Use an existing lifecycle timestamp when available; never fabricate a
      // historical effective date for records that do not have one.
      if (!student.passoutAt) {
        const passoutAt = student.archivedAt || student.disabledAt || null;
        if (passoutAt) set.passoutAt = passoutAt;
      }
      if (!student.passoutReason && String(student.disabledReason || "").trim().toUpperCase() === "PASSOUT") {
        set.passoutReason = "PASSOUT";
      }
    }

    if (Object.keys(set).length > 0) {
      operations.push({ id: student._id, set });
    }
  }

  console.log(
    JSON.stringify(
      {
        mode: APPLY ? "APPLY" : "DRY-RUN",
        production: IS_PRODUCTION,
        totalStudents: combinationSummary.total,
        planned: { ...plan, touched: operations.length },
        needsMigration: combinationSummary.needsMigration,
        combinationCounts: combinationSummary.combinations,
        contradictions: combinationSummary.contradictions,
        contradictionSamples: combinationSummary.contradictionSamples,
      },
      null,
      2
    )
  );

  if (!APPLY) {
    console.log(
      "Dry run only. Review the combination counts and contradictions, verify institutional records, then re-run with --apply."
    );
    return;
  }

  let updated = 0;
  for (const operation of operations) {
    await students.updateOne({ _id: operation.id }, { $set: operation.set });
    updated += 1;
  }

  console.log(JSON.stringify({ applied: true, updated }, null, 2));
};

run()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await mongoose.disconnect();
  });
