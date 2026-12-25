const {
  isStudentInTestAudience,
  normalizeAudienceCriteria,
  describeTestAudience,
  resolveTestAudience,
} = require("../../services/test-audience.service");

const makeStudent = (overrides = {}) => ({
  id: "stu-1",
  collegeId: "col-1",
  departmentId: "dept-1",
  batchId: "batch-1",
  batchIds: ["batch-1"],
  year: 2,
  studentStatus: "ACTIVE",
  isActive: true,
  ...overrides,
});

describe("test audience resolution", () => {
  it("uses department_wise departmentIds and excludes other colleges", () => {
    const criteria = normalizeAudienceCriteria({
      assignmentMethod: "department_wise",
      collegeIds: ["col-1"],
      departmentIds: ["dept-1"],
      years: [1, 2],
    });

    expect(isStudentInTestAudience({ student: makeStudent(), criteria })).toBe(true);
    expect(isStudentInTestAudience({ student: makeStudent({ collegeId: "col-2" }), criteria })).toBe(false);
    expect(isStudentInTestAudience({ student: makeStudent({ departmentId: "dept-2" }), criteria })).toBe(false);
    expect(isStudentInTestAudience({ student: makeStudent({ year: 3 }), criteria })).toBe(false);
  });

  it("counts overlapping department selections once per student", async () => {
    const db = {
      student: {
        findMany: jest.fn().mockResolvedValue([makeStudent({ id: "stu-1" }), makeStudent({ id: "stu-1" })]),
      },
    };

    const result = await resolveTestAudience({
      db,
      criteria: {
        assignmentMethod: "department_wise",
        collegeIds: ["col-1"],
        departmentIds: ["dept-1", "dept-2"],
      },
    });

    expect(result.eligibleStudentsCount).toBe(1);
    expect(result.eligibleStudentIds).toEqual(["stu-1"]);
  });

  it("resolves batch-wise audience using all selected batches", () => {
    const criteria = {
      assignmentMethod: "batch_wise",
      collegeIds: ["col-1"],
      batchIds: ["batch-2", "batch-3"],
    };
    expect(isStudentInTestAudience({ student: makeStudent({ batchIds: ["batch-3"] }), criteria })).toBe(true);
    expect(isStudentInTestAudience({ student: makeStudent({ batchIds: ["batch-9"] }), criteria })).toBe(false);
  });

  it("excludes inactive, suspended and passout students", () => {
    const criteria = { assignmentMethod: "everyone", collegeIds: ["col-1"] };
    expect(isStudentInTestAudience({ student: makeStudent({ isActive: false }), criteria })).toBe(false);
    expect(isStudentInTestAudience({ student: makeStudent({ studentStatus: "PASSOUT" }), criteria })).toBe(false);
    expect(isStudentInTestAudience({ student: makeStudent({ lifecycleStatus: "SUSPENDED" }), criteria })).toBe(false);
  });

  it("returns zero eligible students when no colleges are selected", async () => {
    const db = { student: { findMany: jest.fn() } };
    const result = await resolveTestAudience({ db, criteria: { collegeIds: [] } });
    expect(result.eligibleStudentsCount).toBe(0);
    expect(db.student.findMany).not.toHaveBeenCalled();
  });

  it("describes audience labels consistently", () => {
    expect(describeTestAudience({ assignmentMethod: "everyone", years: [1, 3] })).toBe("Everyone · Year 1, 3");
    expect(describeTestAudience({ assignmentMethod: "batch_wise", batchIds: ["b1"] })).toBe("1 batch · All years");
    expect(describeTestAudience({ assignmentMethod: "department_wise", departmentIds: ["d1", "d2"] }))
      .toBe("2 departments · All years");
  });
});
