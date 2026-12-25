#!/usr/bin/env node

require("dotenv").config();

const crypto = require("crypto");
const bcrypt = require("bcrypt");
const db = require("../src/config/db");

const SEED_VERSION = "DEMO_SEED_V1";
const COLLEGE_COUNT = 8;
const STUDENTS_PER_COLLEGE = 25;
const PASSOUT_STUDENTS_PER_COLLEGE = 6;
const TEST_COUNT = 10;
const COMPLETED_TEST_COUNT = 6;
const ATTEMPTS_PER_TEST = 20;

const dateDaysFromNow = (days) => new Date(Date.now() + days * 24 * 60 * 60 * 1000);
const seedKey = (type, number) => `${SEED_VERSION}:${type}:${number}`;
const generateRandomPassword = () => crypto.randomBytes(16).toString("base64url");

async function findOrCreate(model, key, data) {
  const existing = await db[model].findFirst({ where: { seedKey: key } });
  if (existing) return existing;
  return db[model].create({ data: { ...data, seedKey: key } });
}

async function seedColleges() {
  const colleges = [];
  for (let index = 1; index <= COLLEGE_COUNT; index += 1) {
    colleges.push(await findOrCreate("college", seedKey("college", index), {
      name: `Demo College ${index}`,
      code: `DEMO-${String(index).padStart(2, "0")}`,
      location: ["Pune", "Mumbai", "Bengaluru", "Delhi"][index % 4],
      isActive: true,
    }));
  }
  return colleges;
}

async function seedDepartments(colleges) {
  const departments = [];
  for (let collegeIndex = 0; collegeIndex < colleges.length; collegeIndex += 1) {
    for (let departmentIndex = 1; departmentIndex <= 2; departmentIndex += 1) {
      departments.push(await findOrCreate(
        "department",
        seedKey("department", `${collegeIndex + 1}-${departmentIndex}`),
        {
          name: departmentIndex === 1 ? "Computer Science" : "Information Technology",
          collegeId: colleges[collegeIndex].id,
        }
      ));
    }
  }
  return departments;
}

async function seedAdmins(colleges, departments) {
  const admins = [];
  for (let index = 0; index < colleges.length; index += 1) {
    const adminPasswordHash = await bcrypt.hash(generateRandomPassword(), 10);
    admins.push(await findOrCreate("admin", seedKey("admin", index + 1), {
      fullName: `Demo Admin ${index + 1}`,
      email: `demo.admin${index + 1}@example.com`,
      passwordHash: adminPasswordHash,
      role: "ADMIN",
      employeeId: `DEMO-EMP-${String(index + 1).padStart(2, "0")}`,
      collegeId: colleges[index].id,
      departmentId: departments[index * 2].id,
      isActive: true,
      permissions: [],
      accessLevel: "STANDARD",
    }));
  }
  return admins;
}

async function seedBatches(colleges, departments, admins) {
  const batches = [];
  for (let collegeIndex = 0; collegeIndex < colleges.length; collegeIndex += 1) {
    for (let batchIndex = 1; batchIndex <= 2; batchIndex += 1) {
      const department = departments[collegeIndex * 2 + ((batchIndex - 1) % 2)];
      batches.push(await findOrCreate("batch", seedKey("batch", `${collegeIndex + 1}-${batchIndex}`), {
        name: `Demo Batch ${collegeIndex + 1}-${batchIndex}`,
        collegeId: colleges[collegeIndex].id,
        departmentId: department.id,
        capacity: 100,
        academicYear: batchIndex === 1 ? "2022-2025" : "2023-2026",
        section: batchIndex === 1 ? "A" : "B",
        status: batchIndex === 1 ? "COMPLETED" : "ACTIVE",
        isActive: batchIndex !== 1,
        isArchived: batchIndex === 1,
        archivedAt: batchIndex === 1 ? dateDaysFromNow(-120) : null,
        archivedReason: batchIndex === 1 ? "Demo historical batch" : null,
        archivedByAdminId: batchIndex === 1 ? admins[collegeIndex].id : null,
      }));
    }
  }
  return batches;
}

