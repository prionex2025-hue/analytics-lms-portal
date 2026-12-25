/**
 * Regression test for the "resume past the test window" bug.
 *
 * The lifecycle sweep flips a test to COMPLETED as soon as `endsAt` passes, but
 * a student's *personal* attempt duration (session.expiresAt) can outlive the
 * window (extended time). Resume must be governed by the attempt's own expiry,
 * not the window/status:
 *
 *   - BUG-02a: startTest rejected COMPLETED tests even with a live attempt.
 *   - BUG-02b: listOngoingTests filtered on `endsAt >= now`, hiding the attempt.
 *
 * This drives the real controllers against the real db shim + in-memory Mongo,
 * which also exercises the `submissions: { some: ... }` relation filter nested
 * inside the AND/OR scope.
 */
const crypto = require("crypto");
const { describe, it, expect, beforeAll, afterAll } = require("@jest/globals");

jest.mock("../../services/report-pdf.service", () => ({
  renderHtmlToPdfBuffer: jest.fn(),
}));
const { MongoMemoryReplSet } = require("mongodb-memory-server");
const mongoose = require("mongoose");

const models = require("../../models");
const { startTest, listOngoingTests, saveAnswer, submitTest } = require("../../controllers/Students/tests.controller");
const { buildStudentReportPayload } = require("../../controllers/Students/reports.controller");

const CLIENT_ID = "resume-client-1";
const INSTRUCTIONS = "Standard instructions.";
const instructionsVersion = crypto.createHash("sha256").update(INSTRUCTIONS).digest("hex").slice(0, 16);

const invoke = (handler, { user, params = {}, body = {}, headers = {} }) =>
  new Promise((resolve, reject) => {
    const req = { user, params, body, headers: { "x-test-client-id": CLIENT_ID, ...headers } };
    const res = {
      statusCode: 200,
      status(code) {
        this.statusCode = code;
        return this;
      },
      json(payload) {
        resolve({ status: this.statusCode, body: payload });
        return this;
      },
    };
    Promise.resolve(handler(req, res, (err) => reject(err))).catch(reject);
  });

let mem;
let db;
let student;
let test;

