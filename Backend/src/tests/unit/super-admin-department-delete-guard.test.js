const models = require("../../models");
const { deleteDepartmentGlobal } = require("../../controllers/SuperAdmin/departments.controller");

jest.mock("../../models", () => ({
  init: jest.fn(),
}));

jest.mock("../../services/audit.service", () => ({
  createAuditLog: jest.fn(async () => {}),
}));

const departmentId = "507f1f77bcf86cd799439051";
const collegeId = "507f1f77bcf86cd799439031";

const createDb = ({ counts = {} } = {}) => ({
  department: {
    findUnique: jest.fn(async () => ({
      id: departmentId,
      name: "CSE",
      collegeId,
      _count: {
        admins: 0,
        batches: 0,
        students: 0,
        tests: 0,
        ...counts,
      },
    })),
    delete: jest.fn(async () => ({ id: departmentId })),
  },
});

const invoke = async (handler, req) => {
  let resolveResponse;
  let rejectResponse;
  const responsePromise = new Promise((resolve, reject) => {
    resolveResponse = resolve;
    rejectResponse = reject;
  });
  const res = {
    status: jest.fn(function status() {
      return this;
    }),
    json: jest.fn((payload) => {
      resolveResponse(payload);
    }),
  };

  handler(req, res, (error) => {
    if (error) {
      rejectResponse(error);
    }
  });
  await responsePromise;

  return res;
};

const request = () => ({
  params: { departmentId },
  body: { confirmationText: "DELETE CSE" },
  superAdmin: { id: "super-admin-1" },
});

describe("SuperAdmin deleteDepartmentGlobal guard", () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it("blocks deletion when the department still has admins", async () => {
    const db = createDb({ counts: { admins: 2 } });
    models.init.mockResolvedValue({ dbClient: db });

    await expect(invoke(deleteDepartmentGlobal, request())).rejects.toMatchObject({
      statusCode: 409,
      code: "DEPARTMENT_DELETE_BLOCKED",
      details: { linkedCounts: { admins: 2, batches: 0, students: 0, tests: 0 } },
    });

    expect(db.department.delete).not.toHaveBeenCalled();
  });

  it("deletes a department with no linked records", async () => {
    const db = createDb();
    models.init.mockResolvedValue({ dbClient: db });

    const res = await invoke(deleteDepartmentGlobal, request());

    expect(db.department.findUnique).toHaveBeenCalledWith(expect.objectContaining({
      include: {
        _count: {
          select: { admins: true, batches: true, students: true, tests: true },
        },
      },
    }));
    expect(db.department.delete).toHaveBeenCalledWith({ where: { id: departmentId } });
    expect(res.status).toHaveBeenCalledWith(200);
  });
});