async function seedStudents(colleges, departments, batches) {
  const students = [];
  for (let collegeIndex = 0; collegeIndex < colleges.length; collegeIndex += 1) {
    for (let studentIndex = 1; studentIndex <= STUDENTS_PER_COLLEGE; studentIndex += 1) {
      const studentPasswordHash = await bcrypt.hash(generateRandomPassword(), 10);
      const department = departments[collegeIndex * 2 + ((studentIndex - 1) % 2)];
      const batch = batches[collegeIndex * 2 + (studentIndex > PASSOUT_STUDENTS_PER_COLLEGE ? 1 : 0)];
      const isPassout = studentIndex <= PASSOUT_STUDENTS_PER_COLLEGE;
      const passoutYear = isPassout ? 2023 + ((studentIndex - 1) % 3) : null;
      const student = await findOrCreate(
        "student",
        seedKey("student", `${collegeIndex + 1}-${studentIndex}`),
        {
          fullName: `Demo Student ${collegeIndex + 1}-${studentIndex}`,
          email: `demo.student${collegeIndex + 1}.${studentIndex}@example.com`,
          studentId: `DEMO-${collegeIndex + 1}-${String(studentIndex).padStart(3, "0")}`,
          enrollNumber: `DEMO${collegeIndex + 1}${String(studentIndex).padStart(3, "0")}`,
          passwordHash: studentPasswordHash,
          role: "STUDENT",
          collegeId: colleges[collegeIndex].id,
          departmentId: department.id,
          year: ((studentIndex - 1) % 4) + 1,
          expectedPassoutYear: new Date().getFullYear() + 4,
          expectedPassoutMonth: 3,
          studentStatus: isPassout ? "PASSOUT" : "ACTIVE",
          lifecycleStatus: isPassout ? "ALUMNI" : "ACTIVE",
          isActive: !isPassout,
          passoutYear,
          passoutCohortId: null,
          batchIds: [batch.id],
          batchId: batch.id,
        }
      );
      const updatedStudent = await db.student.update({
        where: { id: student.id },
        data: {
          studentStatus: isPassout ? "PASSOUT" : "ACTIVE",
          lifecycleStatus: isPassout ? "ALUMNI" : "ACTIVE",
          isActive: !isPassout,
          passoutYear,
          batchIds: [batch.id],
          batchId: batch.id,
        },
      });
      students.push(updatedStudent);
    }
  }
  return students;
}

async function seedPassoutCohorts(colleges, departments, batches, admins, students) {
  const cohorts = [];
  for (let collegeIndex = 0; collegeIndex < colleges.length; collegeIndex += 1) {
    for (const passoutYear of [2023, 2024, 2025]) {
      const cohortStudents = students.filter(
        (student) => student.collegeId === colleges[collegeIndex].id && student.passoutYear === passoutYear
      );
      const cohort = await findOrCreate(
        "studentPassoutCohort",
        seedKey("passout-cohort", `${collegeIndex + 1}-${passoutYear}`),
        {
          collegeId: colleges[collegeIndex].id,
          passoutYear,
          academicLabel: `Demo Cohort ${passoutYear}`,
          status: "COMPLETED",
          promotedAt: dateDaysFromNow(-365 + (passoutYear - 2023) * 90),
          completedAt: dateDaysFromNow(-360 + (passoutYear - 2023) * 90),
          promotedByType: "ADMIN",
          promotedById: admins[collegeIndex].id,
          totalStudents: cohortStudents.length,
          studentIds: cohortStudents.map((student) => student.id),
          departmentStats: departments
            .slice(collegeIndex * 2, collegeIndex * 2 + 2)
            .map((department) => ({
              departmentId: department.id,
              studentCount: cohortStudents.filter((student) => student.departmentId === department.id).length,
            })),
          batchStats: batches
            .slice(collegeIndex * 2, collegeIndex * 2 + 2)
            .map((batch) => ({
              batchId: batch.id,
              studentCount: cohortStudents.filter((student) => student.batchId === batch.id).length,
            })),
        }
      );
      cohorts.push(cohort);
      await Promise.all(cohortStudents.map((student) =>
        db.student.update({
          where: { id: student.id },
          data: { passoutCohortId: cohort.id, passoutYear },
        })
      ));
      cohortStudents.forEach((student) => {
        student.passoutCohortId = cohort.id;
      });
    }
  }
  return cohorts;
}

