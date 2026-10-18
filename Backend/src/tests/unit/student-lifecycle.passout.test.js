jest.mock("../../services/student-status-history.service", () => ({
  recordStudentStatusChange: jest.fn(),
}));

const { recordStudentStatusChange } = require("../../services/student-status-history.service");
const { promoteStudentsForPassout } = require("../../services/student-lifecycle.service");

const buildDb = () => ({
  studentPassoutCohort: {
    findFirst: jest.fn().mockResolvedValue(null),
    create: jest.fn().mockResolvedValue({ id: "cohort-2027" }),
    update: jest.fn().mockResolvedValue({ id: "cohort-2027", status: "COMPLETED" }),
  },
  student: {
    findMany: jest.fn().mockResolvedValue([
      {
        id: "s1",
        collegeId: "c1",
        year: 4,
        departmentId: "d1",
        lifecycleStatus: "ACTIVE",
        department: { name: "CS" },
        batch: { name: "B1" },
      },
    ]),
    updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    update: jest.fn().mockResolvedValue({}),
  },
  submission: { updateMany: jest.fn().mockResolvedValue({ count: 2 }) },
  studentRefreshToken: { findMany: jest.fn().mockResolvedValue([]), updateMany: jest.fn() },
});

describe("promoteStudentsForPassout canonical status", () => {
  it("sets the authoritative studentStatus to PASSOUT for graduating students", async () => {
    const db = buildDb();
    await promoteStudentsForPassout({ db, collegeId: "c1", actorId: "admin-1", actorType: "ADMIN", passoutYear: 2027 });

    const alumniUpdate = db.student.update.mock.calls.find(
      (call) => call[0]?.data?.studentStatus === "PASSOUT"
    );
    expect(alumniUpdate).toBeDefined();
    // Idempotency guard: only a currently-ACTIVE student in this college flips.
    expect(alumniUpdate[0].where).toMatchObject({
      id: "s1",
      collegeId: "c1",
      studentStatus: "ACTIVE",
    });
    expect(alumniUpdate[0].data).toMatchObject({
      studentStatus: "PASSOUT",
      isActive: false,
      passoutYear: 2027,
      passoutCohortId: "cohort-2027",
    });
  });

  it("tags historical submissions with the cohort for Library reporting", async () => {
    const db = buildDb();
    await promoteStudentsForPassout({ db, collegeId: "c1", actorId: "admin-1", actorType: "ADMIN", passoutYear: 2027 });

    expect(db.submission.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ passoutYear: 2027, passoutCohortId: "cohort-2027" }),
      })
    );
  });

  it("records a status-history event for each promoted student", async () => {
    const db = buildDb();
    await promoteStudentsForPassout({ db, collegeId: "c1", actorId: "admin-1", actorType: "ADMIN", passoutYear: 2027 });
    expect(recordStudentStatusChange).toHaveBeenCalledWith(
      expect.objectContaining({
        student: expect.objectContaining({ id: "s1" }),
        metadata: expect.objectContaining({ studentStatus: "PASSOUT" }),
      })
    );
  });
});