describe("student resume after the test window closes (integration)", () => {
  beforeAll(async () => {
    mem = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
    await mongoose.connect(mem.getUri(), { dbName: "resumetest" });
    const m = await models.init();
    db = m.dbClient;

    const college = await db.college.create({ data: { name: "Resume College", isActive: true } });
    const department = await db.department.create({ data: { collegeId: college.id, name: "CSE" } });
    const admin = await db.admin.create({
      data: {
        collegeId: college.id,
        departmentId: department.id,
        role: "ADMIN",
        isActive: true,
        fullName: "Admin",
        email: "admin@resume.test",
      },
    });

    const now = Date.now();
    test = await db.test.create({
      data: {
        title: "Windowed Test",
        subject: "Aptitude",
        instructions: INSTRUCTIONS,
        collegeId: college.id,
        departmentId: department.id,
        createdByAdminId: admin.id,
        durationMins: 60,
        totalMarks: 1,
        attemptsAllowed: 1,
        evaluationRule: "BEST_ATTEMPT",
        assignmentMethod: "everyone",
        years: [],
        isPublished: true,
        status: "LIVE",
        startsAt: new Date(now - 60 * 60 * 1000),
        endsAt: new Date(now + 60 * 60 * 1000),
      },
    });

    await db.question.create({
      data: {
        testId: test.id,
        collegeId: college.id,
        prompt: "1 + 1 = ?",
        type: "MCQ",
        options: ["1", "2"],
        correctOption: "B",
        marks: 1,
        order: 1,
      },
    });

    student = {
      id: new mongoose.Types.ObjectId().toString(),
      collegeId: college.id,
      departmentId: department.id,
      batchIds: [],
      role: "STUDENT",
      isActive: true,
      lifecycleStatus: "ACTIVE",
      year: 1,
      fullName: "Resume Student",
    };

    await db.testInstructionAgreement.create({
      data: { userId: student.id, testId: test.id, collegeId: college.id, agreedAt: new Date(), instructionsVersion },
    });
  }, 60000);

  afterAll(async () => {
    if (mongoose.connection.readyState !== 0) {
      await mongoose.connection.dropDatabase().catch(() => {});
      await mongoose.disconnect();
    }
    if (mem) await mem.stop();
  });

  it("keeps a live attempt resumable after the sweep marks the test COMPLETED", async () => {
    const start = await invoke(startTest, {
      user: student,
      params: { testId: test.id },
      body: { clientSessionId: CLIENT_ID },
    });
    expect(start.status).toBe(200);
    const submissionId = start.body.submission.id;

    // Simulate the lifecycle sweep: the window has closed and the test is now
    // COMPLETED, but the student's personal 60-minute attempt is still live.
    const past = new Date(Date.now() - 5 * 60 * 1000);
    await db.test.update({ where: { id: test.id }, data: { endsAt: past, status: "COMPLETED" } });

    // BUG-02b: the attempt must still be listed as ongoing (relation filter).
    const ongoing = await invoke(listOngoingTests, { user: student, params: {}, body: {} });
    expect(ongoing.status).toBe(200);
    const listed = ongoing.body.find((t) => t.id === test.id);
    expect(listed).toBeTruthy();
    expect(listed.latestSubmissionStatus).toBe("IN_PROGRESS");
    // The client must count down the attempt's own expiry, not the closed
    // window's `endsAt`, or it auto-submits a still-live resumable attempt.
    expect(listed.attemptExpiresAt).toBeTruthy();
    expect(new Date(listed.attemptExpiresAt).getTime()).toBeGreaterThan(Date.now());

    // BUG-02a: startTest must resume it instead of rejecting with TEST_NOT_AVAILABLE.
    const resume = await invoke(startTest, {
      user: student,
      params: { testId: test.id },
      body: { clientSessionId: CLIENT_ID },
    });
    expect(resume.status).toBe(200);
    expect(resume.body.resumed).toBe(true);
    expect(resume.body.submission.id).toBe(submissionId);

    // Viewing reports must not auto-submit the still-live attempt just because
    // the test window has closed.
    await buildStudentReportPayload({ db, userId: student.id });
    const submissionAfterReports = await db.submission.findUnique({ where: { id: submissionId } });
    expect(submissionAfterReports.status).toBe("IN_PROGRESS");
  });

  it("serializes answer and submit writes and keeps the final grade immutable", async () => {
    const params = { testId: test.id };
    const user = { ...student, id: new mongoose.Types.ObjectId().toString() };
    await db.test.update({ where: { id: test.id }, data: { endsAt: new Date(Date.now() + 600000), status: "LIVE" } });
    await db.testInstructionAgreement.create({
      data: { userId: user.id, testId: test.id, collegeId: user.collegeId, agreedAt: new Date(), instructionsVersion },
    });
    const start = await invoke(startTest, { user, params, body: { clientSessionId: CLIENT_ID } });
    const submissionId = start.body.submission.id;
    const question = await db.question.findFirst({ where: { testId: test.id } });
    const save = (selectedOption, revision) => invoke(saveAnswer, {
      user, params, body: { submissionId, questionId: question.id, selectedOption, revision },
    });
    const submit = () => invoke(submitTest, { user, params, body: { submissionId } });
    await save("A", 2);
    await expect(save("B", 1)).rejects.toMatchObject({ statusCode: 409 });
    const [answer, first, second] = await Promise.allSettled([save("B", 3), submit(), submit()]);
    for (const request of [first, second]) {
      expect(request.status).toBe("fulfilled");
      expect([200, 202]).toContain(request.value.status);
    }
    if (answer.status === "rejected") expect(answer.reason.statusCode).toBe(409);
    const final = await submit();
    expect(final.body.alreadySubmitted).toBe(true);
    expect(final.body.submission.score).toBe(answer.status === "fulfilled" ? 1 : 0);
    await expect(save("B", 4)).rejects.toMatchObject({ statusCode: 409 });
    expect((await submit()).body.submission.score).toBe(final.body.submission.score);
  });
  it("rotates once during two simultaneous refreshes without revoking the winner", async () => {
    const tokens = require("../../services/refresh-token-session.service");
    const options = { db, modelName: "studentRefreshToken", scope: "student", principal: student,
      ownerField: "userId", type: "STUDENT" };
    const old = await tokens.createRefreshTokenRecord(options);
    const rotate = () => tokens.rotateRefreshTokenRecord({
      ...options, oldRecord: old.refreshRecord, oldRefreshToken: old.refreshToken,
    });
    const results = await Promise.allSettled([rotate(), rotate()]);
    expect(results.filter(r => r.status === "fulfilled")).toHaveLength(1);
    expect(results.find(r => r.status === "rejected").reason.code).toBe("REFRESH_IN_PROGRESS");
    const rows = await db.studentRefreshToken.findMany({ where: { userId: student.id } });
    expect(rows.filter(r => !r.revokedAt)).toHaveLength(1);
    expect(rows.every(r => r.tokenHash && !r.token)).toBe(true);
  });

  it("recovers a lost grading claim once, retaining the original finish time", async () => {
    const { recoverGrading } = require("../../services/test.service");
    const claimedAt = new Date(Date.now() - 180000);
    const row = await db.submission.create({ data: {
      userId: new mongoose.Types.ObjectId().toString(), collegeId: student.collegeId, testId: test.id,
      startedAt: new Date(Date.now() - 200000), status: "GRADING", completionLockAt: claimedAt, claimedAt,
    } });
    await Promise.all([recoverGrading(db), recoverGrading(db)]);
    const final = await db.submission.findUnique({ where: { id: row.id } });
    expect(final.status).toBe("SUBMITTED");
    expect(new Date(final.submittedAt)).toEqual(claimedAt);
    expect(final.score).toBe(0);
  });
});