const questionFor = (testId, collegeId, order, category = null) => ({
  testId,
  collegeId,
  prompt: `${category || "General"} demo question ${order}`,
  type: "MCQ",
  options: ["Option A", "Option B", "Option C", "Option D"],
  correctOption: "Option A",
  correctBoolean: null,
  correctText: null,
  marks: 2,
  order,
  category,
  explanation: "Demo explanation",
  isActive: true,
});

async function seedTests(colleges, departments, admins, batches) {
  const tests = [];
  for (let index = 1; index <= TEST_COUNT; index += 1) {
    const collegeIndex = (index - 1) % colleges.length;
    const isModuleTest = index % 2 === 0;
    const isCompleted = index <= COMPLETED_TEST_COUNT;
    const batch = batches[collegeIndex * 2 + (index % 2)];
    const test = await findOrCreate("test", seedKey("test", index), {
      title: `Demo ${isModuleTest ? "Module" : "Open"} Test ${index}`,
      subject: isModuleTest ? "Engineering Aptitude" : "General Assessment",
      description: "Seeded demo assessment data",
      instructions: "This is seeded demo data.",
      durationMins: isModuleTest ? 45 : 30,
      totalMarks: isModuleTest ? 18 : 16,
      attemptsAllowed: 1,
      evaluationRule: "BEST_ATTEMPT",
      collegeId: colleges[collegeIndex].id,
      departmentId: departments[collegeIndex * 2].id,
      batchId: batch.id,
      createdByAdminId: admins[collegeIndex].id,
      assignmentMethod: "everyone",
      assessmentFormat: isModuleTest ? "MODULE_TEST" : "OPEN_TEST",
      modules: isModuleTest
        ? [
            { key: "quant", name: "Quantitative Aptitude", order: 1, category: "Quantitative Aptitude", durationMins: 15 },
            { key: "logic", name: "Logical Reasoning", order: 2, category: "Logical Reasoning", durationMins: 15 },
            { key: "verbal", name: "Verbal", order: 3, category: "Verbal", durationMins: 15 },
          ]
        : [],
      status: isCompleted ? "COMPLETED" : "LIVE",
      isPublished: true,
      startsAt: dateDaysFromNow(isCompleted ? -14 : -1),
      endsAt: dateDaysFromNow(isCompleted ? -7 : 7),
      isGlobal: false,
      assignedTo: [],
    });
    await db.test.update({
      where: { id: test.id },
      data: { batchId: batch.id, departmentId: departments[collegeIndex * 2].id },
    });

    const existingQuestions = await db.question.findMany({ where: { testId: test.id }, take: 1 });
    if (existingQuestions.length === 0) {
      const questions = [];
      for (let order = 1; order <= (isModuleTest ? 9 : 8); order += 1) {
        const category = isModuleTest
          ? ["Quantitative Aptitude", "Logical Reasoning", "Verbal"][(order - 1) % 3]
          : null;
        questions.push({ ...questionFor(test.id, colleges[collegeIndex].id, order, category), seedKey: seedKey("question", `${index}-${order}`) });
      }
      await db.question.createMany({ data: questions });
    }
    tests.push({ ...test, collegeIndex, isCompleted });
  }
  return tests;
}

