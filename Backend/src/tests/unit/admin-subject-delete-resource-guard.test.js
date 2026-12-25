const models = require("../../models");
const { deleteSubject } = require("../../controllers/Admin/subjects.controller");

jest.mock("../../models", () => ({
  init: jest.fn(),
}));

jest.mock("../../utils/question-bank-access", () => ({
  assertCanModifySharedQuestionEntry: jest.fn(async () => {}),
  getOwningDepartmentId: jest.fn(() => null),
}));

const collegeId = "507f1f77bcf86cd799439031";
const subjectId = "507f1f77bcf86cd799439071";

const createDb = ({ questions = 0, resources = 0 } = {}) => ({
  subject: {
    findFirst: jest.fn(async () => ({
      id: subjectId,
      collegeId,
      name: "Physics",
      resourceSubjectScope: "DEPARTMENT",
    })),
    delete: jest.fn(async () => ({ id: subjectId })),
  },
  questionBank: { count: jest.fn(async () => questions) },
  resource: { count: jest.fn(async () => resources) },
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
  params: { id: subjectId },
  collegeId,
  admin: { id: "admin-1", role: "ADMIN", departmentId: "dept-1" },
});

describe("Admin deleteSubject resource guard", () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it("blocks deletion when the subject still has resources", async () => {
    const db = createDb({ questions: 0, resources: 2 });
    models.init.mockResolvedValue({ dbClient: db });

    await expect(invoke(deleteSubject, request())).rejects.toMatchObject({
      statusCode: 409,
      code: "SUBJECT_IN_USE",
      details: { questionCount: 0, resourceCount: 2 },
    });

    expect(db.subject.delete).not.toHaveBeenCalled();
  });

  it("deletes the subject when it has neither questions nor resources", async () => {
    const db = createDb();
    models.init.mockResolvedValue({ dbClient: db });

    const res = await invoke(deleteSubject, request());

    expect(db.resource.count).toHaveBeenCalledWith({ where: { collegeId, subjectId } });
    expect(db.subject.delete).toHaveBeenCalledWith({ where: { id: subjectId } });
    expect(res.status).toHaveBeenCalledWith(200);
  });
});