async function seedAttempts(tests, students, cohorts) {
  let submissionsCreated = 0;
  let attemptsCreated = 0;
  for (const test of tests) {
    const scopedStudents = students
      .filter((student) => student.collegeId === test.collegeId)
      .slice(0, ATTEMPTS_PER_TEST);
    const questions = await db.question.findMany({ where: { testId: test.id }, orderBy: { order: "asc" } });
    for (const [studentIndex, student] of scopedStudents.entries()) {
      const key = seedKey("submission", `${tests.indexOf(test) + 1}-${studentIndex + 1}`);
      const existing = await db.submission.findFirst({ where: { seedKey: key } });
      const startedAt = dateDaysFromNow(test.isCompleted ? -10 : -1);
      const submittedAt = test.isCompleted ? dateDaysFromNow(-9) : null;
      const passoutCohort = cohorts.find((cohort) => cohort.id === student.passoutCohortId) || null;
      if (existing) {
        await db.submission.update({
          where: { id: existing.id },
          data: {
            departmentId: student.departmentId,
            batchId: student.batchId,
            passoutCohortId: passoutCohort?.id || null,
            passoutYear: student.passoutYear || null,
          },
        });
        continue;
      }
      const answers = questions.map((question, index) => ({
        questionId: question.id,
        selectedOption: index % 4 === 0 ? "Option B" : "Option A",
        markedForReview: index % 5 === 0,
      }));
      const score = test.isCompleted ? Math.max(0, questions.length * 2 - (studentIndex % 5) * 2) : 0;
      const submission = await db.submission.create({
        data: {
          seedKey: key,
          userId: student.id,
          testId: test.id,
          collegeId: test.collegeId,
          departmentId: student.departmentId,
          batchId: student.batchId,
          passoutCohortId: passoutCohort?.id || null,
          passoutYear: student.passoutYear || null,
          attemptNumber: 1,
          score,
          accuracy: test.isCompleted ? Math.round((score / (questions.length * 2)) * 100) : 0,
          status: test.isCompleted ? "SUBMITTED" : "IN_PROGRESS",
          startedAt,
          submittedAt,
          agreedToInstructions: true,
          agreedAt: startedAt,
          timeSpentSeconds: test.isCompleted ? 1200 + studentIndex * 10 : 300,
          violationCount: studentIndex % 4,
          violationLimit: 20,
          isAutoSubmitted: false,
          metadata: { seed: SEED_VERSION },
        },
      });
      await db.attempt.create({
        data: {
          seedKey: key,
          userId: student.id,
          testId: test.id,
          departmentId: student.departmentId,
          submissionId: submission.id,
          status: test.isCompleted ? "SUBMITTED" : "IN_PROGRESS",
          startedAt,
          expiresAt: test.isCompleted ? dateDaysFromNow(-9) : dateDaysFromNow(1),
          submittedAt,
          totalTimeTaken: test.isCompleted ? 1200 + studentIndex * 10 : 300,
          answers,
          violationCount: studentIndex % 4,
          connectionStatus: test.isCompleted ? "OFFLINE" : "ONLINE",
          lastHeartbeat: test.isCompleted ? submittedAt : new Date(),
          completedReason: test.isCompleted ? "SUBMITTED" : null,
        },
      });
      submissionsCreated += 1;
      attemptsCreated += 1;
    }
  }
  return { submissionsCreated, attemptsCreated };
}

async function run() {
  if (process.env.NODE_ENV !== "development" || process.env.ALLOW_DEMO_SEED !== "true") {
    throw new Error(
      "Demo seed is disabled. Set NODE_ENV=development and ALLOW_DEMO_SEED=true to run it."
    );
  }
  const colleges = await seedColleges();
  const departments = await seedDepartments(colleges);
  const admins = await seedAdmins(colleges, departments);
  const batches = await seedBatches(colleges, departments, admins);
  const students = await seedStudents(colleges, departments, batches);
  const cohorts = await seedPassoutCohorts(colleges, departments, batches, admins, students);
  const tests = await seedTests(colleges, departments, admins, batches);
  const attempts = await seedAttempts(tests, students, cohorts);

  console.log(JSON.stringify({
    seed: SEED_VERSION,
    colleges: colleges.length,
    departments: departments.length,
    batches: batches.length,
    admins: admins.length,
    students: students.length,
    passoutStudents: students.filter((student) => student.studentStatus === "PASSOUT").length,
    passoutCohorts: cohorts.length,
    tests: tests.length,
    completedTests: COMPLETED_TEST_COUNT,
    liveTests: TEST_COUNT - COMPLETED_TEST_COUNT,
    ...attempts,
  }, null, 2));
}

if (require.main === module) {
  run()
    .catch((error) => {
      console.error("DEMO_SEED_FAILED");
      console.error(error);
      process.exitCode = 1;
    })
    .finally(() => db.$disconnect().catch(() => {}));
}

module.exports = { run };
